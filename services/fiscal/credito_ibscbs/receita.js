const b = require('../dfe/banco');
const notificacao = require('../../../utils/notificacao');
const { exigir, ErroCredito, PRI, PUB } = require('./estrutura');
const configuracao = require('./configuracao');
const cliente = require('./cliente');
const licenca = require('./licenca');
const { esperaInicial } = require('./espera');
const arquivos = require('./arquivos');
const oficial = require('./oficial');
const { BUSCAS_POR_DIA, DIAS_JANELA_RECEITA } = require('./regras');

/*
 * Busca dos créditos da CBS na Receita. É assíncrona: a solicitação devolve um tíquete; depois a situação é conferida
 * até concluir, e o arquivo é baixado e gravado. Limite de 4 solicitações por dia (tentativa com erro também conta).
 *
 * Período coberto: a partir da última busca concluída nos últimos 3 meses, no máximo 8 dias para trás; sem ela, a
 * partir do dia 1º do mês. Nota fora dos períodos cobertos fica "ainda não consultado", e não "falta na Receita".
 */

const ABERTAS = "('PENDENTE', 'EM_PROCESSAMENTO')";
const LINK = '/accounting/ibs_cbs_credits';

const ultimaConcluida = (base, ambiente) => b.consultar(`SELECT ID, DATE_FORMAT(COALESCE(GERADO_EM, CONCLUIDA_EM), '%Y-%m-%d') dia FROM ${PRI}.credito_ibscbs_consulta
	WHERE CNPJ_BASE = :base AND TRIBUTO = 'CBS' AND TIPO = 'API' AND SITUACAO = 'CONCLUIDA' AND AMBIENTE = :ambiente AND COBRE_ATE IS NOT NULL ORDER BY COALESCE(GERADO_EM, CONCLUIDA_EM) DESC LIMIT 1`, { base, ambiente }).then((l) => l[0] || null);

/** Período coberto pela busca gerada em "gerado" (AAAA-MM-DD), com a anterior em "anterior" (ou nulo). Função pura. */
function cobertura(gerado, anterior) {
	const tresMeses = oficial.somarDias(gerado, -90);
	const limite = oficial.somarDias(gerado, -DIAS_JANELA_RECEITA);
	const de = anterior && anterior >= tresMeses ? (anterior > limite ? anterior : limite) : `${gerado.slice(0, 7)}-01`;
	// O próprio dia fica de fora: a nota de hoje pode ainda não ter chegado à apuração
	const ate = oficial.somarDias(gerado, -1);
	return ate < de ? { de: null, ate: null } : { de, ate };
}

/** Solicitações feitas hoje para a raiz do CNPJ. */
async function usadasHoje(base) {
	const [l] = await b.consultar(`SELECT COUNT(*) n FROM ${PRI}.credito_ibscbs_consulta WHERE CNPJ_BASE = :base AND TIPO = 'API' AND SOLICITADA_EM >= CURDATE()`, { base });
	return Number(l.n);
}

