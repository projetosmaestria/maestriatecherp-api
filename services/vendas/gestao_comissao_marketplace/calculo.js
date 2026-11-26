/*
 * Cálculo da comissão marketplace de um pedido (funções puras), como o TComissaoMarketplaceUtils.calcularComissao do
 * desktop e a busca de regras de TListaRegraComissaoMarketPlace.CreateRegras (uRegraComisMarketplace.pas).
 *
 *   pedido = { codigo, filial, vendedor, data: 'AAAA-MM-DD', forma_pagamento, valor_frete, cancelado, api }
 *   itens  = [{ sequencia, produto, total_liquido, desconto, grupo, subgrupo, marca, class_fiscal, fornecedores: Set }]
 *   regras = regras ativas com as listas (consulta.regrasDoCalculo)
 *
 * Produto: para cada item, as regras de produto que se aplicam, na ordem de prioridade; a primeira sempre vale e as
 * seguintes só quando a primeira e elas permitem aplicação conjunta. Comissão = valor líquido do item × %; com
 * coparticipação no desconto, outra comissão (outro lançamento) = desconto do item × % de coparticipação.
 * Frete: as regras de frete do primeiro item que tiver alguma; frete por conta do canal = frete × % da regra, rateado =
 * frete × % de rateio, por conta da empresa = sem comissão.
 * Só vira lançamento a comissão com base de cálculo maior que zero.
 *
 * Diferença de propósito: a validade da regra é comparada com a data do pedido (o desktop comparava com a data e a
 * hora, e a regra não valia no último dia da validade). A região do pedido não é informada (como no desktop): regra
 * específica por região não se aplica.
 */

const naLista = (lista, v) => !!lista && lista.has(Number(v));

/** A regra se aplica ao pedido e ao item (o WHERE de CreateRegras). */
function aplica(regra, pedido, item) {
	if (!regra.ativo) return false;
	if (!(regra.inicio && regra.fim && regra.inicio <= pedido.data && regra.fim >= pedido.data)) return false;
	if (!regra.considerar_cancelamento && pedido.cancelado) return false;
	const dim = (tipo, lista, valor) => tipo === 'G' || (tipo === 'E' && naLista(lista, valor));
	if (!dim(regra.aplic_empresa, regra.listas.empresas, pedido.filial)) return false;
	if (!dim(regra.aplic_regiao, regra.listas.regioes, 0)) return false;
	if (!dim(regra.aplic_formapgto, regra.listas.formas, pedido.forma_pagamento)) return false;
	if (!dim(regra.aplic_vendedor, regra.listas.vendedores, pedido.vendedor)) return false;
	if (regra.aplic_produto === 'G') return true;
	if (regra.aplic_produto === 'C') {
		const c = regra.condicional;
		const igual = (cond, v) => !cond || cond === Number(v);
		return igual(c.grupo, item.grupo) && igual(c.subgrupo, item.subgrupo) && igual(c.marca, item.marca) && igual(c.class_fiscal, item.class_fiscal)
			&& (!c.fornecedor || (item.fornecedores && item.fornecedores.has(c.fornecedor)));
	}
	if (regra.aplic_produto === 'E') {
		const l = regra.listas;
		switch (regra.subaplic) {
			case 'P': return naLista(l.produtos, item.produto);
			case 'C': return naLista(l.classificacoes, item.class_fiscal);
			case 'M': return naLista(l.marcas, item.marca);
			case 'G': return naLista(l.grupos, item.grupo);
			case 'S': return !!l.subgrupos && l.subgrupos.has(`${Number(item.grupo)}/${Number(item.subgrupo)}`);
			default: return false;
		}
	}
	return false; // não aplicável
}

/** Ordem de prioridade do desktop (ORDER BY de CreateRegras); no empate, o código da regra. */
function chavePrioridade(r) {
	return [
		{ E: 1, C: 2, G: 3 }[r.aplic_produto] || 4,
		{ P: 1, C: 2, G: 3, S: 4 }[r.subaplic] || 5,
		r.aplic_vendedor === 'E' ? 1 : 2, r.aplic_formapgto === 'E' ? 1 : 2, r.aplic_empresa === 'E' ? 1 : 2, r.aplic_regiao === 'E' ? 1 : 2,
		r.id,
	];
}
function comparar(a, b) {
	const x = chavePrioridade(a);
	const y = chavePrioridade(b);
	for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i];
	return 0;
}

