const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Usuários logados (SAX desktop: Configurações > Supervisor, _Shared/uComputadoresLogados.pas).
 *
 * Acessos: principal.empresa_acesso, gravada pelo login do SAX desktop em cada computador (o SAX Web não grava nela),
 * com o total por módulo e o limite da liberação de hoje (principal.empresas_liberacao).
 * Conexões: conexões abertas no servidor de banco. O servidor e o usuário do banco são comuns a vários clientes, então
 * só entram as dos bancos desta empresa; as da própria API aparecem marcadas e não podem ser encerradas.
 */

const PUBLICO = bancoEmpresa.banco('publico');
const SEGUNDOS_ONLINE = 30;
const LIMITE_COMANDO = 300;

// TIPO_MODULO do desktop: nome do módulo e coluna do limite de usuários em empresas_liberacao
const MODULOS = {
	1: { nome: 'Pedagógico', limite: 'PEDAGOGICO_USERS' }, 2: { nome: 'Financeiro', limite: 'FINANCEIRO_USERS' }, 3: { nome: 'CRM', limite: 'CRM_BI_USERS' },
	4: { nome: 'Compras', limite: 'COMPRA_USERS' }, 5: { nome: 'PPCP', limite: 'PPCP_USERS' }, 6: { nome: 'Contabilidade', limite: 'CONTABIL_USERS' },
	7: { nome: 'Vendas', limite: 'VENDA_USERS' }, 8: { nome: 'Projetos', limite: 'PROJETO_USERS' }, 9: { nome: 'Imobiliária', limite: 'IMOBILIARIA_USERS' },
};

const ERRO_SEM_TABELA = 1146;
const ERRO_CONEXAO_INEXISTENTE = 1094;
const numeroDoErro = (erro) => erro && (erro.original || erro).errno;
const consultar = (sql, replacements = {}, transaction = undefined) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const vazioSemTabela = (erro) => {
	if (numeroDoErro(erro) === ERRO_SEM_TABELA) return [];
	throw erro;
};

/** ONLINE (visto há menos de 30 segundos), HOJE, ONTEM ou ANTES. */
function situacao({ segundos, dias }) {
	if (dias === null || dias === undefined) return 'ANTES';
	if (Number(dias) <= 0) return Number(segundos) <= SEGUNDOS_ONLINE ? 'ONLINE' : 'HOJE';
	return Number(dias) === 1 ? 'ONTEM' : 'ANTES';
}

/** Um acesso por computador (HASH), com a última vez em que foi visto. */
async function acessos() {
	const linhas = await consultar(`SELECT a.usuario, COALESCE(NULLIF(TRIM(u.APELIDO), ''), NULLIF(TRIM(u.NOME), ''), CONCAT('Colaborador ', a.usuario)) nome, a.modulo, a.ip,
			DATE_FORMAT(a.visto, '%Y-%m-%d %H:%i:%s') visto, TIMESTAMPDIFF(SECOND, a.visto, NOW()) segundos, DATEDIFF(CURDATE(), a.visto) dias
		FROM (SELECT MAX(LIG_ID_USUARIO) usuario, MAX(TIPO_MODULO + 0) modulo, MAX(IP) ip, MAX(TIMESTAMP(DATA, HORA)) visto
			FROM empresa_acesso WHERE TIPO_MODULO <> '0' GROUP BY COALESCE(NULLIF(HASH, ''), ID_EMPRESA_ACESSO)) a
			LEFT JOIN ${PUBLICO}.cad_vend u ON u.CODIGO = a.usuario
		ORDER BY a.modulo, a.visto DESC`).catch(vazioSemTabela);
	return linhas.map(({ segundos, dias, ...a }) => ({
		...a, modulo: Number(a.modulo), modulo_nome: (MODULOS[a.modulo] || { nome: `Módulo ${a.modulo}` }).nome, situacao: situacao({ segundos, dias }),
	}));
}

/** Limite de usuários por módulo na liberação de hoje ({} quando a licença ainda não foi conferida hoje). */
async function limites() {
	const [linha] = await consultar(`SELECT ${Object.values(MODULOS).map((m) => m.limite).join(', ')} FROM empresas_liberacao
		WHERE VERIFICACAO_DATA = CURDATE() ORDER BY ID_REGISTRO DESC LIMIT 1`).catch(vazioSemTabela);
	return linha || {};
}