async function solicitar(base, { req = null, origem = 'USUARIO', opcoes = {} } = {}) {
	await exigir();
	const c = await configuracao.ler(req, base);
	const credencial = configuracao.credencial(c);
	if (!cliente.liberado(opcoes.env)) throw new ErroCredito(409, 'A busca na Receita está desligada neste servidor. Fale com o suporte da MaestriaTech para liberar (CBS_LIBERADO).');
	// Depois da chave geral do servidor, o contrato da Apuração CBS da raiz (docs/fiscal/fase3_cbs.md)
	await licenca.exigir(base, { env: opcoes.env, Erro: ErroCredito });
	if (!await configuracao.travar(base)) throw new ErroCredito(409, 'Já há uma solicitação sendo enviada à Receita. Aguarde um instante.');
	try {
		const [aberta] = await b.consultar(`SELECT ID FROM ${PRI}.credito_ibscbs_consulta WHERE CNPJ_BASE = :base AND TIPO = 'API' AND SITUACAO IN ${ABERTAS} LIMIT 1`, { base });
		if (aberta) throw new ErroCredito(409, 'A Receita ainda está preparando a busca anterior. Aguarde a conclusão.');
		if (await usadasHoje(base) >= BUSCAS_POR_DIA) throw new ErroCredito(409, `As ${BUSCAS_POR_DIA} buscas de hoje já foram usadas. O limite da Receita volta à meia-noite.`);
		const id = await b.inserir(`INSERT INTO ${PRI}.credito_ibscbs_consulta (CNPJ_BASE, TRIBUTO, TIPO, ORIGEM, SITUACAO, AMBIENTE, SOLICITADA_EM, USUARIO_ID)
			VALUES (:base, 'CBS', 'API', :origem, 'PENDENTE', :ambiente, NOW(), :usuario)`, { base, origem, ambiente: credencial.ambiente, usuario: req ? Number(req.userId) || null : null });
		try {
			const r = await cliente.solicitarCreditos(credencial, base, opcoes);
			await b.executar(`UPDATE ${PRI}.credito_ibscbs_consulta SET TIQUETE = :tiquete, PROXIMA_VERIFICACAO = DATE_ADD(NOW(), INTERVAL :s SECOND) WHERE ID = :id`, { tiquete: r.tiquete, s: esperaInicial(r.segundos), id });
			return { id, segundos: r.segundos };
		} catch (e) {
			await falhar(id, 'ERRO', e.codigo, e.message);
			throw e;
		}
	} finally {
		await configuracao.soltar(base);
	}
}

const falhar = (id, situacao, codigo, mensagem) => b.executar(`UPDATE ${PRI}.credito_ibscbs_consulta SET SITUACAO = :situacao, CODIGO_ERRO = :codigo, MENSAGEM = :mensagem, PROXIMA_VERIFICACAO = NULL WHERE ID = :id`,
	{ id, situacao, codigo: codigo || null, mensagem: String(mensagem || '').slice(0, 500) });

/** Confere uma solicitação aberta e, concluída, baixa e grava. Devolve a situação final desta conferência. */
async function verificar(id, { opcoes = {} } = {}) {
	// Só uma conferência por vez: quem reserva empurra a próxima em 5 minutos
	const reservou = await b.executar(`UPDATE ${PRI}.credito_ibscbs_consulta SET PROXIMA_VERIFICACAO = DATE_ADD(NOW(), INTERVAL 5 MINUTE)
		WHERE ID = :id AND TIPO = 'API' AND SITUACAO IN ${ABERTAS} AND TIQUETE IS NOT NULL AND (PROXIMA_VERIFICACAO IS NULL OR PROXIMA_VERIFICACAO <= NOW())`, { id });
	const [q] = await b.consultar(`SELECT *, TIMESTAMPDIFF(HOUR, SOLICITADA_EM, NOW()) HORAS FROM ${PRI}.credito_ibscbs_consulta WHERE ID = :id`, { id });
	if (!q) throw new ErroCredito(404, 'Busca não encontrada.');
	if (!reservou) return { situacao: q.SITUACAO, mensagem: q.MENSAGEM };
	const base = q.CNPJ_BASE;
	let credencial;
	try { credencial = configuracao.credencial(await configuracao.ler(null, base)); } catch (e) {
		await falhar(id, 'ERRO', null, e.message);
		return { situacao: 'ERRO', mensagem: e.message };
	}
	let conteudo;
	try {
		const s = await cliente.situacao(credencial, q.TIQUETE, opcoes);
		if (s.situacao === 'ERRO' || s.situacao === 'EXPIRADA') {
			await falhar(id, s.situacao, s.codigo, s.mensagem || 'A Receita não conseguiu preparar o arquivo.');
			return { situacao: s.situacao, mensagem: s.mensagem };
		}
		if (s.situacao !== 'CONCLUIDA') {
			// O arquivo fica 48 horas na Receita; depois disso não há o que esperar
			if (Number(q.HORAS) >= 48) { await falhar(id, 'EXPIRADA', null, 'A Receita não concluiu a busca em 48 horas.'); return { situacao: 'EXPIRADA' }; }
			await b.executar(`UPDATE ${PRI}.credito_ibscbs_consulta SET SITUACAO = :s, PROXIMA_VERIFICACAO = DATE_ADD(NOW(), INTERVAL 1 MINUTE) WHERE ID = :id`, { s: s.situacao, id });
			return { situacao: s.situacao };
		}
		conteudo = await cliente.baixar(credencial, q.TIQUETE, opcoes);
	} catch (e) {
		if (!(e instanceof cliente.ErroReceita)) throw e;
		if (Number(q.HORAS) >= 48) await falhar(id, 'EXPIRADA', e.codigo, e.message);
		else await b.executar(`UPDATE ${PRI}.credito_ibscbs_consulta SET MENSAGEM = :m WHERE ID = :id`, { m: e.message.slice(0, 500), id });
		throw e;
	}
	let r;
	try {
		// Campo ou origem que o SAX não conhece: segue com o que conhece e avisa (painel da CBS)
		await require('../painel_cbs/formato_novo').conferir('CREDITOS', conteudo);
		const lido = arquivos.lerCbs(conteudo, base);
		const anterior = await ultimaConcluida(base, q.AMBIENTE);
		r = await oficial.gravar(base, 'CBS', lido.registros, id);
		const gerado = oficial.dia(lido.geradoEm) || new Date().toISOString().slice(0, 10);
		const cob = cobertura(gerado, anterior && anterior.dia);
		await b.executar(`UPDATE ${PRI}.credito_ibscbs_consulta SET SITUACAO = 'CONCLUIDA', CONCLUIDA_EM = NOW(), GERADO_EM = :gerado, DOCUMENTOS = :n, COBRE_DE = :de, COBRE_ATE = :ate, MENSAGEM = NULL, CODIGO_ERRO = NULL, PROXIMA_VERIFICACAO = NULL
			WHERE ID = :id`, { gerado: lido.geradoEm, n: r.documentos, de: cob.de, ate: cob.ate, id });
	} catch (e) {
		if (!(e instanceof arquivos.ErroArquivo)) throw e;
		await falhar(id, 'ERRO', null, `O arquivo da Receita não pôde ser lido: ${e.message}`);
		return { situacao: 'ERRO', mensagem: e.message };
	}
	return { situacao: 'CONCLUIDA', ...r, usuario: q.USUARIO_ID };
}