/** Regras do tipo (PRODUTO ou FRETE) que se aplicam ao item, na ordem de prioridade. */
const regrasDoItem = (regras, tipo, pedido, item) => regras.filter((r) => r.tipo_regra === tipo && aplica(r, pedido, item)).sort(comparar);

// Arredondamento decimal pela notação exponencial (593 × 11,5% = 68,195 → 68,20, como o banco; em ponto flutuante
// 68,195 é 68,19499... e o Math.round comum daria 68,19)
const arredondar = (v, casas) => Math.sign(v) * Number(`${Math.round(Number(`${Math.abs(v)}e${casas}`))}e-${casas}`);
const centavos = (v) => arredondar(v, 2);
const valor4 = (v) => arredondar(v, 4); // Currency do Delphi (4 casas)

/** Lançamento a partir dos itens: base e comissão somadas (4 casas, como o Currency do desktop) e arredondadas no fim. */
function lancamento(tipo, pedido, itens) {
	const base = itens.reduce((s, x) => s + x.base4, 0);
	const comissao = itens.reduce((s, x) => s + x.comissao4, 0);
	return {
		tipo, api: pedido.api, vendedor: pedido.vendedor, base: centavos(base), comissao: centavos(comissao),
		itens: itens.map(({ base4, comissao4, ...x }) => ({ ...x, base: centavos(base4), comissao: centavos(comissao4) })),
	};
}

/** Lançamentos de comissão do pedido: [{ tipo, api, vendedor, base, comissao, itens: [{ regra, produto, item, base, comissao }] }]. */
function calcularPedido(pedido, itens, regras) {
	const produto = [];
	const desconto = [];
	for (const item of itens) {
		const aplicaveis = regrasDoItem(regras, 'PRODUTO', pedido, item);
		for (let i = 0; i < aplicaveis.length; i++) {
			const r = aplicaveis[i];
			if (i > 0 && !r.permitir_aplicacao_conjunta) continue;
			const base4 = valor4(Number(item.total_liquido) || 0);
			produto.push({ regra: r.id, produto: item.produto, item: item.sequencia, base4, comissao4: valor4(base4 * (r.perc_comissao / 100)) });
			if (r.coparticipacao_desconto > 0 && Number(item.desconto) > 0) {
				const d4 = valor4(Number(item.desconto));
				desconto.push({ regra: r.id, produto: item.produto, item: item.sequencia, base4: d4, comissao4: valor4(d4 * (r.coparticipacao_desconto / 100)) });
			}
			if (i === 0 && !r.permitir_aplicacao_conjunta) break;
		}
	}
	const frete = [];
	for (const item of itens) {
		if (frete.length) break;
		for (const r of regrasDoItem(regras, 'FRETE', pedido, item)) {
			if (r.frete_por_conta === 'E') continue;
			const base4 = valor4(Number(pedido.valor_frete) || 0);
			const perc = r.frete_por_conta === 'R' ? r.perc_rateio_frete : r.perc_comissao;
			frete.push({ regra: r.id, produto: 0, item: 0, base4, comissao4: valor4(base4 * (perc / 100)) });
		}
	}
	return [lancamento('PRODUTO', pedido, produto), lancamento('PRODUTO', pedido, desconto), lancamento('FRETE', pedido, frete)]
		.filter((l) => l.base > 0);
}

/** API de integração do pedido, na ordem do desktop (Precode, Xkey Marketplace, AnyMarket); sem nenhuma, PRECODE. */
function apiDoPedido(p) {
	if (p.precode === 'S') return 'PRECODE';
	if (String(p.plug4market_id || '').trim()) return 'PLUG4MARKET';
	if (p.anymarket === 'S') return 'ANYMARKET';
	return 'PRECODE';
}

module.exports = { aplica, chavePrioridade, comparar, regrasDoItem, calcularPedido, apiDoPedido, centavos };
