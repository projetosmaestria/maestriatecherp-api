/*
 * Venda e Faturamento > Serviços > Cadastro (SAX desktop: _Shared/Servicos.pas, CadServicos.pas, ForServ.pas,
 * FornecServ.pas, ClientesServ.pas e RelServicos.pas; tabela publico.cad_serv).
 *   regras.js         conferência do que a tela manda e o texto do histórico (funções puras)
 *   classificacoes.js tabela de classificação do item de documento fiscal (modelos 21 e 22)
 *   catalogo.js       expressões SQL, filtro avançado e colunas da grid
 *   consulta.js       listagem, serviço com o uso e opções da tela
 *   gravacao.js       gravar, excluir e inativar/reativar
 *   acoes.js          fornecedores do serviço e clientes que compraram
 * O mini-cadastro da venda e das compras (services/compras/servico.js) grava por aqui.
 */
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');
const acoes = require('./acoes');

module.exports = {
	regras, catalogo, consulta, acoes,
	listar: consulta.listar, ler: consulta.ler, opcoes: consulta.opcoes,
	gravar: gravacao.gravar, excluir: gravacao.excluir, mudarSituacao: gravacao.mudarSituacao,
};
