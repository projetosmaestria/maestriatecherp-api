/*
 * Ressarcimento de ICMS ST: regras do cálculo, sem banco (docs/sped_fiscal/ressarcimento_st.md).
 *
 * Quantidades na unidade base do produto (mvto_produtos.QUANTIDADE já vem nela). O crédito por unidade é o ICMS próprio
 * da operação anterior mais o ST retido (C176, campos 15 e 17). Métodos:
 *   ULTIMAS_ENTRADAS (RS)      a entrada mais recente com saldo e as anteriores até completar a quantidade vendida;
 *   MEDIA_PONDERADA (SC)       média das entradas do mês; se não cobrem as saídas do mês, somam-se as de meses anteriores.
 * O PR também usa a média, com as contas do ADRC-ST: regras_pr.js.
 */

const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round((n(v) + Number.EPSILON) * 100) / 100;
const r7 = (v) => Math.round(n(v) * 1e7) / 1e7;
const FOLGA = 0.0000005; // quantidades têm 7 casas
const digitos = (v) => String(v ?? '').replace(/\D/g, '');

/** Regra de cada UF atendida. motivos: hipóteses em que a norma lida dá direito (as demais ficam para confirmar). */
const UFS = {
	RS: { metodo: 'ULTIMAS_ENTRADAS', motivos: ['SAIDA_OUTRA_UF', 'EXPORTACAO', 'SAIDA_INTERNA_NOVA_ST'], somaFcp: true },
	PR: { metodo: 'MEDIA_PONDERADA', motivos: ['SAIDA_OUTRA_UF'], somaFcp: false, adrc: true },
	SC: { metodo: 'MEDIA_PONDERADA', motivos: ['SAIDA_OUTRA_UF'], somaFcp: false },
};

/*
 * CFOP que transfere a mercadoria: venda, transferência e bonificação. Ficam de fora devolução (o crédito volta pelo
 * fornecedor), remessa que retorna, industrialização por encomenda, ativo, uso e consumo e combustíveis (SCANC).
 */
const OUTRA_UF = /^6(10[1-9]|11[0-9]|12[0-3]|15[1-6]|40[1-9]|910)$/;
const EXPORTACAO = /^7(10[1256]|127|501)$/;
const NOVA_ST = /^5(40[1-3]|408|409)$/;

/** Compras cujo valor o usuário pode informar ou corrigir. */
const INFORMAVEIS = ['PENDENTE', 'INFORMADA', 'VALOR_COMPRA'];

/** Motivo do ressarcimento de um item de saída, ou null. */
function motivoDaSaida(cfop, valorSt, uf) {
	const c = digitos(cfop);
	let motivo = null;
	if (OUTRA_UF.test(c)) motivo = 'SAIDA_OUTRA_UF';
	else if (EXPORTACAO.test(c)) motivo = 'EXPORTACAO';
	else if (NOVA_ST.test(c) && n(valorSt) > 0) motivo = 'SAIDA_INTERNA_NOVA_ST';
	return motivo && UFS[uf] && UFS[uf].motivos.includes(motivo) ? motivo : null;
}

/** CST x60 ou CSOSN 500: ST retido antes, pelo fornecedor do fornecedor. O 1º caractere pode ser a origem (0500, 2500). */
function stRetidoAntes(cst) {
	const c = digitos(cst);
	return c.length === 4 ? c.slice(1) === '500' : c === '500' || (c.length <= 3 && c.slice(-2) === '60');
}

const vazia = (origem, responsavel) => ({ origem, responsavel, base_icms: 0, base_st: 0, aliquota_st: 0, valor_icms: 0, valor_st: 0, valor_fcp_st: 0 });

/** ST destacado na nota. mvto_produtos.ALIQ_SUBST não serve (a base tem 0, 6 e 14 onde a alíquota é 18): vem dos valores. */
function valoresDaNota(item, xml) {
	const st = n(item.valor_subst);
	const icms = n(item.valor_icms);
	const base = n(item.base_subst);
	const v = { ...vazia('NOTA', 'REMETENTE_DIRETO'), base_icms: r2(n(item.base_icms) || n(item.total)), base_st: r2(base), valor_st: r2(st), valor_fcp_st: r2(item.valor_fcpst) };
	if (!(base > 0)) return vazia('PENDENTE', 'REMETENTE_DIRETO');
	if (icms > 0) return { ...v, aliquota_st: r2(((icms + st) * 100) / base), valor_icms: r2(icms) };
	// Fornecedor do Simples Nacional não destaca o ICMS próprio: ele é o que falta para a alíquota interna (pICMSST do XML)
	const aliquota = n(xml && xml.aliquota_interna);
	const proprio = r2((base * aliquota) / 100 - st);
	return aliquota > 0 && proprio >= 0 ? { ...v, aliquota_st: r2(aliquota), valor_icms: proprio } : vazia('PENDENTE', 'REMETENTE_DIRETO');
}

