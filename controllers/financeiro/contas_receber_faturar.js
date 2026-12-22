const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { tituloDaRota, LOG } = require('./contas_receber');
const { pode, semPermissao } = require('../vendas/pedido_venda').interno;
const { PERMISSAO_FATURAR, CAMINHO_017 } = require('../vendas/pedido_venda_faturar').interno;
const faturarPedido = require('../../services/vendas/faturar_pedido');
const servico = require('../../services/vendas/faturar_recebimento');

/*
 * Recebimentos > Mais ações > Gerar faturamento e Contrato de origem (services/vendas/faturar_recebimento.js):
 *   GET  /contas_receber/:id/origem    pedido ou contrato do título (quem vê o título)
 *   GET  /contas_receber/:id/faturar   prévia da nota (019.16)
 *   POST /contas_receber/:id/faturar   grava a nota (019.16; bloqueio de venda do cliente: 017.21)
 */

function responder(res, erro, acao) {
	if (erro instanceof faturarPedido.ErroFaturar) {
		const corpo = { message: erro.message, erros: erro.erros, ...erro.extra };
		if (erro.status === 409 && erro.extra && erro.extra.codigo === 'credito' && erro.extra.permissao) corpo.permissao = { ...erro.extra.permissao, caminho: CAMINHO_017 };
		return res.status(erro.status).json(corpo);
	}
	console.error(`Faturar recebimento (${acao}):`, erro);
	return res.status(500).json({ message: `Não foi possível ${acao}. Nada foi gravado.` });
}

module.exports.origem = async function (req, res) {
	try {
		const t = await tituloDaRota(req, res);
		if (!t) return;
		const r = await servico.origem(t.codigo);
		res.json({ ...r, pedido: r.pedido ? helper.verificarCodificarPk(r.pedido) : null });
	} catch (erro) {
		return responder(res, erro, 'consultar a origem do título');
	}
};

module.exports.previa = async function (req, res) {
	try {
		if (!(await pode(PERMISSAO_FATURAR, req))) return semPermissao(res, 'faturar recebimentos', PERMISSAO_FATURAR);
		const t = await tituloDaRota(req, res);
		if (!t) return;
		const r = await servico.previa(t.codigo, { req, transacao: Number(req.query.transacao) || 0, destinatario: req.query.destinatario });
		if (!r) return res.status(404).json({ message: 'Título não encontrado.' });
		res.json({ ...r, permissoes: { liberar_credito: await pode({ codigo: '017.21' }, req) } });
	} catch (erro) {
		return responder(res, erro, 'carregar os dados do faturamento');
	}
};

module.exports.faturar = async function (req, res) {
	try {
		if (!(await pode(PERMISSAO_FATURAR, req))) return semPermissao(res, 'faturar recebimentos', PERMISSAO_FATURAR);
		const t = await tituloDaRota(req, res);
		if (!t) return;
		const r = await servico.faturar(t.codigo, req.body || {}, { req });
		await auditoria.registrar(req, {
			...LOG, registroId: r.titulo, acao: 'A', antes: { chave_mvto: 0 }, depois: { chave_mvto: r.nota },
			descricao: `doc. ${r.documento || r.titulo} - nota ${r.serie.nome}-${r.numero} gerada pelo recebimento (pedido ${r.pedido})`,
		});
		res.status(201).json({ message: `Título faturado na nota ${r.serie.nome}-${r.numero}.`, ...r });
	} catch (erro) {
		return responder(res, erro, 'faturar o recebimento');
	}
};
