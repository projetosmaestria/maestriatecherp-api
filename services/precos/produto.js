const calculo = require('./calculo');
const tabelas = require('./tabelas');
const reajuste = require('./reajuste');
const { PUB, PRI, consultar } = require('./banco');

/*
 * Bloco de preços do cadastro de produtos (aba "Definição de preços" do SAX desktop): o cálculo de UMA tabela de preço
 * do produto, campo a campo, e a gravação do que o usuário editou. A tela e a gravação usam as mesmas funções, para o
 * número mostrado ser o número gravado.
 *
 * Fonte no desktop (newsax, ramo develop):
 *   - _Shared/UCalculadorPrecosProduto.pas: calcularPrecosNormal (246), setValorPrecoDeVenda (667), setPercentualMargemLucroLBV
 *     (487) e LBC (453), setPercentualMargemAdicionalLBV (419), descontos (369/556), fórmulas 708-930;
 *   - _Shared/CadProdutos.pas: ListaTabelas (3366: lê a linha da tabela e da unidade), BuscaTabelasPrecosProduto (15143:
 *     tabelas do usuário por tabprecos_vendedor), ckTabelaPrecoClickCheck (15736: uma tabela por vez, aviso da tabela
 *     base), ComboBoxNiveisChange (9847: LBV padrão do nível na tabela), controlaPercentualMargemLucro (10101: LBV +
 *     margem adicional até 99%), controlaComponentesMargemAdicional (10009: margem adicional bloqueada quando há
 *     composição de margens), edtPrecoVendaExit (14446: aviso de preço abaixo do ponto de equilíbrio), GravaProdTabPrecos
 *     (16113) e InsereProdTabPreco (16291: grava a linha da unidade com fator de valor 1, AJUSTE_PELO_CUSTO_MEDIO,
 *     PRECO_MINIMO e PROMOCIONAL_MARCADO), GravaDescMaxProd (16042: desconto máximo por unidade), atualizarTabelasDependentes
 *     (2467: as tabelas que usam esta como base acompanham o preço novo).
 *
 * Modo de cálculo (parametros.CALCULO_PONTO_EQUILIBRIO):
 *   - 'VENDA' ("MARGEM ADICIONAL E MARGEM DE LUCRO", padrão): preço = custo ÷ (100 − (LBV + margem adicional)) × 100;
 *     margem adicional (R$) = preço × margem adicional %; lucro (R$) = preço × LBV %.
 *   - 'CUSTO' ("APENAS MARGEM ADICIONAL"): margem adicional (R$) = custo × margem adicional sobre o custo %; lucro (R$) =
 *     (custo + margem adicional) × LBC %; preço = custo + margem adicional + lucro.
 *   Sem margem adicional os dois modos dão o mesmo preço.
 *
 * O estado é o de services/precos/reajuste.js (estadoInicial / aplicarAjuste) mais: modo, regra de ajuste pelo custo do
 * produto, promoção ativa e o desconto máximo de cada unidade. O preço é o da unidade com fator de valor 1 (o desktop só
 * grava essa linha); o preço das outras unidades é o preço × fator de valor.
 *
 * Diferenças deliberadas em relação ao desktop:
 *   P1 trocar o nível aplica o LBV padrão do nível só quando a tabela tem um para o nível (o desktop zerava o LBV quando
 *      não havia, levando o preço ao custo);
 *   P2 o ponto de equilíbrio sem margem adicional é o custo (correção C3 do calculo.js; o desktop mostrava 0).
 */

const num = (v) => Number(v) || 0;
const sn = (v) => String(v || '').toUpperCase() === 'S';

const MODO_CUSTO = 'APENAS MARGEM ADICIONAL';
const AJUSTES_CUSTO = Object.freeze({ TABELA_PRECO: 'Conforme a tabela de preço', PRECO_VENDA: 'Manter o lucro (recalcular o preço)', LUCRO_BRUTO: 'Manter o preço (recalcular o lucro)' });
/** Campos editáveis no bloco e se dependem do custo (009.11 para ver; sem custo não há cálculo pela margem). */
const CAMPOS = Object.freeze({
	preco: { custo: false }, lbv: { custo: true }, lbc: { custo: true }, margem_adicional: { custo: true },
	promocao: { custo: false }, validade_promocao: { custo: false }, promocional: { custo: false }, ajuste_custo: { custo: false },
	desconto_perc: { custo: false }, desconto_valor: { custo: false },
});

