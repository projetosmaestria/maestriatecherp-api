/*
 * Parâmetros > Parâmetros da API (SAX desktop: _Shared/api/uFrmConsultaParametroAPISAX.pas e uFrmParametrosAPISAX.pas).
 * Tokens de acesso à API SAX, com as permissões por recurso e as liberações de empresas, marcas, fornecedores, setores
 * e centros de custo, a fila de integração e o faturamento de pedido de compra.
 *
 *   catalogo.js  recursos/métodos, situações, opções e as listas filhas
 *   regras.js    regras puras (token, situações, pedido da tela, colunas, resumo para log)
 *   consulta.js  leituras (listagem, um parâmetro, opções da tela e do faturamento)
 *   segredo.js   token de integração cifrado, para um supervisor poder vê-lo de novo
 *   gravacao.js  incluir/alterar e excluir, em transação
 */
module.exports = {
	catalogo: require('./catalogo'),
	regras: require('./regras'),
	...require('./consulta'),
	...require('./gravacao'),
};