/** Solicitações abertas com a hora da conferência vencida (rotina). Avisa quem pediu. */
async function verificarPendentes(opcoes = {}) {
	const linhas = await b.consultar(`SELECT ID, USUARIO_ID FROM ${PRI}.credito_ibscbs_consulta WHERE TIPO = 'API' AND SITUACAO IN ${ABERTAS} AND TIQUETE IS NOT NULL AND (PROXIMA_VERIFICACAO IS NULL OR PROXIMA_VERIFICACAO <= NOW()) LIMIT 20`);
	for (const l of linhas) {
		try {
			const r = await verificar(l.ID, { opcoes });
			if (!l.USUARIO_ID || ['PENDENTE', 'EM_PROCESSAMENTO'].includes(r.situacao)) continue;
			const ok = r.situacao === 'CONCLUIDA';
			await notificacao.criar(l.USUARIO_ID, {
				tipo: 'AVISO', titulo: ok ? 'Créditos de CBS atualizados' : 'A busca de créditos de CBS falhou', link: LINK, registroTabela: 'credito_ibscbs_consulta', registroId: l.ID, situacao: ok ? 'C' : 'E',
				mensagem: ok ? `A Receita informou créditos de ${r.documentos} documento(s).` : (r.mensagem || 'A Receita não conseguiu preparar o arquivo.'),
			});
		} catch (e) { console.error(`[créditos CBS] busca ${l.ID}:`, e.message); }
	}
	return linhas.length;
}

