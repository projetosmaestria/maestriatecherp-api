/*
 * Motor de comissões sobre o faturamento — seleção da regra (SAX desktop: _Shared/uComisVende.pas, TComissao.RegraComissaoNew,
 * ValorBaseCalculo e FuncaoRentabProdutoNew). Funções puras: as regras (regras_comis + itens_regra_comis + faixas) são lidas
 * uma vez por execução (dados.js) e a escolha reproduz em memória a consulta SQL do desktop, com o desempate pelo código da
 * regra (defeito D11 do levantamento: o desktop pegava a primeira de um LIMIT sem desempate).
 * Levantamento: docs/comissoes/levantamento_motor.md, seção 2.4.
 */

const n = (v) => Number(v) || 0;
const t = (v) => String(v ?? '').trim().toUpperCase();
const r2 = (v) => Math.round(n(v) * 100) / 100;

// Ordem dos ENUMs de regras_comis (o ORDER BY do MySQL em ENUM segue a posição na definição, não o texto)
const SINAIS = ['=', '>=', '<=', '>', '<'];
const posicao = (lista, v) => { const i = lista.indexOf(String(v ?? '').trim()); return i < 0 ? 99 : i; };

/** Compara pelo sinal da regra; "=" compara com 2 casas, como o Format(:x, 2) = Format(VAL, 2) do desktop. */
function confere(sinal, valor, referencia) {
	const v = n(valor);
	const ref = n(referencia);
	switch (String(sinal ?? '').trim()) {
		case '=': return r2(v) === r2(ref);
		case '>=': return v >= ref;
		case '<=': return v <= ref;
		case '>': return v > ref;
		case '<': return v < ref;
		default: return false;
	}
}

/**
 * Prepara as regras lidas do banco: guarda os itens de cada regra num conjunto `TIPO|COD_ITEM|AUX` e as faixas em ordem
 * crescente de "valor até".
 *   regras: linhas de regras_comis (colunas originais)   itens: { REGRA, TIPO, COD_ITEM, AUX }   faixas: { REGRA_COMISSAO_ID, PERCENTUAL_COMISSAO, VALOR_ATE }
 */
function preparar(regras = [], itens = [], faixas = []) {
	const porRegra = new Map();
	for (const i of itens) {
		const chave = n(i.REGRA);
		if (!porRegra.has(chave)) porRegra.set(chave, new Set());
		porRegra.get(chave).add(`${t(i.TIPO)}|${n(i.COD_ITEM)}|${n(i.AUX)}`);
		// Itens sem AUX: guardados também sem o AUX, para as dimensões que não comparam o AUX
		porRegra.get(chave).add(`${t(i.TIPO)}|${n(i.COD_ITEM)}|*`);
	}
	const faixasPorRegra = new Map();
	for (const f of faixas) {
		const chave = n(f.REGRA_COMISSAO_ID);
		if (!faixasPorRegra.has(chave)) faixasPorRegra.set(chave, []);
		faixasPorRegra.get(chave).push({ ate: n(f.VALOR_ATE), percentual: n(f.PERCENTUAL_COMISSAO) });
	}
	for (const lista of faixasPorRegra.values()) lista.sort((a, b) => a.ate - b.ate);
	return { regras: regras.map((r) => ({ ...r, CODIGO: n(r.CODIGO) })), itens: porRegra, faixas: faixasPorRegra };
}

const temItem = (cat, regra, tipo, codigo, aux) => {
	const s = cat.itens.get(regra.CODIGO);
	return !!s && s.has(`${tipo}|${n(codigo)}|${aux === undefined ? '*' : n(aux)}`);
};

/**
 * A regra atende ao contexto do item? Mesmas condições do WHERE de RegraComissaoNew.
 * ctx: { prodServ: 'P'|'S', codigo, grupo, subgrupo, marca, classFiscal, tipoProd, fornecedores: Set,
 *        cliente, regiao, subregiao, dominio, pessoa, consumidorFinal, atividade, centro, filial, transacao, serie,
 *        formaPgto, tipoRecebimento, porParcela, vendedor, tabela, rentV, rentP, descV, descP, descVUnit, descPUnit,
 *        icmsV, icmsP, prazo, compart: 'C'|'G', indicacao: boolean }
 */
