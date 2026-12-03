const calculo = require('./calculo');
const { delphi2 } = require('../comissao_calculo/arredondamento');

/*
 * Motor de comissões sobre o pedido — partes puras (sem banco). SAX desktop: Gerador de comissões s/Pedido,
 * VENDAS/GeradorComisOrca.pas. Levantamento e decisões: docs/comissoes/levantamento_pedido.md.
 *
 * O cálculo do item do pedido é o de comissao_calculo/pedido.js (calcularPedido, fiel a ComissaoAutoFat, com transação e
 * série zeradas — decisão 3a). Aqui ficam:
 *   linhasGerorca(resultado, parcelas)    linhas de comis_gerorca, uma por parcela com o número dela (P4)
 *   totaisPorVendedor(linhas)             totais de vend_orca (base só dos itens com comissão, como o desktop)
 *   vendedorZero(vendedores, doPedido)    correção do vendedor 0 (VerificaVend_Orca — decisão 9a)
 *   partesDaNota(pedidos, itensNota)      quanto de cada item do pedido foi faturado na nota (P2/P3)
 *   calcularNotaDoPedido(...)             comis_ger, comis_pgto e vend_nf da nota a partir das comissões dos pedidos
 */

const n = (v) => Number(v) || 0;
const t = (v) => String(v ?? '').trim().toUpperCase();
const r2 = (v) => Math.round(n(v) * 100) / 100;
/**
 * Linhas de comis_gerorca do resultado de calcularPedido. Por parcela (TIPO_PGTO_COMIS = P), cada linha leva o número da
 * parcela do pedido (SEQUENCIA_PARCELA) e o código dela (PARCELA_ID): o desktop não preenchia e a chave única
 * (COD_PED, VEND, ITEM, TIPO, SEQUENCIA_PARCELA) guardava uma parcela só por item (P4).
 */
function linhasGerorca(resultado, parcelas = []) {
	const numero = new Map((parcelas || []).map((p) => [n(p.CODIGO), n(p.PARCELA)]));
	return (resultado.gravadas || []).map((l) => ({
		vendedor: n(l.vendedor), item: n(l.item), chave: n(l.chave), tipo: l.tipo, base: delphi2(l.base_exata ?? l.base), comissao: delphi2(l.comissao_exata ?? l.comissao),
		// valores sem arredondar: os totais do vendedor (vend_orca e a comissão da nota) somam estes, como o desktop
		base_exata: n(l.base_exata ?? l.base), comissao_exata: n(l.comissao_exata ?? l.comissao),
		sequencia_parcela: l.parcela ? (numero.get(n(l.parcela)) || 0) : 0, parcela_id: l.parcela ? n(l.parcela) : 0,
	}));
}

/**
 * Totais de vend_orca por vendedor: a base soma só os itens com comissão; a comissão soma todos (GeradorComisOrca 990-1040).
 * Soma os valores sem arredondar e arredonda o total, como o desktop (que soma comis_orca).
 */
function totaisPorVendedor(linhas) {
	const m = new Map();
	for (const l of linhas) {
		const a = m.get(l.vendedor) || { vendedor: l.vendedor, base_prod: 0, base_serv: 0, comis_prod: 0, comis_serv: 0, linhas: 0 };
		const suf = l.tipo === 'S' ? 'serv' : 'prod';
		if (n(l.comissao) > 0) a[`base_${suf}`] += n(l.base_exata ?? l.base);
		a[`comis_${suf}`] += n(l.comissao_exata ?? l.comissao);
		a.linhas += 1;
		m.set(l.vendedor, a);
	}
	return [...m.values()].map((a) => ({ ...a, base_prod: r2(a.base_prod), base_serv: r2(a.base_serv), comis_prod: r2(a.comis_prod), comis_serv: r2(a.comis_serv) }));
}

/**
 * Vendedor 0 no pedido (VerificaVend_Orca): com um só vendedor no pedido e ele gravado como 0 (ou nulo), passa a ser o
 * vendedor do cabeçalho do pedido. Devolve { codigo (vend_orca.CODIGO), de, para } ou null.
 */
