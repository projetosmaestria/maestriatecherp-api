const { moeda } = require('./arredondamento');

/*
 * Escolha da regra de comissão e o % que ela dá: TComissao.RegraComissaoNew (desktop _Shared/uComisVende.pas 565-909).
 * No desktop a escolha é um SELECT em regras_comis com as condições abaixo e "ORDER BY <prioridades> LIMIT 10"; aqui as
 * mesmas condições e a mesma ordem são aplicadas em memória sobre as regras carregadas (com os itens e as faixas).
 *
 * `regras`: linhas de regras_comis (colunas do banco) com `itens` ([{ TIPO, COD_ITEM, AUX }] de itens_regra_comis) e
 * `faixas` ([{ VALOR_ATE, PERCENTUAL_COMISSAO }] de faixa_valores_regra_comissao).
 *
 * `ctx` (o que o desktop passa para RegraComissaoNew):
 *   cliente { existe, estado, fis_jur, consumidor_final, ativ_empr, regiao, subregiao, codigo }, empresa_estado,
 *   centro, empresa, transacao, serie, forma_pagamento, tipo_recebimento, vendedor, tabela,
 *   prod_serv ('P' | 'S'), codigo (do produto/serviço), cadastro { grupo, subgrupo, marca, class_fiscal, tipo, fornecedores[] },
 *   rent_v, rent_p, desc_v, desc_p, desc_v_unit, desc_p_unit, icms_v, icms_p, prazo,
 *   custo_medio, unit_liq, preco_venda, compart ('C' | 'G'), indicacao (bool),
 *   tipo_pgto_comis ('F' | 'P'), faixa_parametro ('S' | 'N'), base_periodo (número, só com a faixa).
 */

const S = (v) => String(v === null || v === undefined ? '' : v).trim().toUpperCase();
const N = (v) => Number(v) || 0;

// Posição do valor no ENUM da coluna (o MySQL ordena ENUM pela posição, e "ENUM - 1" também usa a posição)
const ENUM = {
	RENTAB: ['N', 'S'], RENTAB_TIPO: ['P', 'V'], DESCONTO: ['N', 'S'], DESC_TIPO: ['P', 'V'], ICMS: ['N', 'S'], ICMS_TIPO: ['P', 'V'],
	PRAZO: ['N', 'S'], SINAL: ['=', '>=', '<=', '>', '<'],
};
const posicao = (lista, v) => { const i = lista.indexOf(S(v)); return i < 0 ? 0 : i + 1; };

/** As prioridades do ORDER BY do desktop (uComisVende.pas 654-671 e 786-793), na ordem. */
function chavesDeOrdem(r) {
	const casos = (v, mapa, senao) => (mapa[S(v)] !== undefined ? mapa[S(v)] : senao);
	return [
		casos(r.APLIC_PROD, { E: 1, C: 2, G: 3 }, 4),
		casos(r.APLIC_SERV, { E: 1, G: 2 }, 3),
		casos(r.SUBAPLIC_PROD, { P: 1, C: 2, G: 3, S: 4 }, 5),
		casos(r.SUBAPLIC_SERV, { S: 1 }, 2),
		casos(r.APLIC_TAB, { E: 1 }, 2),
		casos(r.APLIC_VEND, { E: 1 }, 2),
		casos(r.APLIC_PGTO, { E: 1 }, 2),
		casos(r.APLIC_SERIES, { E: 1 }, 2),
		casos(r.APLIC_TRANS, { E: 1 }, 2),
		casos(r.APLICACAO_EMPRESAS, { E: 1 }, 2),
		casos(r.APLIC_CENTR, { E: 1 }, 2),
		casos(r.APLIC_REG, { E: 1, C: 2 }, 3),
		casos(r.SUBAPLIC_REG, { C: 1, S: 2 }, 3),
		-posicao(ENUM.RENTAB, r.RENTAB), -posicao(ENUM.RENTAB_TIPO, r.RENTAB_TIPO), posicao(ENUM.SINAL, r.RENTAB_SINAL) - 1, N(r.RENTAB_VAL),
		-posicao(ENUM.DESCONTO, r.DESCONTO), -posicao(ENUM.DESC_TIPO, r.DESC_TIPO), N(r.DESC_VAL_INICIAL), N(r.DESC_VAL_FINAL),
		-posicao(ENUM.ICMS, r.ICMS), -posicao(ENUM.ICMS_TIPO, r.ICMS_TIPO), posicao(ENUM.SINAL, r.ICMS_SINAL) - 1, N(r.ICMS_VAL),
		-posicao(ENUM.PRAZO, r.PRAZO), posicao(ENUM.SINAL, r.PRAZO_SINAL) - 1, N(r.PRAZO_VAL),
	];
}

