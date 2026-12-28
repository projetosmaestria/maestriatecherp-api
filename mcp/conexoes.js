const crypto = require('crypto');
const { QueryTypes } = require('sequelize');
const principal = require('../databases/sq_principal');
const publico = require('../databases/sq_publico');
const xlog = require('../databases/sq_xlog');
const helper = require('../utils/helper.util');
const contexto = require('../utils/contexto_requisicao');
const bancoEmpresa = require('../utils/banco_empresa');
const empresas = require('../services/geral/empresa_cnpj');
const acessoContador = require('../services/geral/acesso_contador');
const acesso = require('./acesso');

/*
 * Conexões dos assistentes de IA (principal.assistente_conexao) e o registro das consultas (xlog.log_assistente), de
 * scripts_banco/script_assistente_ia.sql. Uma conexão é de um colaborador numa empresa.
 *
 * A cada chamada do assistente confere(): conexão ativa e no prazo, parâmetro da empresa ligado, colaborador ativo e com a
 * 1073.01. Cancelar, bloquear o colaborador, retirar a permissão ou desligar o parâmetro vale já na consulta seguinte.
 *
 * As datas são as do servidor da API, como no log de alterações (o relógio do banco pode estar em outro fuso).
 */
const PERMISSAO = '1073.01';
const DIAS_SEM_USO = 30;
const DIAS_TOTAL = 180;
const DIAS_REGISTRO = 180;
const MINUTOS_REPETIR_RENOVACAO = 5;

const MSG = {
	SEM_BANCO: 'O banco desta empresa ainda não tem a atualização dos assistentes de IA. Atualize o MaestriaTech desktop ou avise o suporte.',
	DESLIGADO: 'A sua empresa não permite assistentes de IA. Um supervisor pode liberar em Parâmetros e Configurações > Empresas > Parâmetros da empresa > Regras das telas > Assistentes de IA.',
	SEM_PERMISSAO: `Você não tem a permissão ${PERMISSAO} (Conectar assistente). Peça a um supervisor a liberação em Cadastros > Colaboradores > Permissões de acesso.`,
	SEM_ACESSO: 'O seu usuário está bloqueado ou sem acesso ao MaestriaTech.',
	RESTRITO: 'O Acesso restrito e o "Acessar como" não conectam assistentes. Entre com o usuário que vai usar o assistente.',
	CONTADOR: 'O acesso de contador e o usuário de integração não conectam assistentes de IA.',
	CANCELADA: 'Esta conexão foi cancelada ou venceu. Conecte o assistente de novo.',
	SERVIDOR_PROPRIO: 'A empresa mudou de servidor. Conecte o assistente de novo.',
};

const consultar = (sql, replacements = {}, banco = principal) => banco.query(sql, { replacements, type: QueryTypes.SELECT });
const alterar = async (sql, replacements) => {
	const [, resultado] = await principal.query(sql, { replacements, type: QueryTypes.UPDATE });
	return Number(resultado) || 0;
};
const errno = (erro) => (erro && (erro.original || erro).errno) || 0;
const semBanco = (erro) => [1146, 1054].includes(errno(erro));

const texto = (d) => d.toLocaleString('sv-SE');
const agora = () => texto(new Date());
const emDias = (dias) => texto(new Date(Date.now() + dias * 86400000));
const emMinutos = (minutos) => texto(new Date(Date.now() + minutos * 60000));

/** Dentro do prazo: `c` é o apelido da tabela; usa :agora e :sem_uso. */
const NO_PRAZO = "(c.VALIDADE > :agora AND COALESCE(c.ULTIMO_USO, c.DATA_AUTORIZACAO) > :sem_uso)";
const prazo = () => ({ agora: agora(), sem_uso: emDias(-DIAS_SEM_USO) });

/**
 * Executa com o banco da empresa do CNPJ (várias empresas) ou no banco único. remoto = esta é a API do cliente, chamada pela
 * central (mcp/remoto.js): a empresa com url_node é daqui.
 */
async function naEmpresa(cnpj, executar, { remoto = false } = {}) {
	if (!bancoEmpresa.multiEmpresa()) return contexto.executar({}, () => executar(null));
	const empresa = await empresas.localizar(cnpj);
	if (empresa.urlApi && !remoto) throw new acesso.ErroConexao(MSG.SERVIDOR_PROPRIO);
	return contexto.executar({ empresa }, () => executar(empresa));
}