/** ST retido antes: base retida e alíquota; o ICMS próprio é o da operação do fornecedor, limitado à base da retenção. */
function valoresRetidos({ base_st: base, aliquota_st: aliquota, valor_fcp_st: fcp }, totalItem, origem) {
	if (!(n(base) > 0) || !(n(aliquota) > 0)) return vazia('PENDENTE', 'REMETENTE_INDIRETO');
	const baseIcms = r2(totalItem);
	const total = r2((n(base) * n(aliquota)) / 100);
	const proprio = r2((Math.min(n(base), baseIcms) * n(aliquota)) / 100);
	return { origem, responsavel: 'REMETENTE_INDIRETO', base_icms: baseIcms, base_st: r2(base), aliquota_st: r2(aliquota), valor_icms: proprio, valor_st: r2(total - proprio), valor_fcp_st: r2(fcp) };
}

/** ST recolhido pela própria empresa na entrada (guia): a base sai da alíquota informada na guia. */
function valoresDaGuia(item, guia) {
	const st = n(guia.valor);
	const aliquota = n(guia.aliquota);
	const icms = n(item.valor_icms);
	if (!(st > 0) || !(aliquota > 0)) return vazia('PENDENTE', 'PROPRIO_DECLARANTE');
	return { origem: 'GUIA', responsavel: 'PROPRIO_DECLARANTE', base_icms: r2(n(item.base_icms) || n(item.total)), base_st: r2(((icms + st) * 100) / aliquota), aliquota_st: r2(aliquota), valor_icms: r2(icms), valor_st: r2(st), valor_fcp_st: 0 };
}

/**
 * Valores de uma entrada, ou null se o item não teve ST. item = linha de mvto_produtos + mvto_tributos; xml = grupo do
 * ICMS do item no XML ({ base_retida, aliquota_retida, fcp_retido, aliquota_interna }); guia = { valor, aliquota }.
 */
function valoresDaEntrada(item, { xml = null, guia = null } = {}) {
	if (n(item.valor_subst) > 0) return valoresDaNota(item, xml);
	if (guia && n(guia.valor) > 0) return valoresDaGuia(item, guia);
	if (!stRetidoAntes(item.cst)) return null;
	return valoresRetidos({ base_st: xml && xml.base_retida, aliquota_st: xml && xml.aliquota_retida, valor_fcp_st: xml && xml.fcp_retido }, item.total, 'XML');
}

/** Parte dos valores da entrada que cabe a uma quantidade. */
function parteDe(e, quantidade, somaFcp) {
	const parte = (v) => r2((n(v) * quantidade) / n(e.quantidade));
	const fcp = parte(e.valor_fcp_st);
	return { id_entrada: e.id, quantidade: r7(quantidade), valor_icms: parte(e.valor_icms), valor_st: r2(parte(e.valor_st) + (somaFcp ? fcp : 0)), valor_fcp_st: somaFcp ? 0 : fcp };
}

const somar = (consumo, campo) => r2(consumo.reduce((s, c) => s + c[campo], 0));
const resultado = (saida, consumo) => ({ ...saida, situacao: 'CALCULADO', valor_icms: somar(consumo, 'valor_icms'), valor_st: somar(consumo, 'valor_st'), valor_fcp_st: somar(consumo, 'valor_fcp_st'), consumo });
const pendencia = (saida, situacao, entradas = []) => ({ ...saida, situacao, valor_icms: 0, valor_st: 0, valor_fcp_st: 0, consumo: [], entradas_pendentes: entradas });

/**
 * RS. saidas = [{ id_mvto, produto, data, quantidade }]; entradas = [{ id, produto, data, quantidade, saldo, origem,
 * valores }]. Item sem saldo que baste ou que alcance entrada sem valor fica pendente e não consome nada: pular a
 * entrada pendente e usar outra mais antiga daria o valor errado.
 */