async function listar() {
	const [lista, limite] = await Promise.all([acessos(), limites()]);
	const modulos = Object.entries(MODULOS).map(([codigo, m]) => ({
		codigo: Number(codigo), nome: m.nome, usuarios: lista.filter((a) => a.modulo === Number(codigo)).length,
		limite: limite[m.limite] === undefined || limite[m.limite] === null ? null : Number(limite[m.limite]),
	}));
	return { acessos: lista, modulos, total: lista.length, online: lista.filter((a) => a.situacao === 'ONLINE').length };
}

/**
 * Apaga todos os acessos e a última liberação de licença de cada empresa, como o "Limpar acessos" do desktop: no
 * próximo login, o SAX desktop registra os acessos e confere a licença de novo.
 */
async function limpar() {
	return principal.transaction(async (transaction) => {
		const apagar = async (sql, replacements = {}) => {
			const [, meta] = await principal.query(sql, { replacements, transaction });
			return Number(meta && meta.affectedRows) || 0;
		};
		const removidos = await apagar('DELETE FROM empresa_acesso');
		const ultimas = await consultar('SELECT MAX(ID_REGISTRO) id FROM empresas_liberacao GROUP BY LIG_ID_EMPRESA', {}, transaction).catch(vazioSemTabela);
		const liberacoes = ultimas.length ? await apagar('DELETE FROM empresas_liberacao WHERE ID_REGISTRO IN (:ids)', { ids: ultimas.map((u) => u.id) }) : 0;
		return { acessos: removidos, liberacoes };
	});
}

const computadorDe = (host) => String(host || '').replace(/:\d+$/, '');

/** O banco é desta empresa? (<prefixo>_principal, _publico...: o que vem depois do prefixo não tem outro "_") */
function bancoDaEmpresa(banco, prefixo) {
	const inicio = `${prefixo}_`.toLowerCase();
	const nome = String(banco || '').toLowerCase();
	return nome.startsWith(inicio) && /^[a-z0-9]+$/.test(nome.slice(inicio.length));
}

/** Conexões abertas nos bancos da empresa; `da_api` marca as do servidor do SAX Web. */
async function conexoes({ comComando = false } = {}) {
	const linhas = await consultar(`SELECT p.ID id, p.USER usuario, p.HOST host, p.DB banco, p.COMMAND comando, p.TIME tempo, p.STATE estado,
			LEFT(p.INFO, ${LIMITE_COMANDO}) info, CONNECTION_ID() propria
		FROM information_schema.PROCESSLIST p ORDER BY p.TIME DESC, p.ID`);
	const propria = linhas.find((l) => Number(l.id) === Number(l.propria));
	const daApi = (l) => !!propria && computadorDe(l.host) === computadorDe(propria.host) && l.usuario === propria.usuario;
	const prefixo = bancoEmpresa.prefixo();
	return linhas.filter((l) => bancoDaEmpresa(l.banco, prefixo)).map((l) => ({
		id: Number(l.id), usuario: l.usuario, computador: computadorDe(l.host), banco: l.banco, comando: l.comando, tempo: Number(l.tempo) || 0,
		estado: l.estado || '', info: comComando ? l.info || '' : '', da_api: daApi(l),
	}));
}

/**
 * Encerra as conexões pedidas. A lista é lida de novo na hora: só vale o que ainda está aberto nos bancos da empresa e
 * não é da API. Devolve { encerradas: [conexão], ignoradas: [id] }.
 */
async function encerrar(ids) {
	const pedidos = new Set(ids);
	const permitidas = (await conexoes()).filter((c) => pedidos.has(c.id) && !c.da_api);
	const encerradas = [];
	for (const conexao of permitidas) {
		try {
			await principal.query(`KILL ${conexao.id}`); // id numérico lido do próprio banco: o KILL não aceita parâmetro
			encerradas.push(conexao);
		} catch (erro) {
			if (numeroDoErro(erro) !== ERRO_CONEXAO_INEXISTENTE) throw erro; // fechou sozinha nesse meio tempo
		}
	}
	const feitas = new Set(encerradas.map((c) => c.id));
	return { encerradas, ignoradas: [...pedidos].filter((id) => !feitas.has(id)) };
}

module.exports = { listar, limpar, conexoes, encerrar, situacao, bancoDaEmpresa, MODULOS };