/** Parâmetro "Permitir assistentes de IA" da empresa do CNPJ do login (ou a primeira ativa, como nas outras regras). */
async function permitido() {
	let cnpj = '';
	try { cnpj = String(bancoEmpresa.atual().cnpj || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase(); } catch (e) { cnpj = ''; }
	try {
		const linhas = await consultar(`SELECT e.CNPJ cnpj, p.permitir_assistente_ia permite FROM empresas e
			LEFT JOIN empresa_parametros p ON p.empresa_id = e.FILIAL WHERE COALESCE(e.ATIVO, 'S') <> 'N' ORDER BY e.FILIAL`);
		const daVez = linhas.find((l) => cnpj && String(l.cnpj || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase() === cnpj) || linhas[0];
		return !!daVez && daVez.permite === 'S';
	} catch (erro) {
		if (semBanco(erro)) return false;
		throw erro;
	}
}

/** Motivo para o colaborador não usar assistente, ou null. Precisa estar no contexto da empresa. */
async function impedimento(codigo) {
	const [c] = await consultar("SELECT v.ATIVO ativo, v.ACESSO acesso, COALESCE(v.BLOQUEADO, 'N') bloqueado, v.SUPERVISOR supervisor, v.INTEGRACAO integracao FROM cad_vend v WHERE v.CODIGO = :codigo", { codigo }, publico);
	if (!c || c.ativo !== 'S' || c.acesso !== 'S' || String(c.bloqueado).toUpperCase() === 'S') return MSG.SEM_ACESSO;
	if (c.integracao === 'S' || (await acessoContador.ler(codigo)).contador) return MSG.CONTADOR;
	if (!(await permitido())) return MSG.DESLIGADO;
	const supervisor = helper.ehSupervisor(c.supervisor) ? 'S' : 'N';
	const tem = await contexto.executar({ userId: codigo, supervisor, restrito: false, acessadoPor: null }, () => helper.verificarPermissao(PERMISSAO, codigo));
	return tem ? null : MSG.SEM_PERMISSAO;
}

const hash = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');

/** Autorização dada na tela: grava a conexão à espera da troca do código e devolve o número dela. */
async function autorizar({ colaborador, assistente, clienteId, retorno, desafio, ip }) {
	// Autorizações que o assistente não concluiu
	await principal.query("DELETE FROM assistente_conexao WHERE SITUACAO = 'AGUARDANDO' AND DATA_AUTORIZACAO < :limite", { replacements: { limite: emDias(-1) } });
	const [id] = await principal.query(`INSERT INTO assistente_conexao (COLABORADOR_ID, ASSISTENTE, SITUACAO, CLIENTE_HASH, RETORNO, DESAFIO, DATA_AUTORIZACAO, VALIDADE, IP_AUTORIZACAO)
		VALUES (:colaborador, :assistente, 'AGUARDANDO', :cliente, :retorno, :desafio, :agora, :validade, :ip)`, {
		replacements: { colaborador, assistente, cliente: hash(clienteId), retorno, desafio, agora: agora(), validade: emDias(DIAS_TOTAL), ip: String(ip || '').slice(0, 45) || null },
		type: QueryTypes.INSERT,
	});
	return id;
}

const buscar = async (id) => (await consultar(`SELECT c.ID id, c.COLABORADOR_ID colaborador, c.ASSISTENTE assistente, c.SITUACAO situacao, c.CLIENTE_HASH cliente_hash, c.RETORNO retorno,
	c.DESAFIO desafio, c.RENOVACAO renovacao, c.RENOVADA_EM > :repetir AS renovada_agora, ${NO_PRAZO} AS no_prazo FROM assistente_conexao c WHERE c.ID = :id`,
{ id, ...prazo(), repetir: emMinutos(-MINUTOS_REPETIR_RENOVACAO) }))[0] || null;

/** Cancela (só as ativas) e devolve quantas. */
const cancelar = (ids, { por = null, motivo }) => alterar(`UPDATE assistente_conexao SET SITUACAO = 'CANCELADA', CANCELADA_EM = :agora, CANCELADA_POR = :por, MOTIVO_CANCELAMENTO = :motivo
	WHERE ID IN (:ids) AND SITUACAO = 'ATIVA'`, { ids: [].concat(ids), por, motivo, agora: agora() });

const mesmoTexto = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** PKCE S256: o verificador é o de quem pediu a autorização? */
const conferirDesafio = (desafio, verificador) => /^[A-Za-z0-9._~-]{43,128}$/.test(String(verificador || ''))
	&& mesmoTexto(crypto.createHash('sha256').update(verificador).digest('base64url'), String(desafio || ''));

const recusar = () => { throw new acesso.ErroConexao(MSG.CANCELADA); };

/** Conexão conferida, com o motivo de quem não pode mais usar. */
async function exigirUso(c) {
	const motivo = await impedimento(c.colaborador);
	if (motivo) throw new acesso.ErroConexao(motivo);
}

/** Troca o código pela conexão (um uso). O código usado de novo cancela a conexão: alguém o interceptou. */
async function trocarCodigo({ id, clienteId, retorno, verificador }) {
	const c = await buscar(id);
	if (!c || c.cliente_hash !== hash(clienteId) || c.retorno !== retorno || !conferirDesafio(c.desafio, verificador)) recusar();
	if (c.situacao === 'ATIVA') await cancelar(id, { motivo: 'SEGURANCA' });
	if (c.situacao !== 'AGUARDANDO') recusar();
	await exigirUso(c);
	const trocadas = await alterar("UPDATE assistente_conexao SET SITUACAO = 'ATIVA', RENOVACAO = 1, RENOVADA_EM = :agora, ULTIMO_USO = :agora WHERE ID = :id AND SITUACAO = 'AGUARDANDO'", { id, agora: agora() });
	if (!trocadas) recusar();
	return 1;
}

/**
 * Renova. Devolve a vez nova (cada renovação vale uma vez). A penúltima ainda serve por alguns minutos e devolve a mesma
 * vez, para o assistente que perdeu a resposta; uma mais antiga cancela a conexão (cópia em uso por outro).
 */
async function renovar({ id, n, clienteId }) {
	const c = await buscar(id);
	if (!c || c.situacao !== 'ATIVA' || !c.no_prazo || c.cliente_hash !== hash(clienteId)) recusar();
	const atual = Number(c.renovacao);
	const repetida = n === atual - 1 && !!Number(c.renovada_agora);
	if (n !== atual && !repetida) {
		await cancelar(id, { motivo: 'SEGURANCA' });
		recusar();
	}
	await exigirUso(c);
	if (repetida) return atual;
	const trocadas = await alterar("UPDATE assistente_conexao SET RENOVACAO = RENOVACAO + 1, RENOVADA_EM = :agora, ULTIMO_USO = :agora WHERE ID = :id AND RENOVACAO = :n AND SITUACAO = 'ATIVA'", { id, n, agora: agora() });
	// Duas renovações ao mesmo tempo: a outra acabou de gravar a vez seguinte
	if (!trocadas && Number(((await buscar(id)) || {}).renovacao) !== n + 1) recusar();
	return n + 1;
}

/** Conferida em toda chamada do assistente: { id, codigo, assistente } ou ErroConexao. */
async function conferir(id) {
	const c = await buscar(id);
	if (!c || c.situacao !== 'ATIVA' || !c.no_prazo) recusar();
	await exigirUso(c);
	return { id: c.id, codigo: Number(c.colaborador), assistente: c.assistente };
}

/* ---------- registro das consultas ---------- */

const limpeza = bancoEmpresa.porEmpresa(() => ({ dia: '' }));
// Fora do utf8 de 3 bytes do MySQL (emoji) viraria erro na gravação
const semEmoji = (t) => t.replace(/[\u{10000}-\u{10FFFF}]/gu, '?');

/** Guarda quem consultou o quê (sem o conteúdo da resposta) e, uma vez por dia, apaga as antigas. Nunca derruba a consulta. */
async function registrar({ conexao, ferramenta, filtros, resultado, registros = null, duracao, ip }) {
	try {
		const momento = agora();
		await xlog.query(`INSERT INTO log_assistente (DATA_HORA, CONEXAO_ID, COLABORADOR_ID, FERRAMENTA, FILTROS, RESULTADO, REGISTROS, DURACAO_MS)
			VALUES (:momento, :conexao, :colaborador, :ferramenta, :filtros, :resultado, :registros, :duracao)`, {
			replacements: { momento, conexao: conexao.id, colaborador: conexao.codigo, ferramenta, filtros: semEmoji(JSON.stringify(filtros || {})).slice(0, 1000), resultado, registros, duracao },
		});
		await alterar('UPDATE assistente_conexao SET ULTIMO_USO = :momento, ULTIMO_IP = :ip WHERE ID = :id', { momento, ip: String(ip || '').slice(0, 45) || null, id: conexao.id });
		const l = limpeza();
		if (l.dia !== momento.slice(0, 10)) {
			l.dia = momento.slice(0, 10);
			await xlog.query('DELETE FROM log_assistente WHERE DATA_HORA < :limite', { replacements: { limite: emDias(-DIAS_REGISTRO) } });
		}
	} catch (erro) {
		console.error('[MCP] Erro ao registrar a consulta:', erro && erro.message ? erro.message : erro);
	}
}

module.exports = {
	MSG, PERMISSAO, DIAS_SEM_USO, DIAS_TOTAL, DIAS_REGISTRO, NO_PRAZO, prazo, semBanco, naEmpresa, permitido, impedimento, autorizar, trocarCodigo, renovar,
	conferir, cancelar, registrar, conferirDesafio,
};
