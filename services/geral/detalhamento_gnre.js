const DetalhamentoGnre = require('../../models/geral/detalhamento_gnre');
const filtros = require('../../controllers/geral/detalhamento_gnre_filtros');
const { criarCadastroGnre, ErroTabelaGnre } = require('./tabela_uf_gnre');

/*
 * Tributações > Detalhamentos GNRe (SAX desktop: _Shared/forms_consulta/uFrmConsultaDetalhamentoGNRe.pas,
 * uFrmCadastroDetalhamentoGNRe.pas e entidade/uDetalhamentoGNRe.pas). As regras são as mesmas de Produtos
 * GNRe e ficam em services/geral/tabela_uf_gnre.js; aqui só a configuração desta tabela.
 */
module.exports = {
	ErroDetalhamentoGnre: ErroTabelaGnre,
	...criarCadastroGnre({
		model: DetalhamentoGnre,
		tabela: 'detalhamentos_gnre',
		colunaUso: 'DETALHAMENTO_GNRE_ID',
		filtros,
		nome: 'detalhamento',
		titulo: 'Detalhamento GNRe',
		tituloPlural: 'detalhamentos GNRe',
	}),
};