function comparar(a, b) {
	const ka = a._ordem;
	const kb = b._ordem;
	for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] - kb[i];
	return 0;
}

/** Format(x, 2) do MySQL nos dois lados do "=" (empate para longe do zero). */
const fmt2 = (v) => { const n = Number(v) || 0; const r = Math.floor(Math.abs(n) * 100 + 0.5 + 1e-9) / 100; return n < 0 ? -r : r; };

function comparacao(sinal, valor, alvo) {
	switch (S(sinal)) {
		case '=': return fmt2(valor) === fmt2(alvo);
		case '>=': return valor >= alvo;
		case '<=': return valor <= alvo;
		case '>': return valor > alvo;
		case '<': return valor < alvo;
		default: return false;
	}
}

function temItem(regra, tipo, codigo, aux) {
	return (regra.itens || []).some((i) => S(i.TIPO) === tipo && N(i.COD_ITEM) === N(codigo) && (aux === undefined || N(i.AUX) === N(aux)));
}

/** A regra atende às condições do WHERE do desktop? Devolve o motivo quando não atende (para explicar na tela e nos testes). */
function atende(r, ctx) {
	// Rentabilidade
	if (S(r.RENTAB) === 'S') {
		const ok = (S(r.RENTAB_TIPO) === 'V' && comparacao(r.RENTAB_SINAL, N(ctx.rent_v), N(r.RENTAB_VAL)))
			|| (S(r.RENTAB_TIPO) === 'P' && comparacao(r.RENTAB_SINAL, N(ctx.rent_p), N(r.RENTAB_VAL)));
		if (!ok) return 'rentabilidade';
	}
	// Desconto (coluna DESCONTO; a "DESC" não é lida). Por total da venda (T) ou do item (U).
	if (S(r.DESCONTO) !== 'N') {
		const entre = (v) => v >= N(r.DESC_VAL_INICIAL) && v <= N(r.DESC_VAL_FINAL);
		const total = S(r.TIPOVALORCALCULODESCONTO) === 'T';
		const p = S(r.DESCONTO) === 'S' && S(r.DESC_TIPO) === 'P' && (total ? entre(N(ctx.desc_p)) : entre(N(ctx.desc_p_unit)));
		const v = S(r.DESC_TIPO) === 'V' && (total ? entre(N(ctx.desc_v)) : entre(N(ctx.desc_v_unit)));
		if (!p && !v) return 'desconto';
	}
	if (S(r.ICMS) === 'S') {
		const ok = (S(r.ICMS_TIPO) === 'V' && comparacao(r.ICMS_SINAL, N(ctx.icms_v), N(r.ICMS_VAL)))
			|| (S(r.ICMS_TIPO) === 'P' && comparacao(r.ICMS_SINAL, N(ctx.icms_p), N(r.ICMS_VAL)));
		if (!ok) return 'icms';
	}
	if (S(r.PRAZO) === 'S' && !comparacao(r.PRAZO_SINAL, N(ctx.prazo), N(r.PRAZO_VAL))) return 'prazo';

	// Região / cliente
	const cli = ctx.cliente || {};
	const aplicReg = S(r.APLIC_REG);
	if (aplicReg === 'C') {
		const dominio = dominioDaVenda(ctx.empresa_estado, cli.estado);
		const em = (col, v) => S(col) === '*' || S(col) === S(v);
		const pessoa = cli.existe ? S(cli.fis_jur).slice(0, 1) : '\u0000';
		const cfinal = cli.existe ? S(cli.consumidor_final).slice(0, 1) : '\u0000';
		const ativ = cli.existe ? S(cli.ativ_empr).slice(0, 1) : '\u0000';
		if (!(em(r.DOMINIO, dominio) && em(r.PESSOA, pessoa) && em(r.CONSUM_FINAL, cfinal) && em(r.ATIV_EMPR, ativ))) return 'cliente';
	} else if (aplicReg === 'E') {
		const sub = S(r.SUBAPLIC_REG);
		const cod = sub === 'C' ? N(cli.codigo) : sub === 'R' ? N(cli.regiao) : sub === 'S' ? N(cli.subregiao) : null;
		if (cod === null || !temItem(r, 'R', cod)) return 'cliente';
	} else if (aplicReg !== 'G') return 'cliente';

	const especifica = (col, tipo, codigo, aux) => S(col) === 'G' || (S(col) === 'E' && temItem(r, tipo, codigo, aux));
	if (!especifica(r.APLIC_CENTR, 'E', ctx.centro)) return 'centro_custo';
	if (!especifica(r.APLIC_TRANS, 'T', ctx.transacao, ctx.empresa)) return 'transacao';
	if (!especifica(r.APLICACAO_EMPRESAS, 'EMPRESA', ctx.empresa)) return 'empresa';
	if (!especifica(r.APLIC_SERIES, 'I', ctx.serie)) return 'serie';
	if (!especifica(r.APLIC_PGTO, 'F', ctx.forma_pagamento)) return 'forma_pagamento';
	// Tipo de recebimento: só entra no WHERE com a comissão por parcela
	if (S(ctx.tipo_pgto_comis) === 'P' && !especifica(r.APLICAVEL_TIPO_RECEBIMENTO || 'G', 'TR', ctx.tipo_recebimento)) return 'tipo_recebimento';
	if (!especifica(r.APLIC_VEND, 'V', ctx.vendedor)) return 'vendedor';
	if (!especifica(r.APLIC_TAB, 'B', ctx.tabela)) return 'tabela';

	const cad = ctx.cadastro || {};
	if (S(ctx.prod_serv) === 'P') {
		const ap = S(r.APLIC_PROD);
		if (ap === 'C') {
			const em0 = (col, v) => N(col) === 0 || N(col) === N(v);
			const forn = N(r.FORNECEDOR) === 0 || (cad.fornecedores || []).map(N).includes(N(r.FORNECEDOR));
			const tipoOk = String(r.TIPO_PROD || '').substr(N(cad.tipo), 1).toUpperCase() === 'S';
			if (!(em0(r.GRUPO, cad.grupo) && em0(r.SUBGRUPO, cad.subgrupo) && em0(r.MARCA, cad.marca) && em0(r.CLASS_FISCAL, cad.class_fiscal) && forn && tipoOk)) return 'produto';
		} else if (ap === 'E') {
			const sub = S(r.SUBAPLIC_PROD);
			const ok = (sub === 'P' && temItem(r, 'P', ctx.codigo))
				|| (sub === 'C' && temItem(r, 'P', cad.class_fiscal))
				|| (sub === 'M' && temItem(r, 'P', cad.marca))
				|| (sub === 'S' && temItem(r, 'P', cad.subgrupo, cad.grupo))
				|| (sub === 'G' && temItem(r, 'P', cad.grupo));
			if (!ok) return 'produto';
		} else if (ap !== 'G') return 'produto';
	} else {
		const as = S(r.APLIC_SERV);
		if (as === 'E') {
			const sub = S(r.SUBAPLIC_SERV);
			const ok = (sub === 'S' && temItem(r, 'S', ctx.codigo)) || (sub === 'G' && temItem(r, 'S', cad.grupo));
			if (!ok) return 'servico';
		} else if (as !== 'G') return 'servico';
	}
	if (S(r.VENDA_COMPART) !== S(ctx.compart)) return 'venda_compartilhada';
	if (S(r.INDICACAO) !== (ctx.indicacao ? 'S' : 'N')) return 'indicacao';
	return null;
}

