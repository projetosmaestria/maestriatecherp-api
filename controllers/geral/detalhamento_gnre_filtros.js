const { criarFiltrosGnre } = require('./tabela_uf_gnre_filtros');

/*
 * Filtro avançado e colunas da grid da listagem de Tributações > Detalhamentos GNRe
 * (controllers/geral/detalhamento_gnre.js). Mesma estrutura de Produtos GNRe: ver tabela_uf_gnre_filtros.js.
 */
module.exports = criarFiltrosGnre({
	tabela: 'detalhamentos_gnre',
	colunaUso: 'DETALHAMENTO_GNRE_ID',
	rotuloCodigo: 'Código do detalhamento',
	rotuloGrid: 'Detalhamento',
	tipoGrid: 'detalhamento',
	nomePlural: 'detalhamentos GNRe',
});
