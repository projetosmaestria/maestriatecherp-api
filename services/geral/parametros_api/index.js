/*
 * Parâmetros > Parâmetros da API (SAX desktop: _Shared/api/uFrmConsultaParametroAPISAX.pas e uFrmParametrosAPISAX.pas).
 * Tokens de acesso à API do SAX Web: tipo, usuário de integração, segurança e o acesso da Demander.
 *
 *   catalogo.js  recursos/métodos (para a conversão), tabelas filhas, padrões do desktop e limites
 *   regras.js    regras puras (token, pedido da tela, colunas, resumo para log)
 *   consulta.js  leituras (listagem, um parâmetro, opções da tela)
 *   demander.js  usuário, senha e empresa da pronta entrega da Demander
 *   segredo.js   token de integração cifrado, para um supervisor poder vê-lo de novo
 *   gravacao.js  incluir/alterar e excluir, em transação
 */
module.exports = {
	catalogo: require('./catalogo'),
	regras: require('./regras'),
	...require('./consulta'),
	...require('./gravacao'),
};