function vendedorZero(vendedores, vendedorDoPedido) {
	const distintos = [...new Set((vendedores || []).map((v) => n(v.VENDEDOR)))];
	if ((vendedores || []).length !== 1 || distintos.length !== 1) return null;
	const v = vendedores[0];
	if (n(v.VENDEDOR) > 0 || !(n(vendedorDoPedido) > 0)) return null;
	return { codigo: n(v.CODIGO), de: n(v.VENDEDOR), para: n(vendedorDoPedido) };
}

/**
 * Quanto de cada item dos pedidos foi faturado na nota (P2 e P3). A nota não guarda o item do pedido de onde veio, então
 * a ligação é pelo produto (ou serviço) dentro dos pedidos da nota: para cada código, a parte faturada é a quantidade da
 * nota dividida pela quantidade pedida somada nos pedidos da nota (no máximo 1), e vale para cada item do pedido com
 * aquele código. Assim o mesmo produto em dois itens não duplica (P3) e o faturamento parcial paga só a parte faturada
 * em cada nota (P2). Quantidades na unidade base (quantidade × fator).
 *
 * `pedidos`: [{ pedido, itens: [{ tipo, item, chave, quantidade }] }]; `itensNota`: [{ tipo, chave, quantidade }]
 * Devolve Map `${pedido}|${tipo}|${item}` → parte (0 a 1).
 */
function partesDaNota(pedidos, itensNota) {
	const naNota = new Map();
	for (const i of itensNota || []) naNota.set(`${i.tipo}|${n(i.chave)}`, (naNota.get(`${i.tipo}|${n(i.chave)}`) || 0) + n(i.quantidade));
	const pedida = new Map();
	for (const p of pedidos || []) for (const i of p.itens || []) pedida.set(`${i.tipo}|${n(i.chave)}`, (pedida.get(`${i.tipo}|${n(i.chave)}`) || 0) + n(i.quantidade));
	const partes = new Map();
	for (const p of pedidos || []) {
		for (const i of p.itens || []) {
			const chave = `${i.tipo}|${n(i.chave)}`;
			const total = pedida.get(chave) || 0;
			const faturada = naNota.get(chave) || 0;
			partes.set(`${n(p.pedido)}|${i.tipo}|${n(i.item)}`, total > 0 ? Math.min(1, faturada / total) : 0);
		}
	}
	return partes;
}

/** Soma as linhas de comis_gerorca por pedido + vendedor + tipo + item (as parcelas do pedido viram o total do item). */
function itensDoPedido(linhas) {
	const m = new Map();
	for (const l of linhas) {
		const k = `${n(l.pedido)}|${n(l.vendedor)}|${l.tipo}|${n(l.item)}`;
		const a = m.get(k) || { pedido: n(l.pedido), vendedor: n(l.vendedor), tipo: l.tipo, item: n(l.item), chave: n(l.chave), base: 0, comissao: 0, base_exata: 0, comissao_exata: 0 };
		a.base += n(l.base);
		a.comissao += n(l.comissao);
		a.base_exata += n(l.base_exata ?? l.base);
		a.comissao_exata += n(l.comissao_exata ?? l.comissao);
		m.set(k, a);
	}
	return [...m.values()];
}

/**
 * Comissão da nota a partir das comissões dos pedidos (passagem do pedido para a nota, GeradorComisOrca 1070-1910).
 *
 * `nota`: a nota carregada pelo motor do faturamento (dados.carregarNota: cabecalho, transacao, vendedores de vend_nf,
 *         parcelas válidas, em_aberto, cheque_pendente)
 * `gerorca`: linhas de comis_gerorca de todos os pedidos da nota: [{ pedido, vendedor, tipo, item, chave, base, comissao }]
 * `partes`: partesDaNota
 * Opções: { parametros, vendedor (filtro) }
 *
 * Só recebem comissão os vendedores do pedido que também estão na nota (como o desktop). Por faturamento, uma comissão
 * a pagar; por parcela, uma por parcela da nota, na proporção do valor de cada uma (a última leva o resto); sem parcela,
 * uma da nota, liberada. Devolve o mesmo formato de calculo.calcularNota (sem créditos ao cliente: o gerador sobre pedido
 * não grava o item que daria crédito).
 */
