const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const itensComissao = require('./comissao_itens');

/*
 * Itens que formaram cada comissão a pagar (comis_pgto), para a prévia e o relatório do Gerenciador de comissões e para o
 * Relatório de comissões (Relatórios gerenciais). Faturamento: comis_ger ligado ao item da nota por CHAVE_MVTO = COD_NF e
 * ITEM (CHAVE é o código do produto/serviço, como no desktop); comissão por parcela: os itens do título a receber quando a
 * geração os separou por título, senão os da nota inteira. Origem pedido (itens da nota com COD_PED > 0): os itens do
 * pedido (comis_gerorca) que a nota copiou, ligados ao item do pedido pela sequência (o desktop ligava pelo código do
 * produto e cruzava itens repetidos).
 *
 *   itensDasComissoes(linhas, { totalDesconto })  linhas: [{ codigo, nota, vendedor, titulo_receber }]
 *     → Map(código da comissão → [{ tipo, item, sequencia, pedido, descricao, unidade, quantidade, unitario, desconto,
 *        total, base, comissao, percentual }]); o total do item (com desconto) só com totalDesconto (072.07).
 */

const LIMITE_ITENS = 500;
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements) => db_principal.query(sql, { replacements, type: QueryTypes.SELECT });

const SQL_ITENS_NOTA = () => `SELECT CG.COD_NF AS nota, CG.VEND AS vendedor, IFNULL(CG.CONTA_RECEBER_ID, 0) AS titulo, CG.COD_PED AS pedido, CG.ITEM AS item, CG.TIPO AS tipo,
		CG.CHAVE AS chave, CG.BASE AS base, CG.COMISSAO AS comissao, CG.CODIGO AS codigo,
		COALESCE(TRIM(CPR.DESCRICAO), TRIM(CS.APLICACAO)) AS descricao, COALESCE(MP.QUANTIDADE, MS.QUANTIDADE) AS quantidade,
		COALESCE(MP.VALOR_UNITARIO, MS.VALOR_UNITARIO) AS unitario, COALESCE(MP.VALOR_DESCONTO, MS.VALOR_DESCONTO) AS desconto, TRIM(MP.UNIDADE) AS unidade
	FROM ${PRI()}.comis_ger CG
	LEFT JOIN ${PRI()}.mvto_produtos MP ON CG.TIPO = 'P' AND MP.CHAVE_MVTO = CG.COD_NF AND MP.ITEM = CG.ITEM AND MP.TIPO = 'F'
	LEFT JOIN ${PUB()}.cad_prod CPR ON CG.TIPO = 'P' AND CPR.CODIGO = CG.CHAVE
	LEFT JOIN ${PRI()}.mvto_servicos MS ON CG.TIPO = 'S' AND MS.CHAVE_MVTO = CG.COD_NF AND MS.ITEM = CG.ITEM
	LEFT JOIN ${PUB()}.cad_serv CS ON CG.TIPO = 'S' AND CS.CODIGO = CG.CHAVE
	WHERE CG.COD_NF IN (:notas) AND CG.VEND IN (:vendedores) AND CG.TIPO IN ('P', 'S') ORDER BY CG.COD_NF, CG.VEND, CG.TIPO, CG.ITEM, CG.CODIGO`;
const SQL_ITENS_PEDIDO = () => `SELECT G.COD_PED AS pedido, G.VEND AS vendedor, G.ITEM AS item, G.TIPO AS tipo, G.CHAVE AS chave, G.BASE AS base, G.COMISSAO AS comissao,
		G.CODIGO AS codigo, COALESCE(TRIM(CPR.DESCRICAO), TRIM(CS.APLICACAO)) AS descricao, COALESCE(PO.QUANTIDADE, SO.QUANTIDADE) AS quantidade,
		COALESCE(PO.UNITARIO, SO.UNITARIO) AS unitario, COALESCE(PO.DESCONTO, SO.DESCONTO) AS desconto, '' AS unidade
	FROM ${PRI()}.comis_gerorca G
	LEFT JOIN ${PRI()}.pro_orca PO ON G.TIPO = 'P' AND PO.ORCAMENTO = G.COD_PED AND PO.SEQUENCIA = G.ITEM
	LEFT JOIN ${PUB()}.cad_prod CPR ON G.TIPO = 'P' AND CPR.CODIGO = G.CHAVE
	LEFT JOIN ${PRI()}.ser_orca SO ON G.TIPO = 'S' AND SO.ORCAMENTO = G.COD_PED AND SO.SEQUENCIA = G.ITEM
	LEFT JOIN ${PUB()}.cad_serv CS ON G.TIPO = 'S' AND CS.CODIGO = G.CHAVE
	WHERE G.COD_PED IN (:pedidos) AND G.VEND IN (:vendedores) AND G.TIPO IN ('P', 'S') ORDER BY G.COD_PED, G.TIPO, G.ITEM, G.CODIGO`;