function atende(cat, r, ctx) {
	// Rentabilidade
	if (t(r.RENTAB) !== 'N') {
		if (t(r.RENTAB) !== 'S') return false;
		const alvo = t(r.RENTAB_TIPO) === 'V' ? ctx.rentV : t(r.RENTAB_TIPO) === 'P' ? ctx.rentP : null;
		if (alvo === null || !confere(r.RENTAB_SINAL, alvo, r.RENTAB_VAL)) return false;
	}
	// Desconto (DESCONTO = 'N' ou faixa do desconto total/unitário em % ou valor)
	if (t(r.DESCONTO) !== 'N') {
		const ini = n(r.DESC_VAL_INICIAL);
		const fim = n(r.DESC_VAL_FINAL);
		const total = t(r.TIPOVALORCALCULODESCONTO) === 'T';
		const dentro = (v) => v >= ini && v <= fim;
		const porTipo = t(r.DESC_TIPO) === 'P' ? (total ? ctx.descP : ctx.descPUnit) : t(r.DESC_TIPO) === 'V' ? (total ? ctx.descV : ctx.descVUnit) : null;
		// No SQL, o ramo "P" exige DESCONTO = 'S'; o ramo "V" não (o OR fica fora do parêntese) — mesmo resultado para S/N
		if (porTipo === null || !(t(r.DESC_TIPO) === 'V' || t(r.DESCONTO) === 'S') || !dentro(n(porTipo))) return false;
	}
	// ICMS da nota
	if (t(r.ICMS) !== 'N') {
		if (t(r.ICMS) !== 'S') return false;
		const alvo = t(r.ICMS_TIPO) === 'V' ? ctx.icmsV : t(r.ICMS_TIPO) === 'P' ? ctx.icmsP : null;
		if (alvo === null || !confere(r.ICMS_SINAL, alvo, r.ICMS_VAL)) return false;
	}
	// Prazo médio
	if (t(r.PRAZO) !== 'N') {
		if (t(r.PRAZO) !== 'S' || !confere(r.PRAZO_SINAL, ctx.prazo, r.PRAZO_VAL)) return false;
	}
	// Clientes, regiões e subregiões
	const reg = t(r.APLIC_REG);
	if (reg === 'C') {
		const ok = ['*', ctx.dominio].includes(String(r.DOMINIO ?? '').trim()) && ['*', ctx.pessoa].includes(String(r.PESSOA ?? '').trim())
			&& ['*', ctx.consumidorFinal].includes(String(r.CONSUM_FINAL ?? '').trim()) && ['*', ctx.atividade].includes(String(r.ATIV_EMPR ?? '').trim());
		if (!ok) return false;
	} else if (reg === 'E') {
		const sub = t(r.SUBAPLIC_REG);
		const alvo = sub === 'C' ? ctx.cliente : sub === 'R' ? ctx.regiao : sub === 'S' ? ctx.subregiao : null;
		if (alvo === null || !temItem(cat, r, 'R', alvo)) return false;
	} else if (reg !== 'G') return false;
	// Dimensões Geral/Específica com uma lista
	const dim = (coluna, tipo, valor, aux) => {
		const a = t(r[coluna]);
		if (a === 'G') return true;
		return a === 'E' && temItem(cat, r, tipo, valor, aux);
	};
	if (!dim('APLIC_CENTR', 'E', ctx.centro)) return false;
	if (!dim('APLIC_TRANS', 'T', ctx.transacao, ctx.filialTransacao ?? ctx.filial)) return false;
	if (!dim('APLICACAO_EMPRESAS', 'EMPRESA', ctx.filial)) return false;
	if (!dim('APLIC_SERIES', 'I', ctx.serie)) return false;
	if (!dim('APLIC_PGTO', 'F', ctx.formaPgto)) return false;
	// Tipo de recebimento só entra na consulta quando a comissão é por parcela
	if (ctx.porParcela && !dim('APLICAVEL_TIPO_RECEBIMENTO', 'TR', ctx.tipoRecebimento)) return false;
	if (!dim('APLIC_VEND', 'V', ctx.vendedor)) return false;
	if (!dim('APLIC_TAB', 'B', ctx.tabela)) return false;
	// Produto ou serviço
	if (ctx.prodServ === 'P') {
		const ap = t(r.APLIC_PROD);
		if (ap === 'C') {
			const em = (col, v) => n(r[col]) === 0 || n(r[col]) === n(v);
			const tipoProd = String(r.TIPO_PROD ?? '');
			const ok = em('GRUPO', ctx.grupo) && em('SUBGRUPO', ctx.subgrupo) && em('MARCA', ctx.marca) && em('CLASS_FISCAL', ctx.classFiscal)
				&& (n(r.FORNECEDOR) === 0 || (ctx.fornecedores && ctx.fornecedores.has(n(r.FORNECEDOR))))
				&& tipoProd.charAt(n(ctx.tipoProd)) === 'S';
			if (!ok) return false;
		} else if (ap === 'E') {
			const sub = t(r.SUBAPLIC_PROD);
			const ok = (sub === 'P' && temItem(cat, r, 'P', ctx.codigo)) || (sub === 'C' && temItem(cat, r, 'P', ctx.classFiscal))
				|| (sub === 'M' && temItem(cat, r, 'P', ctx.marca)) || (sub === 'S' && temItem(cat, r, 'P', ctx.subgrupo, ctx.grupo))
				|| (sub === 'G' && temItem(cat, r, 'P', ctx.grupo));
			if (!ok) return false;
		} else if (ap !== 'G') return false;
	} else {
		const as = t(r.APLIC_SERV);
		if (as === 'E') {
			const sub = t(r.SUBAPLIC_SERV);
			const ok = (sub === 'S' && temItem(cat, r, 'S', ctx.codigo)) || (sub === 'G' && temItem(cat, r, 'S', ctx.grupo));
			if (!ok) return false;
		} else if (as !== 'G') return false;
	}
	// Venda compartilhada e indicação
	if (String(r.VENDA_COMPART ?? '').trim() !== ctx.compart) return false;
	if (t(r.INDICACAO) !== (ctx.indicacao ? 'S' : 'N')) return false;
	return true;
}

