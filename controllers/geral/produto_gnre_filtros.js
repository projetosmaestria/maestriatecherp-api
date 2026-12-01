const { criarFiltrosGnre } = require('./tabela_uf_gnre_filtros');

/*
 * Filtro avançado e colunas da grid da listagem de Tributações > Produtos GNRe
 * (controllers/geral/produto_gnre.js). Mesma estrutura de Detalhamentos GNRe: ver tabela_uf_gnre_filtros.js.
 */
module.exports = criarFiltrosGnre({
	tabela: 'produtos_gnre',
	colunaUso: 'PRODUTO_GNRE_ID',
	rotuloCodigo: 'Código do produto',
	rotuloGrid: 'Produto',
	tipoGrid: 'produto',
	nomePlural: 'produtos GNRe',
});
