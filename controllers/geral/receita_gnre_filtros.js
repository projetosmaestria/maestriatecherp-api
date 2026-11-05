const { criarFiltrosGnre } = require('./tabela_uf_gnre_filtros');

/*
 * Filtro avançado e colunas da grid da listagem de Tributações > Receitas GNRe
 * (controllers/geral/receita_gnre.js). Mesma estrutura de Produtos GNRe: ver tabela_uf_gnre_filtros.js.
 */
module.exports = criarFiltrosGnre({
	tabela: 'receitas_gnre',
	colunaUso: 'RECEITA_GNRE_ID',
	rotuloCodigo: 'Código da receita',
	rotuloGrid: 'Receita',
	tipoGrid: 'receita',
	nomePlural: 'receitas GNRe',
});