/** 'CUSTO' quando o parâmetro do sistema manda calcular as margens sobre o custo; 'VENDA' nos demais casos. */
async function modoCalculo(transaction = null) {
	const [p] = await consultar(`SELECT CALCULO_PONTO_EQUILIBRIO c FROM ${PRI()}.parametros LIMIT 1`, {}, transaction).catch(() => [{}]);
	return String((p && p.c) || '').trim().toUpperCase() === MODO_CUSTO ? 'CUSTO' : 'VENDA';
}

/** Unidade em que o preço é gravado: fator de valor 1 (a de saída primeiro), como GravaProdTabPrecos. */
function unidadeBase(unidades = []) {
	const fator1 = unidades.filter((u) => Math.abs(num(u.fator_val) - 1) < 1e-9);
	return fator1.find((u) => u.padr_sai === 'S') || fator1[0] || unidades.find((u) => u.padr_sai === 'S') || unidades[0] || null;
}

/** Linha "vazia" de uma tabela em que o produto ainda não tem preço (só para mostrar e calcular). */
function linhaVirtual(tabela) {
	return {
		CODIGO: 0, TABELA: Number(tabela.CODIGO), PRODUTO: 0, PRECO: 0, LBV: 0, LBC: 0, PROMOCAO: 0, VALID_PROM: '1899-12-30', LIG_PROD_REFERENCIA: 0,
		PERC_MARGEM_ADICIONAL_VENDA: 0, PERC_MARGEM_ADICIONAL_CUSTO: 0, PRECO_MINIMO: 0, PONTO_EQUILIBRIO: 0, PROMOCIONAL_MARCADO: 'N',
		AJUSTE_PELO_CUSTO_MEDIO: 'TABELA_PRECO', TAB_DESCRICAO: String(tabela.DESCRICAO || '').trim(), AJUSTE_CUSTO: tabela.AJUSTE_CUSTO,
		AJUSTE_DESC: tabela.AJUSTE_DESC, TABELA_BASE_ID: num(tabela.TABELA_BASE_ID), TIPO_REAJUSTE: tabela.TIPO_REAJUSTE_TABELA_BASE || 'PERCENTUAL',
		VALOR_REAJUSTE: num(tabela.VALOR_REAJUSTE_TABELA_BASE), PERCENTUAL_REAJUSTE: num(tabela.PERCENTUAL_REAJUSTE_TABELA_BASE),
		TAB_ATIVO: tabela.ATIVO, TAB_PADRAO: tabela.PADRAO, virtual: true,
	};
}

/**
 * Estado da tabela do produto como está no banco (puro).
 * @param {object} ctx tabelas.contexto(produto) — com a linha da tabela (ou a linhaVirtual acrescentada por quem chama)
 * @param {{tabela:number, unidades:Array<{item:number, sigla:string, fator_val:number, padr_sai?:string}>, modo?:'VENDA'|'CUSTO'}} d
 * @returns {object|null}
 */
function estado(ctx, { tabela, unidades = [], modo = 'VENDA' }) {
	const l = ctx && ctx.linhas.find((x) => Number(x.TABELA) === Number(tabela));
	if (!l) return null;
	const base = unidadeBase(unidades);
	const e = reajuste.estadoInicial(ctx, { tabela, unidade: base ? { item: base.item, sigla: base.sigla, fator: 1 } : null });
	const descontoDa = (item) => ctx.descontos.find((d) => Number(d.TABELA) === Number(tabela) && Number(d.UNIDADE) === Number(item));
	return {
		...e,
		modo: modo === 'CUSTO' ? 'CUSTO' : 'VENDA',
		virtual: !!l.virtual,
		ajusteProduto: AJUSTES_CUSTO[l.AJUSTE_PELO_CUSTO_MEDIO] ? l.AJUSTE_PELO_CUSTO_MEDIO : 'TABELA_PRECO',
		ajusteTabela: String(l.AJUSTE_CUSTO || 'P').toUpperCase() === 'L' ? 'L' : 'P',
		ajusteAlterado: false,
		promocionalAlterado: false,
		temComposicao: Object.prototype.hasOwnProperty.call(ctx.composicao || {}, String(tabela)) || Object.prototype.hasOwnProperty.call(ctx.composicao || {}, tabela),
		precoMinimoGravado: num(l.PRECO_MINIMO),
		precoMinimo: undefined,
		unidades: unidades.map((u) => {
			const d = descontoDa(u.item);
			return {
				item: Number(u.item), sigla: String(u.sigla || '').trim(), fator: num(u.fator_val) > 0 ? num(u.fator_val) : 1,
				base: !!base && Number(base.item) === Number(u.item), saida: u.padr_sai === 'S',
				tem: !!d, perc: d ? num(d.PERC) : 0, valor: d ? num(d.VALOR) : 0, alterado: false,
			};
		}),
	};
}

