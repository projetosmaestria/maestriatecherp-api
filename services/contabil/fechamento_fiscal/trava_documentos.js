const b = require('../../fiscal/dfe/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const trava = require('./trava');

/*
 * Trava do mês fiscal fechado para notas e CT-e (docs/contador/01_decisoes.md, etapa 5, entrega 3): quem inclui, altera,
 * cancela ou exclui um deles chama esta rotina dentro da transação, antes de gravar (no cancelamento, antes de chamar a SEFAZ).
 *
 * Só conta o documento que entra no mês fiscal, com o mesmo critério da foto (documentos.js): série que gera livro fiscal,
 * com número e, na nota, gravada sem erro (a que ficou com erro precisa poder ser excluída e refeita).
 * O que o órgão já fez (autorização, consulta, documento já cancelado na SEFAZ) não passa por aqui: decisão 7.
 */

const PRI = () => bancoEmpresa.banco('principal');
const ONDE = 'Contábil e Escrita > Gerar e conferir SPED > Conferência do mês';
const DOCS = {
	NOTA: { tabela: 'cad_nf', codigo: 'CODIGO', filial: 'FILIAL', serie: 'SERIE', condicao: "N.NUMERO_NF <> 0 AND N.ERRO_GRAV <> 'S'" },
	CTE: { tabela: 'cad_cte', codigo: 'ID_CTE', filial: 'LIG_ID_FILIAL', serie: 'LIG_ID_SERIE', condicao: 'N.NUMERO_CTE <> 0' },
};

class ErroMesFechado extends Error {
	constructor(mensagem) {
		super(mensagem);
		this.status = 409;
	}
}
const erroPadrao = (m) => new ErroMesFechado(m);

/** Documentos gravados que entram no mês fiscal: [{ codigo, filial, data }]. */
async function lerFiscais(tipo, codigos, transaction) {
	const d = DOCS[tipo];
	const ids = [...new Set([].concat(codigos).map(Number).filter((x) => x > 0))];
	if (!ids.length) return [];
	const linhas = await b.consultar(`SELECT N.${d.codigo} codigo, N.${d.filial} filial, DATE_FORMAT(N.DATA_SAIDA_ENTRADA, '%Y-%m-%d') data
		FROM ${PRI()}.${d.tabela} N JOIN ${PRI()}.series S ON S.CODIGO = N.${d.serie} AND S.FILIAL = N.${d.filial}
		WHERE N.${d.codigo} IN (:ids) AND S.GERAR = 'S' AND ${d.condicao}`, { ids }, transaction);
	return linhas || [];
}

/** Lança criarErro(mensagem) se algum dos documentos gravados for de mês fechado. acao: verbo no infinitivo ("excluir a nota"). */
async function exigir(tipo, codigos, acao, criarErro = erroPadrao, transaction = undefined) {
	await trava.exigirAberto(await lerFiscais(tipo, codigos, transaction), acao, criarErro, transaction);
}

/** O mesmo para o que ainda vai ser gravado, ou vai mudar de data. novos: { filial, serie, data } ou uma lista. */
async function exigirNovos(novos, acao, criarErro = erroPadrao, transaction = undefined) {
	const lista = [].concat(novos);
	const fechados = await trava.fechados(lista, transaction);
	if (!fechados.length) return;
	const doMes = (d) => fechados.some((f) => f.filial === Number(d.filial) && f.mes === trava.mesDe(d.data));
	const travados = lista.filter(doMes);
	const series = await b.consultar(`SELECT CODIGO serie, FILIAL filial FROM ${PRI()}.series WHERE CODIGO IN (:series) AND GERAR = 'S'`,
		{ series: [...new Set(travados.map((d) => Number(d.serie) || 0))] }, transaction);
	const fiscal = (d) => series.some((s) => Number(s.serie) === Number(d.serie) && Number(s.filial) === Number(d.filial));
	await trava.exigirAberto(travados.filter(fiscal), acao, criarErro, transaction);
}

/** Motivo de cada documento de mês fechado, para prévias e listas de impedimentos: Map(codigo → texto). */
async function motivos(tipo, codigos, transaction) {
	const docs = await lerFiscais(tipo, codigos, transaction);
	const fechados = await trava.fechados(docs, transaction);
	const mapa = new Map();
	for (const d of docs) {
		const mes = trava.mesDe(d.data);
		if (fechados.some((f) => f.filial === Number(d.filial) && f.mes === mes)) mapa.set(Number(d.codigo), `mês fiscal ${trava.mesBr(mes)} fechado (reabra em ${ONDE})`);
	}
	return mapa;
}

module.exports = {
	ErroMesFechado, exigirNovos,
	exigirNotas: (...a) => exigir('NOTA', ...a), exigirCtes: (...a) => exigir('CTE', ...a),
	motivosNotas: (...a) => motivos('NOTA', ...a), motivosCtes: (...a) => motivos('CTE', ...a),
};