/** Consulta em blocos de 500 chaves; base sem a coluna (ex.: UNIDADE em pro_orca antigo) devolve vazio, como antes. */
async function emBlocos(sql, campo, chaves, extra) {
	const linhas = [];
	for (let i = 0; i < chaves.length; i += 500) {
		linhas.push(...await consultar(sql(), { [campo]: chaves.slice(i, i + 500), ...extra }).catch(() => []));
	}
	return linhas;
}

/**
 * Unidade, unitário e desconto do primeiro registro de cada item (agrupar() soma base e comissão das várias linhas). A
 * chave inclui a nota ou o pedido: o número do item se repete entre documentos.
 */
const chaveItem = (doc, tipo, item) => `${doc}-${tipo}-${Number(item)}`;
function complemento(registros, doc) {
	const mapa = new Map();
	for (const r of registros) {
		const chave = chaveItem(doc(r), r.tipo, r.item);
		if (!mapa.has(chave)) mapa.set(chave, { unidade: r.unidade || '', unitario: r.unitario === null ? null : Number(r.unitario), desconto: r.desconto === null ? null : Number(r.desconto) });
	}
	return mapa;
}

async function itensDasComissoes(linhas, { totalDesconto = false } = {}) {
	const porComissao = new Map();
	const { bruto } = await itensComissao.parametros(null).catch(() => ({ bruto: false }));
	const notas = [...new Set(linhas.map((l) => Number(l.nota)).filter((n) => n > 0))];
	const vendedores = [...new Set(linhas.map((l) => Number(l.vendedor)))];
	if (!notas.length || !vendedores.length) return porComissao;
	const registros = await emBlocos(SQL_ITENS_NOTA, 'notas', notas, { vendedores });
	const pedidos = [...new Set(registros.filter((r) => Number(r.pedido) > 0).map((r) => Number(r.pedido)))];
	const doPedido = pedidos.length ? await emBlocos(SQL_ITENS_PEDIDO, 'pedidos', pedidos, { vendedores }) : [];
	const extras = new Map([...complemento(registros, (r) => `n${Number(r.nota)}`), ...complemento(doPedido, (r) => `p${Number(r.pedido)}`)]);
	const grupos = new Map();
	for (const r of registros) {
		const chave = `${Number(r.nota)}-${Number(r.vendedor)}`;
		if (!grupos.has(chave)) grupos.set(chave, []);
		grupos.get(chave).push(r);
	}
	for (const l of linhas) {
		const doFaturamento = grupos.get(`${Number(l.nota)}-${Number(l.vendedor)}`) || [];
		let itens;
		if (doFaturamento.some((r) => Number(r.pedido) > 0)) {
			const chaves = new Set(doFaturamento.map((r) => `${Number(r.pedido)}-${r.tipo}-${Number(r.item)}`));
			itens = itensComissao.agrupar(doPedido.filter((g) => Number(g.vendedor) === Number(l.vendedor) && chaves.has(`${Number(g.pedido)}-${g.tipo}-${Number(g.item)}`)), { pedido: true, bruto });
		} else {
			const doTitulo = Number(l.titulo_receber) > 0 ? doFaturamento.filter((r) => Number(r.titulo) === Number(l.titulo_receber)) : [];
			itens = itensComissao.agrupar(doTitulo.length ? doTitulo : doFaturamento, { bruto });
		}
		porComissao.set(Number(l.codigo), itens.slice(0, LIMITE_ITENS).map((i) => {
			const x = extras.get(chaveItem(i.pedido ? `p${i.pedido}` : `n${Number(l.nota)}`, i.tipo, i.item)) || {};
			return {
				tipo: i.tipo_texto, item: i.codigo, sequencia: i.item, pedido: i.pedido || null, descricao: i.descricao,
				unidade: x.unidade || '', quantidade: i.quantidade, unitario: x.unitario ?? null, desconto: x.desconto ?? null,
				total: totalDesconto && i.total !== null ? r2(i.total) : null, base: r2(i.base), comissao: r2(i.comissao), percentual: i.percentual,
			};
		}));
	}
	return porComissao;
}

module.exports = { itensDasComissoes, LIMITE_ITENS };