/** Preço pelas margens no modo do parâmetro; sem margem possível mantém o preço (getCalculoValorPrecoVenda). */
function precoPelasMargens(e) {
	if (e.modo === 'CUSTO') {
		const adCusto = calculo.lbcPeloLbv(e.custo, e.comp);
		const ad = e.custo * (adCusto / 100);
		const lbc = calculo.lbcPeloLbv(e.custo, e.lbv);
		return calculo.corrigirArredondamento(e.custo + ad + ((e.custo + ad) * (lbc / 100)), e.casas);
	}
	if (!(calculo.arredondar(100 - (e.lbv + e.comp), 6) > 0)) return e.preco;
	return calculo.corrigirArredondamento(calculo.precoPelaMargem(e.custo, e.lbv, e.comp), e.casas);
}

/** Desconto de cada unidade pelo preço atual: a regra da tabela (V mantém o %, P mantém o valor), como atualizarDescontos. */
function recalcularDescontos(e, regra = e.ajusteDesc) {
	for (const u of e.unidades) {
		if (!u.tem && !u.alterado) continue;
		const r = calculo.descontoMaximo({ preco: e.preco, fatorVal: u.fator, perc: u.perc, valor: u.valor, ajuste: regra });
		u.perc = r.perc;
		u.valor = r.valor;
	}
}

/** LBV + margem adicional limitados a 99%, como controlaPercentualMargemLucro. */
function limitarLbv(e, lbv) {
	const max = 99 - e.comp;
	if (lbv > max) {
		e.avisos.push(`LBV mais margem adicional não passa de 99%: o LBV ficou em ${calculo.arredondar(max, 2).toLocaleString('pt-BR')}%.`);
		return max;
	}
	return lbv;
}

const DATA = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Aplica as edições da tela, na ordem (puro: devolve uma cópia). Cada edição: { campo, valor, unidade? }.
 * Valores em reais na unidade base (preço, promoção) ou da unidade informada (desconto em R$); percentuais em %.
 * @param {object} inicial estado()
 * @param {Array<{campo:string, valor:any, unidade?:number}>} edicoes
 */
function aplicar(inicial, edicoes = []) {
	let e = { ...inicial, avisos: [], unidades: inicial.unidades.map((u) => ({ ...u })) };
	let mexeuPreco = false;
	for (const ed of edicoes || []) {
		if (!ed || !CAMPOS[ed.campo]) continue;
		const v = num(ed.valor);
		if (CAMPOS[ed.campo].custo && !(e.custo > 0)) {
			e.avisos.push('Sem custo médio o preço não é calculado pela margem: informe o preço de venda.');
			continue;
		}
		const unidades = e.unidades;
		switch (ed.campo) {
			case 'preco':
				e = reajuste.aplicarAjuste(e, { ajuste: 'preco_alterar', valor: Math.max(0, v) });
				// sem custo o desktop não calcula as margens (validaCalculos): LBV e LBC ficam como estavam
				if (!(e.custo > 0)) { e.lbv = inicial.lbv; e.lbc = inicial.lbc; }
				mexeuPreco = true;
				break;
			case 'lbv':
				e = reajuste.aplicarAjuste(e, { ajuste: 'lbv_alterar', valor: limitarLbv(e, v) });
				if (e.modo === 'CUSTO') e.preco = precoPelasMargens(e);
				mexeuPreco = true;
				break;
			case 'lbc': {
				e = reajuste.aplicarAjuste(e, { ajuste: 'lbc_alterar', valor: v });
				const lbv = limitarLbv(e, e.lbv);
				if (lbv !== e.lbv) e.lbv = lbv;
				e.preco = precoPelasMargens(e);
				mexeuPreco = true;
				break;
			}
			case 'margem_adicional':
				if (e.temComposicao) {
					e.avisos.push('A margem adicional desta tabela vem das margens ligadas ao produto: altere em Compras > Custos e preços > Margem adicional.');
					break;
				}
				e = { ...e, comp: calculo.arredondar(Math.max(0, Math.min(99, v)), 7), margemAlterada: true };
				e.lbv = limitarLbv(e, e.lbv);
				e.preco = precoPelasMargens(e);
				mexeuPreco = true;
				break;
			case 'promocao':
				e = reajuste.aplicarAjuste(e, { ajuste: 'promocao_alterar', modo: 'valor', valor: Math.max(0, v) });
				if (e.promocao > 0 && !e.promocional) e.promocional = true;
				break;
			case 'validade_promocao': {
				const d = String(ed.valor || '').slice(0, 10);
				e = reajuste.aplicarAjuste(e, { ajuste: 'promocao_validade', data: DATA.test(d) ? d : '' });
				break;
			}
			case 'promocional':
				e.promocional = ed.valor === true || String(ed.valor).toUpperCase() === 'S';
				break;
			case 'ajuste_custo':
				if (!AJUSTES_CUSTO[ed.valor]) break;
				e.ajusteProduto = ed.valor;
				e.regra = calculo.regraAjuste(ed.valor, e.ajusteTabela);
				break;
			case 'desconto_perc':
			case 'desconto_valor': {
				const u = unidades.find((x) => Number(x.item) === Number(ed.unidade));
				if (!u) break;
				const porValor = ed.campo === 'desconto_valor';
				const r = calculo.descontoMaximo({ preco: e.preco, fatorVal: u.fator, perc: porValor ? 0 : v, valor: porValor ? Math.max(0, v) : 0, ajuste: porValor ? 'P' : 'V' });
				Object.assign(u, { perc: r.perc, valor: r.valor, alterado: true });
				break;
			}
			default:
		}
		e.unidades = unidades;
		if (['preco', 'lbv', 'lbc', 'margem_adicional'].includes(ed.campo)) {
			if (e.preco < 0) e.preco = 0;
			if (e.custo > 0) e.lbc = calculo.lbcPeloLbv(e.custo, e.lbv);
			recalcularDescontos(e);
		}
	}
	e.promocionalAlterado = e.promocional !== inicial.promocional;
	e.ajusteAlterado = e.ajusteProduto !== inicial.ajusteProduto;
	// Preço mínimo da linha (PRECO_MINIMO): preço − desconto máximo da unidade base, como o desktop grava (edtPrecoLiq)
	const base = e.unidades.find((u) => u.base);
	if (mexeuPreco || (base && base.alterado)) e.precoMinimo = calculo.arredondar(e.preco - (base ? base.valor : 0), 7);
	return e;
}

