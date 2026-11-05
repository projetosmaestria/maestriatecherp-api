const ReceitaGnre = require('../../models/geral/receita_gnre');
const filtros = require('../../controllers/geral/receita_gnre_filtros');
const { criarCadastroGnre, ErroTabelaGnre } = require('./tabela_uf_gnre');

/*
 * Tributações > Receitas GNRe (SAX desktop: _Shared/forms_consulta/uFrmConsultaReceitaGNRe.pas,
 * forms_cadastro/uFrmCadastroReceitaGNRe.pas e entidade/uReceitaGNRe.pas). As regras são as mesmas de
 * Produtos e Detalhamentos GNRe e ficam em services/geral/tabela_uf_gnre.js; aqui só a configuração desta
 * tabela (descrição em maiúsculas e com até 100 caracteres, o tamanho da coluna).
 */
module.exports = {
	ErroReceitaGnre: ErroTabelaGnre,
	...criarCadastroGnre({
		model: ReceitaGnre,
		tabela: 'receitas_gnre',
		colunaUso: 'RECEITA_GNRE_ID',
		filtros,
		nome: 'receita',
		titulo: 'Receita GNRe',
		tituloPlural: 'receitas GNRe',
		descricaoMaiuscula: true,
		tamanhoDescricao: 100,
		feminino: true,
	}),
};