function porUltimasEntradas(saidas, entradas, { somaFcp = false } = {}) {
	const porProduto = new Map();
	for (const e of entradas) {
		if (!porProduto.has(e.produto)) porProduto.set(e.produto, []);
		porProduto.get(e.produto).push(e);
	}
	for (const lista of porProduto.values()) lista.sort((a, b) => (a.data < b.data ? 1 : a.data > b.data ? -1 : b.id - a.id));
	const saldo = new Map(entradas.map((e) => [e.id, n(e.saldo)]));
	return [...saidas].sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : a.id_mvto - b.id_mvto)).map((s) => {
		let falta = n(s.quantidade);
		const usar = [];
		for (const e of porProduto.get(s.produto) || []) {
			if (falta <= FOLGA) break;
			if (e.data > s.data || saldo.get(e.id) <= FOLGA) continue;
			const quantidade = Math.min(falta, saldo.get(e.id));
			usar.push({ e, quantidade });
			falta = r7(falta - quantidade);
		}
		const semValor = usar.filter((u) => u.e.origem === 'PENDENTE').map((u) => u.e.id);
		if (semValor.length) return pendencia(s, 'ENTRADA_SEM_VALOR', semValor);
		if (falta > FOLGA) return pendencia(s, 'SALDO_INSUFICIENTE');
		usar.forEach((u) => saldo.set(u.e.id, r7(saldo.get(u.e.id) - u.quantidade)));
		return resultado(s, usar.map((u) => parteDe(u.e, u.quantidade, somaFcp)));
	});
}

/**
 * SC. mes = 'AAAA-MM'; totalSaidas = Map produto → quantidade de todas as saídas do mês. Entram todas as entradas
 * do mês e, enquanto não cobrirem as saídas, as de cada mês anterior com movimento.
 */
function porMediaPonderada(saidas, entradas, { mes, totalSaidas = new Map(), somaFcp = false } = {}) {
	const grupos = new Map();
	const doProduto = (produto) => {
		if (grupos.has(produto)) return grupos.get(produto);
		const lista = entradas.filter((e) => e.produto === produto && e.data.slice(0, 7) <= mes);
		const necessaria = Math.max(n(totalSaidas.get(produto)), saidas.filter((s) => s.produto === produto).reduce((t, s) => t + n(s.quantidade), 0));
		const usadas = [];
		let quantidade = 0;
		for (const m of [...new Set(lista.map((e) => e.data.slice(0, 7)))].sort().reverse()) {
			if (usadas.length && quantidade >= necessaria - FOLGA) break;
			for (const e of lista.filter((x) => x.data.slice(0, 7) === m)) { usadas.push(e); quantidade += n(e.quantidade); }
		}
		const g = { usadas, quantidade, basta: quantidade >= necessaria - FOLGA };
		grupos.set(produto, g);
		return g;
	};
	return saidas.map((s) => {
		const g = doProduto(s.produto);
		const semValor = g.usadas.filter((e) => e.origem === 'PENDENTE').map((e) => e.id);
		if (semValor.length) return pendencia(s, 'ENTRADA_SEM_VALOR', semValor);
		if (!g.basta) return pendencia(s, 'SALDO_INSUFICIENTE');
		// O valor do item sai da média sem arredondar; a diferença de centavos das partes fica na última
		const media = (campo) => (g.usadas.reduce((t, e) => t + n(e[campo]), 0) * n(s.quantidade)) / g.quantidade;
		const consumo = g.usadas.map((e) => parteDe(e, (n(e.quantidade) * n(s.quantidade)) / g.quantidade, somaFcp));
		const fcp = r2(media('valor_fcp_st'));
		const certo = { valor_icms: r2(media('valor_icms')), valor_st: r2(r2(media('valor_st')) + (somaFcp ? fcp : 0)), valor_fcp_st: somaFcp ? 0 : fcp };
		const ultima = consumo[consumo.length - 1];
		for (const campo of Object.keys(certo)) ultima[campo] = r2(ultima[campo] + certo[campo] - somar(consumo, campo));
		return resultado(s, consumo);
	});
}

function calcular(uf, saidas, entradas, contexto = {}) {
	const regra = UFS[uf];
	if (regra.adrc) throw new Error('O PR é calculado por regras_pr.js.');
	const opcoes = { ...contexto, somaFcp: regra.somaFcp };
	return regra.metodo === 'ULTIMAS_ENTRADAS' ? porUltimasEntradas(saidas, entradas, opcoes) : porMediaPonderada(saidas, entradas, opcoes);
}

module.exports = { UFS, INFORMAVEIS, motivoDaSaida, stRetidoAntes, valoresDaEntrada, valoresRetidos, porUltimasEntradas, porMediaPonderada, calcular, r2, r7, n };
