const servico = require('../../services/vendas/conferencia');

/*
 * Conferência do SAX Separação (Windows) pela API — rotas /conferencia (routes/vendas/conferencia.js).
 * Erros em JSON { codigo, message, ...dados } com codigo estável para o aplicativo decidir (em_uso, trava_perdida,
 * alterado_por_fora, sem_estoque, diferenca_cega, recusado, fora_dos_status, sem_permissao, autorizacao_invalida...).
 */
function responder(res, promessa, status = 200) {
	return promessa
		.then((r) => res.status(status).json(r))
		.catch((e) => {
			if (e instanceof servico.ErroConferencia) return res.status(e.status).json({ codigo: e.codigo, message: e.message, mensagem: e.message, ...e.dados });
			console.error('Conferência (MaestriaTech Separação):', e);
			return res.status(500).json({ codigo: 'erro', message: 'Não foi possível concluir a operação agora. Tente de novo ou fale com o suporte.' });
		});
}

module.exports.contexto = (req, res) => responder(res, servico.contexto(req, req.query.empresa));
module.exports.empresas = (req, res) => responder(res, servico.empresas(req));
module.exports.setores = (req, res) => responder(res, servico.setores(req));
module.exports.pedidos = (req, res) => responder(res, servico.pedidos(req, req.query));
module.exports.carrinhos = (req, res) => responder(res, servico.carrinhos(req, req.query));
module.exports.carrinhoPeloCodigo = (req, res) => responder(res, servico.carrinhoPeloCodigo(req, req.params.codigo, req.query));
module.exports.liberarCarrinho = (req, res) => responder(res, servico.liberarCarrinho(req, req.params.codigo, req.body || {}));
module.exports.abrir = (req, res) => responder(res, servico.abrir(req, req.body || {}), 201);
module.exports.sinal = (req, res) => responder(res, servico.sinal(req, req.params.id, req.body || {}));
module.exports.ocorrencias = (req, res) => responder(res, servico.ocorrencias(req, req.params.id, req.body || {}));
module.exports.codigo = (req, res) => responder(res, servico.codigo(req, req.params.id, req.params.codigo));
module.exports.trocarSetor = (req, res) => responder(res, servico.trocarSetor(req, req.params.id, req.body || {}));
module.exports.estoque = (req, res) => responder(res, servico.estoque(req, req.params.id, req.body || {}));
module.exports.volumes = (req, res) => responder(res, servico.volumes(req, req.params.id));
module.exports.gravar = (req, res) => responder(res, servico.gravar(req, req.params.id, req.body || {}));
module.exports.cancelar = (req, res) => responder(res, servico.cancelar(req, req.params.id, req.body || {}));
module.exports.autorizar = (req, res) => responder(res, servico.autorizar(req, req.body || {}), 201);
module.exports.liberarTrava = (req, res) => responder(res, servico.liberarTrava(req, req.params.pedido));
module.exports.diferencas = (req, res) => responder(res, servico.diferencas(req, req.query));