/** Chave de ordenação: a do ORDER BY de RegraComissaoNew (especificidade, depois condições), com o código no fim. */
function ordem(r) {
	const p = (v, mapa, outro) => (mapa[t(v)] ?? outro);
	const eg = (v) => (t(v) === 'E' ? 1 : 2);
	const desc = (v, lista) => -posicao(lista, t(v)); // ENUM em ordem decrescente
	return [
		p(r.APLIC_PROD, { E: 1, C: 2, G: 3 }, 4), p(r.APLIC_SERV, { E: 1, G: 2 }, 3),
		p(r.SUBAPLIC_PROD, { P: 1, C: 2, G: 3, S: 4 }, 5), p(r.SUBAPLIC_SERV, { S: 1 }, 2),
		eg(r.APLIC_TAB), eg(r.APLIC_VEND), eg(r.APLIC_PGTO), eg(r.APLIC_SERIES), eg(r.APLIC_TRANS), eg(r.APLICACAO_EMPRESAS), eg(r.APLIC_CENTR),
		p(r.APLIC_REG, { E: 1, C: 2 }, 3), p(r.SUBAPLIC_REG, { C: 1, S: 2 }, 3),
		desc(r.RENTAB, ['N', 'S']), desc(r.RENTAB_TIPO, ['P', 'V']), posicao(SINAIS, r.RENTAB_SINAL), n(r.RENTAB_VAL),
		desc(r.DESCONTO, ['N', 'S']), desc(r.DESC_TIPO, ['P', 'V']), n(r.DESC_VAL_INICIAL), n(r.DESC_VAL_FINAL),
		desc(r.ICMS, ['N', 'S']), desc(r.ICMS_TIPO, ['P', 'V']), posicao(SINAIS, r.ICMS_SINAL), n(r.ICMS_VAL),
		desc(r.PRAZO, ['N', 'S']), posicao(SINAIS, r.PRAZO_SINAL), n(r.PRAZO_VAL),
		r.CODIGO,
	];
}

