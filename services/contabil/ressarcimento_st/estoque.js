const leitura = require('./leitura');
const regras = require('./regras');
const { comprasDoArquivo } = require('./regras_pr');
const b = require('../../fiscal/dfe/banco');

/*
 * ICMS ST médio por unidade do estoque (registro H030 do SPED Fiscal, motivo de inventário 06). Só leitura. Usa as compras
 * que cobrem a quantidade em estoque, da mais nova para a mais antiga e mês a mês, como no cálculo do Paraná. Vale o valor
 * já gravado na tela do ressarcimento (inclusive o informado pelo usuário); sem ele, o da nota ou do XML.
 */

const { PRI, lotes } = leitura;
const { n } = regras;
const r6 = (v) => Math.round((n(v) + Number.EPSILON) * 1e6) / 1e6;

async function lerGravadas(ids) {
	const mapa = new Map();
	for (const lote of lotes(ids)) {
		for (const e of await b.consultar(`SELECT ID_MVTO, ORIGEM, BASE_ST, VALOR_ICMS, VALOR_ST, VALOR_FCP_ST FROM ${PRI}.ressarcimento_st_entrada WHERE ID_MVTO IN (:lote)`, { lote })) {
			mapa.set(n(e.ID_MVTO), { origem: e.ORIGEM, base_st: n(e.BASE_ST), valor_icms: n(e.VALOR_ICMS), valor_st: n(e.VALOR_ST), valor_fcp_st: n(e.VALOR_FCP_ST) });
		}
	}
	return mapa;
}

/** Médias de um produto. compras = [{ quantidade, valores }]; cobre = a quantidade comprada alcança o estoque. */
function mediaDasCompras(compras, cobre) {
	const conhecidas = compras.filter((c) => c.valores && c.valores.origem !== 'PENDENTE');
	const quantidade = conhecidas.reduce((t, c) => t + n(c.quantidade), 0);
	const media = (campo) => (quantidade > 0 ? r6(conhecidas.reduce((t, c) => t + n(c.valores[campo]), 0) / quantidade) : 0);
	return { icms: media('valor_icms'), base_st: media('base_st'), st: media('valor_st'), fcp: media('valor_fcp_st'), cobre, semValor: compras.filter((c) => !conhecidas.includes(c)).map((c) => n(c.numero)), semNenhum: !conhecidas.length };
}

/**
 * itens = [{ produto, quantidade }] na unidade base; data = 'AAAA-MM-DD' do estoque. Devolve um Map só com os produtos do
 * regime (a última compra veio com ST): produto → { icms, base_st, st, fcp (por unidade), cobre, semValor, semNenhum }.
 */
async function mediasDoEstoque(filial, data, itens) {
	const saida = new Map();
	if (!itens.length) return saida;
	const compras = await leitura.lerCompras(filial, itens.map((i) => i.produto), data);
	const desktop = await leitura.lerDesktop([...new Set(compras.map((c) => c.id_nota))]);
	const porProduto = new Map();
	for (const c of compras) {
		const { guia = null } = desktop.get(`${c.id_nota}|${c.item}|${c.produto}`) || {};
		if (!porProduto.has(c.produto)) porProduto.set(c.produto, []);
		porProduto.get(c.produto).push({ ...c, guia, com_st: n(c.valor_subst) > 0 || regras.stRetidoAntes(c.cst) || !!(guia && n(guia.valor) > 0) });
	}
	const usadasDe = new Map();
	for (const { produto, quantidade } of itens) {
		const lista = porProduto.get(produto) || [];
		const ultima = lista.reduce((u, c) => (!u || c.data > u.data || (c.data === u.data && c.id_mvto > u.id_mvto) ? c : u), null);
		if (ultima && ultima.com_st) usadasDe.set(produto, comprasDoArquivo(lista.filter((c) => c.com_st), n(quantidade), data.slice(0, 7)));
	}
	const usadas = [...usadasDe.values()].flatMap((u) => u.usadas);
	const gravadas = await lerGravadas(usadas.map((c) => c.id_mvto));
	const xml = await leitura.lerXml(usadas.filter((c) => !gravadas.has(c.id_mvto)));
	for (const [produto, { usadas: lista, cobre }] of usadasDe) {
		saida.set(produto, mediaDasCompras(lista.map((c) => ({ ...c, valores: gravadas.get(c.id_mvto) || regras.valoresDaEntrada(c, { xml: xml.get(c.id_mvto), guia: c.guia }) })), cobre));
	}
	return saida;
}

module.exports = { mediasDoEstoque, mediaDasCompras };
