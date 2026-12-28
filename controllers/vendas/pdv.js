const servico = require('../../services/vendas/pdv');

/*
 * SAX PDV (frente de caixa do SAX Separação) pela API — rotas /pdv (routes/vendas/pdv.js).
 * Erros em JSON { codigo, message, mensagem, ...dados } com codigo estável para a tela decidir (caixa_fechado,
 * precisa_autorizacao, sem_permissao, total_diferente, pagamento_insuficiente, estacao_nao_configurada...).
 */
function responder(res, promessa, status = 200) {
	return promessa
		.then((r) => res.status(status).json(r))
		.catch((e) => {
			if (e instanceof servico.ErroPdv || (e && e.codigo && e.status && e.dados)) {
				return res.status(e.status).json({ codigo: e.codigo, message: e.message, mensagem: e.message, ...e.dados });
			}
			console.error('MaestriaTech PDV:', e);
			return res.status(500).json({ codigo: 'erro', message: 'Não foi possível concluir a operação agora. Tente de novo ou fale com o suporte.' });
		});
}

module.exports.contexto = (req, res) => responder(res, servico.contexto(req, req.query.empresa));
module.exports.estacoes = (req, res) => responder(res, servico.estacoes(req, req.query.empresa));
module.exports.opcoesEstacao = (req, res) => responder(res, servico.opcoesEstacao(req, req.query.empresa));
module.exports.configurarEstacao = (req, res) => responder(res, servico.configurarEstacao(req, req.body || {}));
module.exports.produtoPorCodigo = (req, res) => responder(res, servico.produtoPorCodigo(req, req.params.codigo, req.query));
module.exports.buscarProdutos = (req, res) => responder(res, servico.buscarProdutos(req, req.query));
module.exports.carga = (req, res) => responder(res, servico.carga(req, req.query));
module.exports.buscarClientes = (req, res) => responder(res, servico.buscarClientes(req, req.query));
module.exports.vendedores = (req, res) => responder(res, servico.vendedores(req, req.query));
module.exports.garantia = (req, res) => responder(res, servico.garantia(req, req.query));
module.exports.lotes = (req, res) => responder(res, servico.lotes(req, req.query));
module.exports.autorizar = (req, res) => responder(res, servico.autorizar(req, req.body || {}), 201);
module.exports.gravarVenda = (req, res) => responder(res, servico.gravarVenda(req, req.body || {}), 201);
module.exports.situacaoCaixa = (req, res) => responder(res, servico.situacaoCaixa(req, req.query));
module.exports.contasCaixa = (req, res) => responder(res, servico.contasCaixa(req, req.query));
module.exports.abrirCaixa = (req, res) => responder(res, servico.abrirCaixa(req, req.body || {}), 201);
module.exports.sangria = (req, res) => responder(res, servico.sangria(req, req.body || {}), 201);
module.exports.suprimento = (req, res) => responder(res, servico.suprimento(req, req.body || {}), 201);
module.exports.gaveta = (req, res) => responder(res, servico.gaveta(req, req.body || {}), 201);
module.exports.fecharCaixa = (req, res) => responder(res, servico.fecharCaixa(req, req.body || {}));
module.exports.vendas = (req, res) => responder(res, servico.vendas(req, req.query));
module.exports.cupom = (req, res) => responder(res, servico.cupom(req, req.params.chave));
module.exports.reemitirNfce = (req, res) => responder(res, servico.reemitirNfce(req, req.params.chave, req.body || {}));
module.exports.cancelarVenda = (req, res) => responder(res, servico.cancelarVenda(req, req.params.chave, req.body || {}));
module.exports.gerarPix = (req, res) => responder(res, servico.gerarPix(req, req.body || {}), 201);
module.exports.consultarPix = (req, res) => responder(res, servico.consultarPix(req, req.params.id, req.query));
module.exports.confirmarPix = (req, res) => responder(res, servico.confirmarPix(req, req.params.id, req.body || {}));
module.exports.cancelarPix = (req, res) => responder(res, servico.cancelarPix(req, req.params.id, req.body || {}));
module.exports.reservarCupomNextop = (req, res) => responder(res, servico.reservarCupomNextop(req, req.body || {}), 201);
module.exports.cancelarCupomNextop = (req, res) => responder(res, servico.cancelarCupomNextop(req, req.params.cupom, req.body || {}));