/** Domínio da venda (uComisVende.pas 601-606): N internacional, I interestadual, E estadual. */
function dominioDaVenda(estadoEmpresa, estadoCliente) {
	const e = S(estadoEmpresa);
	const c = S(estadoCliente);
	if (e === 'EX' || c === 'EX') return 'N';
	if (e !== c) return 'I';
	return 'E';
}

/**
 * A regra escolhida (a primeira na ordem do desktop) ou null. `empate`: outra regra com as mesmas prioridades também
 * atende — no desktop a escolhida entre elas depende da ordem física do MySQL (aqui, o menor código).
 */
function escolherRegra(regras, ctx) {
	const candidatas = [];
	for (const r of regras || []) {
		if (atende(r, ctx)) continue;
		if (!r._ordem) Object.defineProperty(r, '_ordem', { value: chavesDeOrdem(r), enumerable: false });
		candidatas.push(r);
	}
	candidatas.sort((a, b) => comparar(a, b) || N(a.CODIGO) - N(b.CODIGO));
	const regra = candidatas[0] || null;
	const empate = !!(regra && candidatas[1] && comparar(regra, candidatas[1]) === 0);
	return { regra, empate, candidatas: candidatas.map((c) => N(c.CODIGO)) };
}

/**
 * O que a regra dá (uComisVende.pas 834-908): % (Currency), base compartilhada, incidência, crédito ao cliente e
 * desconto do ICMS na base. Sem regra: % 0, base compartilhada "D" e a incidência fica como estava (`incidenciaAnterior`).
 */