/** Situação das buscas para o topo da tela: última concluída, aberta, usadas hoje, e se a espera passou de 8 dias. */
async function estado(req) {
	const bases = [];
	for (const c of await configuracao.listar(req)) {
		const t = configuracao.paraTela(c);
		const ultimas = await b.consultar(`SELECT ID, TRIBUTO, SITUACAO, DOCUMENTOS, MENSAGEM, TIQUETE IS NOT NULL COM_TIQUETE, DATE_FORMAT(SOLICITADA_EM, '%Y-%m-%d %H:%i:%s') SOLICITADA, DATE_FORMAT(CONCLUIDA_EM, '%Y-%m-%d %H:%i:%s') CONCLUIDA,
				DATEDIFF(NOW(), COALESCE(GERADO_EM, CONCLUIDA_EM)) DIAS, GREATEST(0, TIMESTAMPDIFF(SECOND, NOW(), PROXIMA_VERIFICACAO)) ESPERA
			FROM ${PRI}.credito_ibscbs_consulta WHERE CNPJ_BASE = :base AND ID IN (
				SELECT MAX(ID) FROM ${PRI}.credito_ibscbs_consulta WHERE CNPJ_BASE = :base GROUP BY TRIBUTO, SITUACAO = 'CONCLUIDA')`, { base: c.base });
		const achar = (tributo, concluida) => {
			const l = ultimas.find((x) => x.TRIBUTO === tributo && (x.SITUACAO === 'CONCLUIDA') === concluida);
			return l ? { id: Number(l.ID), situacao: l.SITUACAO, documentos: Number(l.DOCUMENTOS), mensagem: l.MENSAGEM || '', solicitada_em: l.SOLICITADA, concluida_em: l.CONCLUIDA, dias: l.DIAS === null ? null : Number(l.DIAS), espera: Number(l.ESPERA) || 0 } : null;
		};
		const cbs = achar('CBS', true);
		const outra = achar('CBS', false);
		const aberta = outra && ['PENDENTE', 'EM_PROCESSAMENTO'].includes(outra.situacao) ? outra : null;
		bases.push({
			base: c.base, nome: c.nome, filiais: c.filiais, possui_credencial: t.possui_credencial, ambiente: t.ambiente, ambiente_rotulo: t.ambiente_rotulo, agendado: t.agendado,
			cbs, aberta, falha: !aberta && outra && (!cbs || outra.id > cbs.id) ? outra : null, ibs: achar('IBS', true), usadas_hoje: await usadasHoje(c.base), limite_dia: BUSCAS_POR_DIA,
			lacuna: !!cbs && cbs.dias > DIAS_JANELA_RECEITA,
		});
	}
	return bases;
}

/** Histórico das buscas e importações das empresas liberadas. */
async function historico(req, limite = 30) {
	const bases = (await configuracao.listar(req)).map((c) => c.base);
	if (!bases.length) return [];
	const linhas = await b.consultar(`SELECT C.ID id, C.CNPJ_BASE base, C.TRIBUTO tributo, C.TIPO tipo, C.ORIGEM origem, C.SITUACAO situacao, C.AMBIENTE ambiente, C.DOCUMENTOS documentos, C.ARQUIVO_NOME arquivo, C.MENSAGEM mensagem, TRIM(V.NOME) usuario,
			DATE_FORMAT(C.SOLICITADA_EM, '%Y-%m-%d %H:%i:%s') solicitada_em, DATE_FORMAT(C.CONCLUIDA_EM, '%Y-%m-%d %H:%i:%s') concluida_em, DATE_FORMAT(C.COBRE_DE, '%Y-%m-%d') cobre_de, DATE_FORMAT(C.COBRE_ATE, '%Y-%m-%d') cobre_ate
		FROM ${PRI}.credito_ibscbs_consulta C LEFT JOIN ${PUB}.cad_vend V ON V.CODIGO = C.USUARIO_ID WHERE C.CNPJ_BASE IN (:bases) ORDER BY C.ID DESC LIMIT ${Math.min(Number(limite) || 30, 200)}`, { bases });
	return linhas;
}

/** A busca é de uma empresa liberada ao usuário? */
async function pertence(req, id) {
	const [l] = await b.consultar(`SELECT CNPJ_BASE base FROM ${PRI}.credito_ibscbs_consulta WHERE ID = :id`, { id: Number(id) || 0 });
	return !!l && (await configuracao.listar(req)).some((c) => c.base === l.base);
}

module.exports = { solicitar, verificar, verificarPendentes, estado, historico, pertence, cobertura, LINK };