function calcularNotaDoPedido(nota, gerorca, partes, { parametros: par, vendedor = 0 }) {
	const cab = nota.cabecalho;
	const tr = nota.transacao || {};
	const filtro = n(vendedor);
	const sinal = t(tr.tipo) === 'D' ? -1 : 1;
	const porParcela = t(par.TIPO_PGTO_COMIS) === 'P';
	const daNota = new Map();
	for (const v of nota.vendedores || []) if (!daNota.has(n(v.vendedor))) daNota.set(n(v.vendedor), v);

	const itens = [];
	for (const l of itensDoPedido(gerorca)) {
		if (filtro && l.vendedor !== filtro) continue;
		if (!daNota.has(l.vendedor)) continue;
		const parte = partes.get(`${l.pedido}|${l.tipo}|${l.item}`) || 0;
		if (!parte) continue;
		const comissao = r2(l.comissao * parte);
		if (!comissao) continue;
		itens.push({ cod_ped: l.pedido, vendedor: l.vendedor, item: l.item, chave: l.chave, tipo: l.tipo, base: r2(l.base * parte), comissao, conta_receber: 0, parte,
			base_exata: l.base_exata * parte, comissao_exata: l.comissao_exata * parte });
	}

	const pagamentos = [];
	const vendNf = [];
	const vendedores = [...daNota.values()].filter((v) => !filtro || n(v.vendedor) === filtro);
	for (const vend of vendedores) {
		const codigo = n(vend.vendedor);
		const minhas = itens.filter((l) => l.vendedor === codigo);
		// Totais pelos valores sem arredondar (as comissões dos outros pedidos da nota vêm gravadas, já arredondadas)
		const soma = (tipo, campo) => minhas.filter((l) => l.tipo === tipo && (campo === 'comissao' || l.comissao > 0)).reduce((s, l) => s + l[`${campo}_exata`], 0);
		const tot = { base_prod: r2(soma('P', 'base')), base_serv: r2(soma('S', 'base')), comis_prod: r2(soma('P', 'comissao')), comis_serv: r2(soma('S', 'comissao')) };
		vendNf.push({ codigo: n(vend.codigo), vendedor: codigo, ...tot, comissionado: String(vend.comissionado ?? '').trim() || 'S' });
		const baseTotal = r2(tot.base_prod + tot.base_serv);
		const comisTotal = r2(tot.comis_prod + tot.comis_serv);
		if (!comisTotal) continue;
		const linha = (codRec, vencimento, base, valor, lib) => ({
			vendedor: codigo, cod_rec: n(codRec), vencimento, base: r2(base), comissao: r2(valor), liberado: lib.liberado, data_lib: lib.data_lib,
		});
		if (!porParcela) {
			pagamentos.push(linha(0, cab.data_saida, sinal * baseTotal, sinal * comisTotal, calculo.liberacaoNota(par, nota)));
			continue;
		}
		const parcelas = nota.parcelas || [];
		if (!parcelas.length) {
			pagamentos.push(linha(0, cab.data_saida, sinal * baseTotal, sinal * comisTotal, { liberado: 'S', data_lib: cab.data_saida }));
			continue;
		}
		const rateio = calculo.rateio(parcelas);
		let acumBase = 0;
		let acumValor = 0;
		rateio.forEach((r, i) => {
			const ultima = i === rateio.length - 1;
			const base = ultima ? r2(baseTotal - acumBase) : r2(baseTotal * r.parte);
			const valor = ultima ? r2(comisTotal - acumValor) : r2(comisTotal * r.parte);
			acumBase += base;
			acumValor += valor;
			const p = parcelas.find((x) => n(x.codigo) === r.codigo);
			pagamentos.push(linha(r.codigo, (p && p.vencimento) || cab.data_saida, sinal * base, sinal * valor, calculo.liberacaoParcela(par, cab, p)));
		});
	}
	return { itens, pagamentos, vendNf, creditos: [], vendedores: vendedores.map((v) => n(v.vendedor)) };
}

module.exports = { linhasGerorca, totaisPorVendedor, vendedorZero, partesDaNota, itensDoPedido, calcularNotaDoPedido };