/** O que mudou em relação ao banco (para a tela destacar e para saber se há o que gravar). */
function alterados(i, f) {
	const lista = reajuste.camposAlterados(i, f).filter((c) => c !== 'desconto');
	if (f.ajusteAlterado) lista.push('ajuste_custo');
	if (f.promocionalAlterado) lista.push('promocional');
	if (f.unidades.some((u) => u.alterado)) lista.push('desconto');
	return lista;
}

/**
 * Demonstrativo do cálculo (puro): os valores que a aba de preços do desktop mostra, em reais na unidade base.
 * Em cada linha: valor (R$), percentual sobre a venda e sobre o custo, quando houver.
 */
function demonstrativo(e) {
	const C = e.custo;
	const P = e.preco;
	const custoOk = C > 0;
	const adVenda = e.comp;
	const adCusto = custoOk ? calculo.lbcPeloLbv(C, adVenda) : 0;
	const modoCusto = e.modo === 'CUSTO';
	const valorAd = modoCusto ? C * (adCusto / 100) : P * (adVenda / 100);
	const valorLucro = modoCusto ? (C + valorAd) * (num(e.lbc) / 100) : P * (num(e.lbv) / 100);
	const pe = calculo.pontoEquilibrio(C, adVenda);
	const base = e.unidades.find((u) => u.base) || { perc: 0, valor: 0 };
	const lbvP = custoOk && e.promocao > 0 ? calculo.lbvPeloPreco(e.promocao, C, adVenda) : 0;
	const r2 = (v) => calculo.arredondar(v, 7);
	return {
		modo: e.modo,
		custo: r2(C), ult_custo: r2(e.ultCusto), calcula: custoOk,
		margem_adicional: { valor: r2(valorAd), venda: r2(adVenda), custo: r2(adCusto), composicao: e.temComposicao },
		ponto_equilibrio: r2(pe),
		lucro: { valor: r2(valorLucro), lbv: r2(e.lbv), lbc: r2(e.lbc) },
		margem_total: { valor: r2(valorAd + valorLucro), venda: r2(num(e.lbv) + adVenda), custo: r2(num(e.lbc) + adCusto) },
		preco: r2(P),
		desconto: { perc: r2(base.perc), valor: r2(base.valor) },
		preco_minimo: r2(P - base.valor),
		abaixo_equilibrio: custoOk && P > 0 && P < pe - 0.005,
		promocao: {
			ativa: !!e.promocional, valor: r2(e.promocao), validade: e.validProm || '', indeterminada: !!e.promocional && e.promocao > 0 && !e.validProm,
			lbv: r2(lbvP), lbc: r2(custoOk && e.promocao > 0 ? calculo.lbcPeloLbv(C, lbvP) : 0),
			abaixo_equilibrio: custoOk && e.promocao > 0 && e.promocao < pe - 0.005,
		},
		regra: { produto: e.ajusteProduto, tabela: e.ajusteTabela, efetiva: e.regra },
		unidades: e.unidades.map((u) => ({
			item: u.item, sigla: u.sigla, fator: u.fator, base: u.base, saida: u.saida, preco: r2(P * u.fator),
			desconto_perc: r2(u.perc), desconto_valor: r2(u.valor), preco_minimo: r2((P * u.fator) - u.valor), alterado: u.alterado,
		})),
		avisos: [...(e.avisos || [])],
	};
}

