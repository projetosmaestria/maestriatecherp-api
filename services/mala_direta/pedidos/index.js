/*
 * Mala direta de pedidos (SAX desktop: TForm_EtiqPedidos, Utilitários > Etiquetas > 322 - Pedidos): um pedido, os itens e o
 * local deles no setor. A tela marca os itens e ajusta cópias e volumes; o PDF sai pelo motor de etiquetas (origem PEDIDO,
 * services/etiquetas/), que lê o pedido e os itens pelas mesmas consultas usadas aqui.
 *
 * Diferenças intencionais em relação ao desktop (docs/mala_direta/07_levantamento_pedidos.md): só pedidos das empresas
 * liberadas; volumes sugeridos pela regra da geração (o desktop mostrava o do cadastro e recalculava ao imprimir); custos
 * não aparecem na tela (na etiqueta, só com a 009.11).
 */
const produtos = require('../produtos/consulta');
const dados = require('../../etiquetas/dados');
const { volumesDoProduto } = require('../../etiquetas/expansao');
const { ErroMalaDireta, limpo } = require('../comum');

function itemDaGrid(i, caracteristicas) {
	const quantidade = Number(i.QUANTIDADE) || 0;
	return {
		seq: Number(i.SEQUENCIA), codigo: Number(i.PRODUTO) || null, descricao: limpo(i.DESCRICAO), codigo_barras: limpo(i.NUM_FABRICANTE), referencia: limpo(i.NUM_ORIGINAL),
		outro_codigo: limpo(i.OUTRO_COD), quantidade, quantidade_separada: Number(i.QTDE_SEPARADA) || 0, unidade: limpo(i.UNIDADE), preco: Number(i.UNITARIO) || 0,
		total: quantidade * (Number(i.UNITARIO) || 0), grupo: limpo(i.GRUPO), marca: limpo(i.MARCA), local: limpo(i.LOCAL_SETOR), complemento: limpo(i.COMPLEMENTO),
		contato: limpo(i.CONTATO), ordem_compra: limpo(i.ORDEM_COMPRA), item_ordem_compra: Number(i.ITEM_ORDEM_COMPRA) || null,
		caracteristicas: caracteristicas.textos.filter(Boolean).join(' × '), quantidade_caracteristica: caracteristicas.quantidade,
		copias: 1, volumes: volumesDoProduto(i.VOLUMES, quantidade),
	};
}

/** Cabeçalho e itens de um pedido (empresa liberada) com o local no setor escolhido ou no do colaborador. */
async function consultar(req, pedido, setorEscolhido) {
	const ctx = await produtos.contexto(req);
	const setor = produtos.setorDoLocal(ctx, setorEscolhido);
	const [p] = await dados.lerPedidos(req, [pedido], new Set());
	if (!p) throw new ErroMalaDireta(`Pedido ${pedido} não encontrado (ou de empresa não liberada para você).`, 404);
	const [itens, caracteristicas] = await Promise.all([dados.lerItensPedido([pedido], setor), dados.lerCaracteristicasPedido([pedido])]);
	return {
		pedido: {
			id: Number(p.CODIGO), codigo: Number(p.CODIGO), empresa: limpo(p.E_FANTASIA) || limpo(p.E_RAZAO), data: p.DATA_PEDIDO, situacao: limpo(p.SITUACAO), tipo: limpo(p.TIPO_PEDIDO),
			cliente: Number(p.P_CODIGO) || null, nome: limpo(p.P_NOME), cidade_uf: [p.P_CIDADE, p.P_UF].map(limpo).filter(Boolean).join(' - '), vendedor: limpo(p.VEND_NOME),
			transportadora: limpo(p.TRANSP), volumes: Math.ceil(Number(p.VOLUMES) || 0),
		},
		data: itens.map((i) => itemDaGrid(i, dados.caracteristicasDoItem(i, caracteristicas))),
		total: itens.length, truncado: false, setor,
		avisos: itens.length ? [] : [`O pedido ${pedido} não tem produtos.`],
	};
}

/** Setores liberados (local do produto) e o do colaborador. */
async function opcoes(req) {
	const ctx = await produtos.contexto(req);
	return { setores: produtos.setoresDaTela(ctx), setor_padrao: ctx.setorPadrao };
}

module.exports = { consultar, opcoes };
