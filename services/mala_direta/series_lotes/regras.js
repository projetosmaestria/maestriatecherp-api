/*
 * Mala direta de séries/lotes (SAX desktop: TForm_EtiqSeriesLotes, Utilitários > Etiquetas > 349 - Série/Lotes): regras
 * puras, testadas sem banco. A consulta fica em ./consulta.js; os filtros comuns às grades em ../origem.js.
 *
 * Diferenças intencionais em relação ao desktop (docs/mala_direta/05_levantamento_series_lotes.md):
 *   - busca por palavras do produto, do lote ou da série;
 *   - na nota, só a série/lote do faturamento (TIPO = 'F'; o desktop podia trazer a de outro movimento de mesma chave);
 *   - quantidade da linha = a do item do documento.
 */
const origem = require('../origem');

const ORIGENS = {
	CADASTRO: 'Cadastro de séries/lotes', ORCAMENTO: 'Orçamento', PEDIDO: 'Pedido', FATURAMENTO: 'Faturamento (nota de saída)', LOTE_MONTAGEM: 'Lote de montagem',
};
const ORDENS = { DESCRICAO: 'Produto, lote e série', CODIGO: 'Código do produto', VALIDADE: 'Validade' };
const ORDEM_SQL = {
	DESCRICAO: 'P.DESCRICAO, P.CODIGO, LS.LOTE, LS.SERIE, LS.CODIGO', CODIGO: 'P.CODIGO, LS.LOTE, LS.SERIE, LS.CODIGO',
	VALIDADE: "IFNULL(LS.DATA_VALID, '1899-12-30') < '1900-01-02', LS.DATA_VALID, P.DESCRICAO, LS.CODIGO",
};

const filtros = (q = {}, decodificar) => origem.filtros(q, { origens: ORIGENS, ordens: ORDENS, decodificar });

/** Condições do cadastro (LS = publico.lotes_series, P = cad_prod). */
function condicoesCadastro(f) {
	const { sql, replacements } = origem.condicoesDoCadastro(f, 'P', ['P.DESCRICAO', 'P.NUM_FABRICANTE', 'P.NUM_ORIGINAL', 'P.OUTRO_COD', 'LS.LOTE', 'LS.SERIE'], ['P.CODIGO']);
	return { sql: ['LS.CODIGO > 0', sql].filter(Boolean).join('\n\t\tAND '), replacements };
}

const ordem = (f) => ORDEM_SQL[f.ordem];

const registroDaGeracao = (r, decodificar) => origem.registroDaGeracao(r, ORIGENS, decodificar);

module.exports = { ORIGENS, ORDENS, SITUACOES: origem.SITUACOES, INDEXADOS: origem.INDEXADOS, filtros, condicoesCadastro, ordem, registroDaGeracao };
