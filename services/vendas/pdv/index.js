const regras = require('./regras');
const contexto = require('./contexto');
const estacao = require('./estacao');
const produto = require('./produto');
const autorizacao = require('./autorizacao');
const venda = require('./venda');
const caixa = require('./caixa');
const consulta = require('./consulta');
const cancelamento = require('./cancelamento');
const pix = require('./pix');
const carga = require('./carga');
const nextop = require('./nextop');
const garantia = require('./garantia');
const lotes = require('./lotes');

/*
 * SAX PDV (frente de caixa do SAX Separação) pela API — rotas /pdv (routes/vendas/pdv.js). Migração da Venda rápida
 * do desktop: contexto da estação, busca de produto, configuração da estação, senha do supervisor e a venda gravada
 * direto no faturamento (nota de saída com o perfil da Venda rápida), e o caixa da estação (abrir com o fundo de
 * troco, sangria, suprimento e fechamento cego), a NFC-e pelo SysNF, o cupom impresso, o cancelamento do cupom e o
 * PIX com QR Code (cobrança dinâmica no banco ou QR estático com a chave da conta) e a Nextop (cupom do monitoramento).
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
	carga: carga.carga,
	buscarClientes: contexto.buscarClientes,
	vendedores: contexto.vendedores,
	garantia: garantia.consultar,
	lotes: lotes.consultar,
	autorizar: autorizacao.emitir,
	gravarVenda: venda.gravar,
	situacaoCaixa: caixa.situacao,
	contasCaixa: caixa.contas,
	abrirCaixa: caixa.abrir,
	sangria: caixa.sangria,
	suprimento: caixa.suprimento,
	gaveta: caixa.gaveta,
	fecharCaixa: caixa.fechar,
	vendas: consulta.listar,
	cupom: consulta.cupom,
	reemitirNfce: consulta.reemitir,
	cancelarVenda: cancelamento.cancelar,
	gerarPix: pix.gerar,
	consultarPix: pix.consultar,
	confirmarPix: pix.confirmar,
	cancelarPix: pix.cancelar,
	reservarCupomNextop: nextop.reservar,
	cancelarCupomNextop: nextop.cancelar,
};