function comparar(a, b) {
	const x = ordem(a);
	const y = ordem(b);
	for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
	return 0;
}

/** A regra que vale para o contexto (a primeira na ordem do desktop) ou null. */
function escolher(cat, ctx) {
	const candidatas = cat.regras.filter((r) => atende(cat, r, ctx));
	if (!candidatas.length) return null;
	candidatas.sort(comparar);
	return candidatas[0];
}

/**
 * Percentual da regra para o item (RegraComissaoNew, depois da consulta):
 *   TIPO_PERC 'V' (variável pela LBV): % × margem do item / margem de referência (LBV_BASE da regra ou a do preço de tabela);
 *   LIMIT_COMIS: não passa do % da regra; faixa de valores (parâmetro e regra): % da primeira faixa com "valor até" ≥ total do período.
 *   ctx: { custoMedio, unitLiquido, precoVenda, totalPeriodo, faixaAtiva }
 */
function percentual(cat, regra, ctx) {
	if (!regra) return 0;
	const base = n(regra.COMISSAO);
	let pct = base;
	if (t(regra.TIPO_PERC) === 'V') {
		const custo = n(ctx.custoMedio);
		const preco = n(ctx.precoVenda);
		const unit = n(ctx.unitLiquido);
		const lbv1 = t(regra.USAR_LBV) === 'S' ? n(regra.LBV_BASE) : (preco !== 0 ? ((preco - custo) / preco) * 100 : 0);
		if (unit !== 0) {
			const lbv2 = ((unit - custo) / unit) * 100;
			if (lbv2 > 0 && lbv1 !== 0) pct = (lbv2 * base) / lbv1;
			else if (lbv2 === 0) pct = base;
			else pct = 0;
		}
	}
	if (t(regra.LIMIT_COMIS) === 'S' && pct > base) pct = base;
	if (ctx.faixaAtiva && t(regra.COMISSAO_POR_FAIXA_DE_VALOR) === 'S') {
		const faixa = (cat.faixas.get(regra.CODIGO) || []).find((f) => n(ctx.totalPeriodo) <= f.ate);
		if (faixa) pct = faixa.percentual;
	}
	return pct;
}

/** Base do item pelo parâmetro BASE_COMIS (ValorBaseCalculo), já com a incidência da regra (%). */
function valorBase(tipoBase, { valor, custoMedio, quantidade, ultimoCusto, juros, incidencia = 100 }) {
	const semJuros = (n(valor) * 100) / (100 + n(juros));
	const cm = n(custoMedio) * n(quantidade);
	const uc = n(ultimoCusto) * n(quantidade);
	const base = {
		C: cm, U: uc, V: n(valor), VJ: semJuros, RC: n(valor) - cm, RCJ: semJuros - cm, RU: n(valor) - uc, RUJ: semJuros - uc,
	}[t(tipoBase)] ?? 0;
	return (base * n(incidencia)) / 100;
}

/** Margem do item em valor e em % (FuncaoRentabProdutoNew). */
function rentabilidade({ custoMedio, quantidade, unitario, desconto, juros }) {
	const total = n(unitario) * n(quantidade) - n(desconto);
	const valor = (total * 100) / (100 + n(juros)) - n(custoMedio) * n(quantidade);
	return { valor, percentual: total > 0 ? (valor / total) * 100 : 0 };
}

module.exports = { preparar, atende, escolher, comparar, percentual, valorBase, rentabilidade, confere };
