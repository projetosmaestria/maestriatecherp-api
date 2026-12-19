const regras = require('./regras');
const contexto = require('./contexto');
const estacao = require('./estacao');
const produto = require('./produto');
const autorizacao = require('./autorizacao');
const venda = require('./venda');

/*
 * SAX PDV (frente de caixa do SAX Separação) pela API — rotas /pdv (routes/vendas/pdv.js). Migração da Venda rápida
 * do desktop: contexto da estação, busca de produto, configuração da estação, senha do supervisor e a venda gravada
 * direto no faturamento (nota de saída com o perfil da Venda rápida).
 */
module.exports = {
	ErroPdv: regras.ErroPdv,
	regras,
	contexto: contexto.contexto,
	estacoes: estacao.listar,
	opcoesEstacao: estacao.opcoes,
	configurarEstacao: estacao.configurar,
	produtoPorCodigo: produto.porCodigo,
	buscarProdutos: produto.buscar,
	buscarClientes: contexto.buscarClientes,
	autorizar: autorizacao.emitir,
	gravarVenda: venda.gravar,
};
