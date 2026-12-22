const c = require('../comum');
const faturarPedido = require('../../vendas/faturar_pedido');
const { interno } = require('../../../controllers/vendas/pedido_venda');
const lista = require('./lista');

/*
 * Autorizar e faturar o contrato da Editora (untPlanoContrato.pas: MenuPedidoFaturamentoClick e
 * MenuFaturarPedidoAutorizadoClick). A nota sai pela rotina única do faturamento do pedido
 * (services/vendas/faturar_pedido): o contrato inteiro ou parte dele, como um pedido. O envio, o reenvio e a troca de
 * edições ficam só no desktop.
 */

const PRI = c.PRI;
const SITUACOES_FATURAR = ['AI', 'AP', 'FP'];

/** Contrato visível e com assinatura: o contrato comum é faturado pela ordem de faturamento. */
async function contratoDaEditora(id, acesso) {
	const contrato = await lista.ler(id, acesso);
	if (contrato.da_editora !== 'S') throw c.erro(409, 'Este contrato não tem assinatura de periódico: fature pela Ordem de faturamento, no módulo Vendas.');
	return contrato;
}

async function autorizar(id, { usuario, restricao }) {
	return c.b.emTransacao(null, async (t) => {
		await c.b.consultar(`SELECT CODIGO FROM ${PRI()}.cad_orca WHERE CODIGO = :id FOR UPDATE`, { id }, t);
		const contrato = await contratoDaEditora(id, { restricao, transaction: t });
		if (contrato.situacao !== 'EA') throw c.erro(409, `Só o contrato em aberto pode ser autorizado: este está ${contrato.situacao_nome.toLowerCase()}.`);
		const [{ n }] = await c.b.consultar(`SELECT COUNT(*) AS n FROM ${PRI()}.par_orca WHERE ORCAMENTO = :id`, { id }, t);
		if (!Number(n)) throw c.erro(422, 'O contrato não tem parcelas: gere as parcelas no cadastro antes de autorizar.');
		const quando = interno.agora();
		await c.b.executar(`UPDATE ${PRI()}.cad_orca SET SITUACAO = 'AI', DATA_PEDIDO = :data, HORA_PEDIDO = :hora WHERE CODIGO = :id AND SITUACAO = 'EA'`, { ...quando, id }, t);
		await interno.gravarObservacao(id, usuario, 'Pedido de faturamento autorizado pelo MaestriaTech', quando, t);
		return contrato;
	});
}

async function previa(id, { req, transacao = 0, restricao }) {
	const contrato = await contratoDaEditora(id, { restricao });
	return { ...await faturarPedido.previa(contrato.codigo, { req, transacao, contratoEditora: true }), contrato };
}

const marcarComoPedido = async (t, [d]) => { d.comoPedido = true; };

async function faturar(id, corpo, { req, restricao }) {
	const contrato = await contratoDaEditora(id, { restricao });
	if (!SITUACOES_FATURAR.includes(contrato.situacao)) throw c.erro(409, `O contrato está ${contrato.situacao_nome.toLowerCase()}: só o contrato autorizado, com saldo a faturar, pode ser faturado.`);
	const { pedidos, ...dados } = corpo;
	return { contrato, nota: await faturarPedido.faturar(contrato.codigo, dados, { req, ganchos: { aceitaContrato: true, situacoes: SITUACOES_FATURAR, aoCarregar: marcarComoPedido } }) };
}

module.exports = { SITUACOES_FATURAR, autorizar, previa, faturar };
