/*
 * Mala direta de grades (SAX desktop: TForm_EtiqGrades, Utilitários > Etiquetas > 018 - Grades): regras puras, testadas
 * sem banco. A consulta fica em ./consulta.js; os filtros comuns às séries/lotes em ../origem.js.
 *
 * Diferenças intencionais em relação ao desktop (docs/mala_direta/04_levantamento_grades.md):
 *   - preço de cada grade na tabela certa (o desktop ligava grade_tabprecos.GRADE ao código da tabela);
 *   - filtro da empresa na nota pela empresa da nota (o desktop usava uma tabela que não estava na consulta);
 *   - tabela padrão = a do colaborador (tabprecos_vendedor), como nas outras telas da web;
 *   - quantidade da linha = a do item do documento.
 */
const { indexar, precoVigente } = require('../produtos/regras');
const origem = require('../origem');

const ORIGENS = { CADASTRO: 'Cadastro de grades', ORCAMENTO: 'Orçamento', PEDIDO: 'Pedido', FATURAMENTO: 'Faturamento (nota de saída)' };
const ORDENS = { DESCRICAO: 'Descrição', CODIGO: 'Código' };
const ORDEM_SQL = { DESCRICAO: 'G.DESCRICAO, G.CODIGO', CODIGO: 'G.CODIGO' };

const filtros = (q = {}, decodificar) => origem.filtros(q, { origens: ORIGENS, ordens: ORDENS, decodificar });

/** Condições do cadastro (G = publico.grades). */
function condicoesCadastro(f) {
	const { sql, replacements } = origem.condicoesDoCadastro(f, 'G', ['G.DESCRICAO', 'G.NUM_ORIGINAL', 'G.NUM_FABRICANTE', 'G.OUTRO_COD'], ['G.CODIGO']);
	return { sql: ['G.CODIGO > 0', sql].filter(Boolean).join('\n\t\tAND '), replacements };
}

const ordem = (f) => ORDEM_SQL[f.ordem];

const registroDaGeracao = (r, decodificar) => origem.registroDaGeracao(r, ORIGENS, decodificar);

/** Preço, promoção, validade e preço vigente de uma tabela, com o índice das grades indexadas. */
function precoDaTabela(linha, grade, { indice, hoje }) {
	const p = linha || {};
	const preco = indexar(p.PRECO, grade.INDEXADO, indice);
	const promocao = indexar(p.PROMOCAO, grade.INDEXADO, indice);
	const validade = p.VALIDADE || '';
	return { preco, promocao, validade, vigente: precoVigente({ preco, promocao, validade }, hoje) };
}

module.exports = { ORIGENS, ORDENS, SITUACOES: origem.SITUACOES, INDEXADOS: origem.INDEXADOS, filtros, condicoesCadastro, ordem, registroDaGeracao, precoDaTabela };
