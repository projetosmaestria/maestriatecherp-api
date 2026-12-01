const ProdutoGnre = require('../../models/geral/produto_gnre');
const filtros = require('../../controllers/geral/produto_gnre_filtros');
const { criarCadastroGnre, ErroTabelaGnre } = require('./tabela_uf_gnre');

/*
 * Tributações > Produtos GNRe (SAX desktop: _Shared/forms_consulta/uFrmConsultaProdutoGNRe.pas,
 * uFrmCadastroProdutoGNRe.pas e entidade/uProdutoGNRe.pas). As regras são as mesmas de Detalhamentos GNRe e
 * ficam em services/geral/tabela_uf_gnre.js; aqui só a configuração desta tabela. A descrição é gravada em
 * maiúsculas, como a tela do desktop.
 */
module.exports = {
	ErroProdutoGnre: ErroTabelaGnre,
	...criarCadastroGnre({
		model: ProdutoGnre,
		tabela: 'produtos_gnre',
		colunaUso: 'PRODUTO_GNRE_ID',
		filtros,
		nome: 'produto',
		titulo: 'Produto GNRe',
		tituloPlural: 'produtos GNRe',
		descricaoMaiuscula: true,
	}),
};