/**
 * Lê o contexto do produto com a tabela pedida (acrescenta a linha virtual quando o produto ainda não tem preço nela),
 * as unidades e o modo de cálculo. Leitura.
 * @returns {Promise<null|{ctx:object, unidades:Array, modo:string, tabela:object}>} null quando produto ou tabela não existem
 */
async function carregar(produto, tabela, { transaction = null } = {}) {
	const [t] = await consultar(`SELECT * FROM ${PUB()}.tab_precos WHERE CODIGO = :tabela`, { tabela: Number(tabela) }, transaction);
	if (!t) return null;
	const ctx = await tabelas.contexto(Number(produto), { transaction });
	if (!ctx) return null;
	if (!ctx.linhas.some((l) => Number(l.TABELA) === Number(tabela))) ctx.linhas.push(linhaVirtual(t));
	const [unidades, modo] = await Promise.all([
		consultar(`SELECT ITEM item, TRIM(SIGLA) sigla, FATOR_VAL fator_val, FATOR_QTDE fator_qtde, PADR_SAI padr_sai, PADR_ENT padr_ent
			FROM ${PUB()}.unid_prod WHERE PRODUTO = :produto ORDER BY ITEM`, { produto: Number(produto) }, transaction),
		modoCalculo(transaction),
	]);
	return { ctx, unidades, modo, tabela: t };
}

/**
 * Grava as edições de uma tabela do produto (dentro da transação de quem chama): a linha da tabela (preço, LBV, LBC,
 * ponto de equilíbrio, margem adicional, promoção, regra de ajuste, preço mínimo), as tabelas dependentes pelo preço novo,
 * os descontos máximos e o log de preços (log_prod, origem 'P'). Cria a linha quando o produto ainda não tinha preço
 * na tabela. A auditoria fica com quem chama.
 * @returns {Promise<{alterou:boolean, tabelas:number[], antes:object, depois:object}>}
 */
async function gravarEdicoes(produto, tabela, edicoes, { transaction, usuario = 0, unidProd = null } = {}) {
	if (!transaction) throw new Error('services/precos/produto.gravarEdicoes: informe a transação.');
	let dados = await carregar(produto, tabela, { transaction });
	if (!dados) return { alterou: false, tabelas: [] };
	const linha = dados.ctx.linhas.find((l) => Number(l.TABELA) === Number(tabela));
	if (linha.virtual) {
		await tabelas.gravarPrecoManual({ produto, tabela, preco: 0, criarSeZerado: true, unidProd }, { transaction, usuario });
		dados = await carregar(produto, tabela, { transaction });
	}
	const i = estado(dados.ctx, { tabela, unidades: dados.unidades, modo: dados.modo });
	const f = aplicar(i, edicoes);
	const mudou = alterados(i, f);
	if (!mudou.length) return { alterou: false, tabelas: [], antes: demonstrativo(i), depois: demonstrativo(f) };
	const plano = reajuste.planejar(dados.ctx, i, f, { dependentes: true });
	await tabelas.gravar(plano.ctx, plano.novas, { transaction, usuario, origem: 'P', somenteAlteradas: true });
	for (const u of f.unidades.filter((x) => x.alterado)) {
		await tabelas.gravarDescontoMaximo({ produto, tabela, unidade: u.item, perc: u.perc, valor: u.valor }, { transaction });
	}
	return { alterou: true, campos: mudou, tabelas: plano.novas.filter((n) => n.alterou).map((n) => n.tabela), antes: demonstrativo(i), depois: demonstrativo(f) };
}

module.exports = {
	MODO_CUSTO, AJUSTES_CUSTO, CAMPOS, modoCalculo, unidadeBase, linhaVirtual, estado, aplicar, alterados, demonstrativo, carregar, gravarEdicoes,
	precoPelasMargens,
};
