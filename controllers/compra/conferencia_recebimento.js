const helper = require('../../utils/helper.util');
const servico = require('../../services/compra/conferencia_recebimento');
const estoque = require('../../services/estoque/movimento');

/*
 * Compras > Pedidos > Conferência do recebimento (aplicativo e SAX Web). As regras ficam no serviço
 * (services/compra/conferencia_recebimento.js); aqui só a tradução de rota → serviço → resposta.
 */

const codigoDaRota = (req) => parseInt(helper.verificarDecodificarPk(req.params.id), 10) || 0;

function responder(res, promessa, status = 200) {
	return promessa
		.then((dados) => res.status(status).json(dados))
		.catch((erro) => {
			if (estoque.responderErro(res, erro)) return;
			if (erro instanceof servico.ErroConferencia) {
				return res.status(erro.status).json({ message: erro.message, ...(erro.problemas ? { problemas: erro.problemas } : {}) });
			}
			console.error('[conferencia_recebimento]', erro);
			return res.status(500).json({ message: 'Erro ao processar a conferência do recebimento.' });
		});
}

module.exports.index = (req, res) => responder(res, servico.listar(req));
module.exports.show = (req, res) => responder(res, servico.obter(req, codigoDaRota(req)));
module.exports.iniciar = (req, res) => responder(res, servico.iniciar(req, codigoDaRota(req), req.body || {}));
module.exports.ocorrencias = (req, res) => responder(res, servico.registrarOcorrencias(req, codigoDaRota(req), req.body || {}), 201);
module.exports.gravar = (req, res) => responder(res, servico.gravar(req, codigoDaRota(req), req.body || {}));
module.exports.cancelar = (req, res) => responder(res, servico.cancelarSessao(req, codigoDaRota(req), req.body || {}));
module.exports.fotos = (req, res) => responder(res, servico.listarFotos(req, codigoDaRota(req), req.query.sequencia));
module.exports.enviarFotos = (req, res) => responder(res, servico.enviarFotos(req, codigoDaRota(req), req.body || {}), 201);
module.exports.excluirFoto = (req, res) => responder(res, servico.excluirFoto(req, codigoDaRota(req), req.params.foto));