function resultadoDaRegra(regra, ctx, incidenciaAnterior) {
	if (!regra) return { codigo: 0, percentual: 0, base_compart: 'D', incidencia: incidenciaAnterior, gerar_credito: false, descontar_icms: false, faixa: false };
	const comissaoRegra = N(regra.COMISSAO);
	let comissao;
	if (S(regra.TIPO_PERC) === 'V') {
		const custo = N(ctx.custo_medio);
		const preco = N(ctx.preco_venda);
		const unit = N(ctx.unit_liq);
		const lbv1 = S(regra.USAR_LBV) === 'S' ? N(regra.LBV_BASE) : (preco !== 0 ? ((preco - custo) / preco) * 100 : 0);
		if (unit !== 0) {
			const lbv2 = ((unit - custo) / unit) * 100;
			if (lbv2 > 0 && lbv1 !== 0) comissao = (lbv2 * comissaoRegra) / lbv1;
			else if (lbv2 === 0) comissao = comissaoRegra;
			else comissao = 0;
		} else comissao = comissaoRegra;
	} else comissao = comissaoRegra;
	comissao = moeda(comissao);
	if (S(regra.LIMIT_COMIS) === 'S' && comissao > comissaoRegra) comissao = comissaoRegra;
	let faixa = false;
	if (S(regra.COMISSAO_POR_FAIXA_DE_VALOR) === 'S' && S(ctx.faixa_parametro) === 'S') {
		faixa = true;
		const faixas = [...(regra.faixas || [])].sort((a, b) => N(a.VALOR_ATE) - N(b.VALOR_ATE));
		const f = faixas.find((x) => N(ctx.base_periodo) <= N(x.VALOR_ATE));
		if (f) comissao = moeda(N(f.PERCENTUAL_COMISSAO));
	}
	return {
		codigo: N(regra.CODIGO), percentual: comissao, base_compart: S(regra.BASE_COMPART) || 'D', incidencia: moeda(N(regra.INCIDENCIA)),
		gerar_credito: S(regra.GERAR_CREDITO) === 'S', descontar_icms: S(regra.DESCONTAR_ICMS_BASE_CALCULO) === 'S', faixa,
	};
}

/**
 * Laço do desktop em volta de RegraComissaoNew: venda compartilhada ("C") sem regra tenta de novo como geral ("G").
 * Devolve o resultado da regra + { compart, empate, regra (linha) }.
 */
function regraDoItem(regras, ctx, incidenciaAnterior) {
	let compart = ctx.compart;
	for (;;) {
		const esc = escolherRegra(regras, { ...ctx, compart });
		if (!esc.regra && compart === 'C') { compart = 'G'; continue; }
		return { ...resultadoDaRegra(esc.regra, ctx, incidenciaAnterior), compart, empate: esc.empate, regra: esc.regra };
	}
}

module.exports = { escolherRegra, resultadoDaRegra, regraDoItem, atende, dominioDaVenda, chavesDeOrdem };
