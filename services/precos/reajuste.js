const calculo = require('./calculo');
const tabelas = require('./tabelas');
const custoMedio = require('./custo_medio');
const { PUB, consultar } = require('./banco');

/*
 * Reajuste de preços (Compras > Custos e preços > Reajuste de preços; VENDAS/ReajustePrecos.pas do desktop).
 *
 * A prévia é uma função dos dados do banco e da lista de AJUSTES que o usuário fez na tela, na ordem em que fez
 * (ajuste em lote, edição de uma linha, planilha importada): cada ajuste muda um campo da linha e recalcula os demais
 * como o desktop faz ao editar a célula (GridProdutosCellsChanged, ReajustePrecos.pas:1685-1976). Nada é gravado até
 * efetivar; a efetivação refaz a mesma conta no servidor e grava pelo serviço (tabelas.gravar, custoMedio.gravarCusto).
 *
 *   const ctx = await precos.tabelas.contexto(produto);
 *   const inicial = reajuste.estadoInicial(ctx, { tabela, unidade: { item, sigla, fator } });
 *   const final = reajuste.aplicarAjustes(inicial, ajustes, { chave });            // puro
 *   const plano = reajuste.planejar(ctx, inicial, final, { dependentes: true });     // puro: o que cada tabela grava
 *   await reajuste.gravar(ctx, inicial, final, plano, { transaction, usuario, compostos });
 *
 * Linha = produto × unidade escolhida (padrão de saída, de entrada ou uma unidade): preço, promoção e desconto em
 * reais aparecem e são digitados NA UNIDADE (preço gravado × FATOR_VAL); o custo é sempre o da unidade base.
 *
 * Correções em relação ao desktop:
 *   R1 unidade com fator: o desktop calculava o LBV com o preço da caixa contra o custo da unidade e gravava a promoção
 *      sem dividir pelo fator; aqui tudo é convertido para a unidade base antes da conta;
 *   R2 LBC das outras tabelas (quando o custo muda) era gravado com uma variável sem valor (ReajustePrecos.pas:959-960);
 *      aqui as outras tabelas passam por tabelas.recalcular (preço, LBV, LBC, ponto de equilíbrio e descontos);
 *   R3 margens adicionais: o desktop apagava as margens do produto em todas as tabelas e regravava só numa
 *      (ReajustePrecos.pas:2694); aqui só a tabela do reajuste muda (tabelas.trocarMargensProduto);
 *   R4 desconto máximo: o desktop gravava o mesmo percentual e valor em todas as unidades (839-845); aqui só a unidade
 *      da linha recebe o valor digitado e as outras seguem a regra da tabela pelo preço novo;
 *   R5 custo pela engenharia de produto indexado: a soma (em reais) é dividida pelo índice, como o custo é gravado;
 *   R6 LBC digitado: o preço sai do LBV equivalente (custo ÷ (100 − LBV − margem adicional)), coerente com o LBV gravado
 *      (o desktop somava o LBC ao ponto de equilíbrio e o LBV gravado não batia com o preço).
 */

const num = (v) => Number(v) || 0;
const dif = (a, b, eps = 1e-7) => Math.abs(num(a) - num(b)) > eps;

/** Ajustes possíveis: rótulo, modos aceitos e se exige a permissão de custos (009.11). */
const AJUSTES = Object.freeze({
	custo_medio_alterar: { rotulo: 'Alterar custo médio', modos: ['valor'], custo: true },
	custo_medio_reajustar: { rotulo: 'Reajustar custo médio', modos: ['percentual', 'valor'], custo: true },
	ult_custo_alterar: { rotulo: 'Alterar último custo', modos: ['valor'], custo: true },
	ult_custo_reajustar: { rotulo: 'Reajustar último custo', modos: ['percentual', 'valor'], custo: true },
	custo_engenharia: { rotulo: 'Custo médio pela engenharia (composição)', modos: [], custo: true },
	preco_alterar: { rotulo: 'Alterar preço', modos: ['valor'] },
	preco_reajustar: { rotulo: 'Reajustar preço', modos: ['percentual', 'valor'] },
	lbv_alterar: { rotulo: 'Alterar LBV', modos: ['percentual'] },
	lbv_reajustar: { rotulo: 'Reajustar LBV (pontos)', modos: ['percentual'] },
	lbc_alterar: { rotulo: 'Alterar LBC', modos: ['percentual'] },
	lbc_reajustar: { rotulo: 'Reajustar LBC (pontos)', modos: ['percentual'] },
	margem_adicional: { rotulo: 'Trocar as margens adicionais', modos: [] },
	desconto_alterar: { rotulo: 'Alterar desconto máximo', modos: ['percentual', 'valor'] },
	desconto_reajustar: { rotulo: 'Reajustar desconto máximo', modos: ['percentual', 'valor'] },
	promocao_validade: { rotulo: 'Alterar validade da promoção', modos: ['data'] },
	promocao_alterar: { rotulo: 'Alterar promoção', modos: ['valor', 'percentual'] },
	promocao_sobre_preco: { rotulo: 'Promoção sobre o preço', modos: ['percentual'] },
});

/** Ajustes que mexem no custo (exigem 009.11). */
const exigeCusto = (ajuste) => !!(AJUSTES[ajuste] && AJUSTES[ajuste].custo);

/**
 * Estado da linha (produto × unidade numa tabela) como está no banco.
 * @param {object} ctx tabelas.contexto(produto)
 * @param {{tabela:number, unidade?:{item:number, sigla?:string, fator?:number}, engenharia?:number|null}} d
 * @returns {object|null} null quando o produto não está na tabela
 */
function estadoInicial(ctx, { tabela, unidade = null, engenharia = null }) {
	const l = ctx && ctx.linhas.find((x) => Number(x.TABELA) === Number(tabela));
	if (!l) return null;
	const item = unidade ? Number(unidade.item) || 0 : 0;
	const fator = unidade && num(unidade.fator) > 0 ? num(unidade.fator) : 1;
	const desc = item ? ctx.descontos.find((d) => Number(d.TABELA) === Number(tabela) && Number(d.UNIDADE) === item) : null;
	const comp = num(ctx.composicao[tabela]) || num(l.PERC_MARGEM_ADICIONAL_VENDA);
	return {
		produto: ctx.produto.codigo, tabela: Number(tabela), unidadeItem: item, sigla: unidade ? (unidade.sigla || '') : '', fator,
		regra: calculo.regraAjuste(l.AJUSTE_PELO_CUSTO_MEDIO, l.AJUSTE_CUSTO), ajusteDesc: l.AJUSTE_DESC === 'P' ? 'P' : 'V',
		casas: ctx.casas, indexado: ctx.produto.indexado, indice: ctx.indice,
		custo: ctx.produto.custo, ultCusto: ctx.produto.ultCusto,
		preco: num(l.PRECO), lbv: num(l.LBV), lbc: num(l.LBC), comp,
		promocao: num(l.PROMOCAO), validProm: tabelas.dataTexto(l.VALID_PROM), promocional: String(l.PROMOCIONAL_MARCADO || '').toUpperCase() === 'S',
		temDesconto: !!desc, descPerc: desc ? num(desc.PERC) : 0, descValor: desc ? num(desc.VALOR) : 0,
		engenharia: engenharia === undefined ? null : engenharia,
		base: num(l.TABELA_BASE_ID) || null,
		margens: null, margemAlterada: false, descAlterado: false, avisos: [],
	};
}

/** Preço da unidade (o que a tela mostra) ↔ preço gravado (unidade base). */
const precoUnidade = (e, preco = e.preco) => calculo.arredondar(num(preco) * e.fator, 7);
const precoBase = (e, valorUnidade) => calculo.arredondar(num(valorUnidade) / e.fator, 7);

/** Preço pela margem; sem margem possível (LBV + margem adicional ≥ 100) mantém o preço, como getValorPrecoVenda. */
function precoPorMargem(e) {
	if (!(calculo.arredondar(100 - (e.lbv + e.comp), 6) > 0)) {
		e.avisos.push('LBV mais margem adicional chega a 100%: o preço foi mantido.');
		return e.preco;
	}
	return calculo.corrigirArredondamento(calculo.precoPelaMargem(e.custo, e.lbv, e.comp), e.casas);
}

/** O custo mudou: pela regra da linha mantém o preço (LUCRO) ou o LBV (PRECO). */
function recalcularPeloCusto(e) {
	if (e.regra === 'LUCRO') e.lbv = calculo.lbvPeloPreco(e.preco, e.custo, e.comp);
	else e.preco = precoPorMargem(e);
}

/** Desconto máximo da unidade pelo preço atual: 'V' mantém o percentual, 'P' mantém o valor. */
function recalcularDesconto(e, ajuste = e.ajusteDesc) {
	if (!e.temDesconto && !e.descAlterado) return;
	const r = calculo.descontoMaximo({ preco: e.preco, fatorVal: e.fator, perc: e.descPerc, valor: e.descValor, ajuste });
	e.descPerc = r.perc;
	e.descValor = r.valor;
}

/** Arredonda um valor digitado em reais na unidade (casas da empresa). */
const reais = (e, v) => calculo.corrigirArredondamento(num(v), e.casas);
const reajustado = (atual, modo, valor) => (modo === 'percentual' ? atual + (atual * (num(valor) / 100)) : atual + num(valor));

/**
 * Aplica um ajuste à linha (puro: devolve uma cópia).
 * @param {object} estado
 * @param {{ajuste:string, modo?:string, valor?:number|string, data?:string, margens?:Array<{codigo:number, perc:number}>}} a
 *   valores em reais na unidade da linha; percentuais em %; LBV/LBC em pontos percentuais
 */
function aplicarAjuste(estado, a) {
	const e = { ...estado, avisos: [...estado.avisos] };
	const modo = a.modo || (AJUSTES[a.ajuste] ? AJUSTES[a.ajuste].modos[0] : 'valor');
	const v = num(a.valor);
	let campoDesconto = null;
	// "Alterar" para o valor que já está na linha não recalcula nada (uma planilha com os valores de hoje não muda a linha,
	// mesmo que LBV, LBC ou desconto gravados estejam desatualizados em relação ao preço)
	const igual = (atual, novo) => Math.abs(num(atual) - num(novo)) < 1e-7;
	if ((a.ajuste === 'custo_medio_alterar' && igual(e.custo, v)) || (a.ajuste === 'ult_custo_alterar' && igual(e.ultCusto, v))
		|| (a.ajuste === 'preco_alterar' && igual(precoUnidade(e), reais(e, v))) || (a.ajuste === 'lbv_alterar' && igual(e.lbv, v))
		|| (a.ajuste === 'promocao_alterar' && modo === 'valor' && igual(precoUnidade(e, e.promocao), reais(e, v)))
		|| (a.ajuste === 'desconto_alterar' && (modo === 'valor' ? igual(e.descValor, v) : igual(e.descPerc, v)))) return e;
	switch (a.ajuste) {
		case 'custo_medio_alterar': e.custo = calculo.arredondar(Math.max(0, v), 7); recalcularPeloCusto(e); break;
		case 'custo_medio_reajustar': e.custo = calculo.arredondar(Math.max(0, reajustado(e.custo, modo, v)), 7); recalcularPeloCusto(e); break;
		case 'ult_custo_alterar': e.ultCusto = calculo.arredondar(Math.max(0, v), 7); break;
		case 'ult_custo_reajustar': e.ultCusto = calculo.arredondar(Math.max(0, reajustado(e.ultCusto, modo, v)), 7); break;
		case 'custo_engenharia':
			if (e.engenharia === null || e.engenharia === undefined) { e.avisos.push('Produto sem composição na engenharia: custo mantido.'); break; }
			e.custo = calculo.arredondar(calculo.aplicarIndice(e.engenharia, e.indice, e.indexado, 'remover'), 7);
			recalcularPeloCusto(e);
			break;
		case 'preco_alterar':
			e.preco = precoBase(e, reais(e, v));
			e.lbv = calculo.lbvPeloPreco(e.preco, e.custo, e.comp);
			break;
		case 'preco_reajustar':
			e.preco = precoBase(e, reais(e, reajustado(precoUnidade(e), modo, v)));
			e.lbv = calculo.lbvPeloPreco(e.preco, e.custo, e.comp);
			break;
		case 'lbv_alterar': e.lbv = v; e.preco = precoPorMargem(e); break;
		case 'lbv_reajustar': e.lbv += v; e.preco = precoPorMargem(e); break;
		case 'lbc_alterar':
		case 'lbc_reajustar': {
			const lbc = a.ajuste === 'lbc_alterar' ? v : calculo.lbcPeloLbv(e.custo, e.lbv) + v;
			e.lbv = calculo.lbvPeloLbc(e.custo, lbc);
			e.preco = precoPorMargem(e);
			break;
		}
		case 'margem_adicional': {
			const margens = Array.isArray(a.margens) ? a.margens : [];
			e.margens = margens.map((m) => Number(m.codigo)).filter(Boolean);
			e.comp = calculo.arredondar(margens.reduce((s, m) => s + num(m.perc), 0), 3);
			e.margemAlterada = true;
			recalcularPeloCusto(e);
			break;
		}
		case 'desconto_alterar':
		case 'desconto_reajustar':
			e.descAlterado = true;
			if (modo === 'valor') {
				e.descValor = Math.max(0, a.ajuste === 'desconto_alterar' ? v : e.descValor + v);
				campoDesconto = 'P';
			} else {
				e.descPerc = Math.max(0, Math.min(100, a.ajuste === 'desconto_alterar' ? v : e.descPerc + v));
				campoDesconto = 'V';
			}
			break;
		case 'promocao_validade': {
			const d = String(a.data || a.valor || '').slice(0, 10);
			e.validProm = /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : '';
			break;
		}
		case 'promocao_alterar':
			e.promocao = modo === 'percentual'
				? precoBase(e, reais(e, reajustado(precoUnidade(e, e.promocao), 'percentual', v)))
				: precoBase(e, reais(e, Math.max(0, v)));
			break;
		case 'promocao_sobre_preco':
			e.promocao = precoBase(e, reais(e, reajustado(precoUnidade(e), 'percentual', v)));
			break;
		default:
			return e;
	}
	if (e.preco < 0) e.preco = 0;
	if (e.promocao < 0) e.promocao = 0;
	if (!['ult_custo_alterar', 'ult_custo_reajustar', 'promocao_validade', 'promocao_alterar', 'promocao_sobre_preco'].includes(a.ajuste)) {
		e.lbc = calculo.lbcPeloLbv(e.custo, e.lbv);
		recalcularDesconto(e, campoDesconto || e.ajusteDesc);
	}
	return e;
}

/**
 * Aplica a lista de ajustes da tela, na ordem, aos que valem para a linha.
 * Cada ajuste: { ajuste, modo, valor, data, margens, alcance: null (todas as linhas) | [chaves], valores?: { chave: valor } }
 * (valores: planilha importada, um valor por linha; vale só para as chaves presentes).
 * @param {object} inicial estadoInicial()
 * @param {Array<object>} ajustes
 * @param {{chave:string, podeCusto?:boolean}} opcoes podeCusto false ignora os ajustes de custo (sem 009.11)
 */
function aplicarAjustes(inicial, ajustes, { chave, podeCusto = true } = {}) {
	let e = inicial;
	for (const a of ajustes || []) {
		if (!a || !AJUSTES[a.ajuste]) continue;
		if (!podeCusto && exigeCusto(a.ajuste)) continue;
		if (Array.isArray(a.alcance) && !a.alcance.map(String).includes(String(chave))) continue;
		if (a.valores && typeof a.valores === 'object') {
			if (!Object.prototype.hasOwnProperty.call(a.valores, chave)) continue;
			const valor = a.valores[chave];
			e = aplicarAjuste(e, { ...a, valor, data: a.ajuste === 'promocao_validade' ? valor : a.data });
		} else {
			e = aplicarAjuste(e, a);
		}
	}
	return e;
}

/** Campos que mudaram entre o estado inicial e o final (para a grid destacar e para a auditoria). */
function camposAlterados(i, f) {
	const lista = [];
	if (dif(i.custo, f.custo)) lista.push('custo');
	if (dif(i.ultCusto, f.ultCusto)) lista.push('ult_custo');
	if (dif(i.preco, f.preco)) lista.push('preco');
	if (dif(i.lbv, f.lbv, 1e-5)) lista.push('lbv');
	if (dif(i.lbc, f.lbc, 1e-5) && lista.length) lista.push('lbc');
	if (f.margemAlterada || dif(i.comp, f.comp, 1e-6)) lista.push('margem');
	if (dif(i.promocao, f.promocao)) lista.push('promocao');
	if ((i.validProm || '') !== (f.validProm || '')) lista.push('validade');
	if (dif(i.descPerc, f.descPerc, 1e-4) || dif(i.descValor, f.descValor, 1e-5) || (f.descAlterado && !i.temDesconto)) lista.push('desconto');
	return lista;
}

/** Variação percentual do preço (null sem preço anterior). */
const variacao = (antes, depois) => (num(antes) > 0 ? ((num(depois) - num(antes)) / num(antes)) * 100 : null);

/**
 * Tabelas dependentes (TABELA_BASE_ID) de uma tabela, com o reajuste de cada uma. Leitura.
 * @returns {Promise<Array<{codigo:number, descricao:string, tipo:string, valor:number, percentual:number, ativo:string}>>}
 */
async function dependentesDaTabela(tabela, { transaction = null } = {}) {
	return consultar(`SELECT CODIGO codigo, TRIM(DESCRICAO) descricao, COALESCE(TIPO_REAJUSTE_TABELA_BASE, 'PERCENTUAL') tipo,
		COALESCE(VALOR_REAJUSTE_TABELA_BASE, 0) valor, COALESCE(PERCENTUAL_REAJUSTE_TABELA_BASE, 0) percentual, ATIVO ativo
		FROM ${PUB()}.tab_precos WHERE TABELA_BASE_ID = :tabela ORDER BY DESCRICAO`, { tabela: Number(tabela) }, transaction);
}

/**
 * O que a efetivação grava para o produto (puro): a tabela da linha com os valores da tela; as dependentes dela (com a
 * opção marcada) pelo preço novo da base; e, se o custo mudou, as outras tabelas do produto pela regra de ajuste.
 * @returns {{novas:Array<object>, ctx:object, custoMudou:boolean, ultMudou:boolean, dependentes:number[]}}
 */
function planejar(ctx, i, f, { dependentes = true } = {}) {
	const tabela = f.tabela;
	const custoMudou = dif(i.custo, f.custo);
	const ultMudou = dif(i.ultCusto, f.ultCusto);
	const deps = ctx.linhas.filter((l) => num(l.TABELA_BASE_ID) === tabela).map((l) => Number(l.TABELA));
	const lista = new Set([tabela]);
	if (dependentes) deps.forEach((t) => lista.add(t));
	if (custoMudou) ctx.linhas.map((l) => Number(l.TABELA)).filter((t) => dependentes || !deps.includes(t)).forEach((t) => lista.add(t));
	const ctx2 = f.margemAlterada ? { ...ctx, composicao: { ...ctx.composicao, [tabela]: f.comp } } : ctx;
	const novas = tabelas.recalcular(ctx2, f.custo, {
		tabelas: [...lista],
		linhasManuais: {
			[tabela]: {
				preco: f.preco, lbv: f.lbv, lbc: f.lbc, comp: f.comp, promocao: f.promocao,
				validProm: (i.validProm || '') !== (f.validProm || '') ? (f.validProm || '') : undefined, margemAlterada: f.margemAlterada,
				// só o cadastro de produtos (precos/produto.js) preenche estes três; no reajuste ficam indefinidos
				ajusteCusto: f.ajusteAlterado ? f.ajusteProduto : undefined,
				promocional: f.promocionalAlterado ? f.promocional : undefined,
				precoMinimo: f.precoMinimo,
			},
		},
	});
	return { novas, ctx: ctx2, custoMudou, ultMudou, dependentes: deps };
}

/**
 * Grava o reajuste de um produto (dentro da transação de quem chama): custo e último custo (com o histórico do custo),
 * data de recadastro, margens adicionais da tabela, preços de todas as tabelas do plano (log_prod origem RA),
 * descontos máximos, o desconto digitado da unidade e, opcionalmente, os compostos.
 * @returns {Promise<{tabelas:number[], compostos:number[], novas:Array<object>}>}
 */
async function gravar(ctx, i, f, plano, { transaction, usuario = 0, compostos = false } = {}) {
	if (!transaction) throw new Error('services/precos/reajuste.gravar: informe a transação.');
	const produto = ctx.produto.codigo;
	await custoMedio.gravarCusto({
		produto,
		custoMedio: plano.custoMudou ? f.custo : undefined,
		ultCusto: plano.ultMudou ? f.ultCusto : undefined,
		dataRecad: true,
		historico: plano.custoMudou ? { VALOR_CUSTO_MEDIO_ATUAL: i.custo, VALOR_CUSTO_MEDIO_NOVO: f.custo, VALOR_CUSTO_ATUAL: f.ultCusto } : undefined,
	}, { transaction, origem: 'RA' });
	if (f.margemAlterada) await tabelas.trocarMargensProduto({ produto, tabela: f.tabela, margens: f.margens || [] }, { transaction });
	await tabelas.gravar(plano.ctx, plano.novas, { transaction, usuario, origem: 'RA', somenteAlteradas: true, ultCusto: f.ultCusto });
	if (f.descAlterado && f.unidadeItem) {
		await tabelas.gravarDescontoMaximo({ produto, tabela: f.tabela, unidade: f.unidadeItem, perc: f.descPerc, valor: f.descValor }, { transaction });
	}
	let atualizados = [];
	if (compostos && plano.custoMudou) atualizados = (await custoMedio.atualizarCompostos(produto, { transaction, usuario })).atualizados;
	return { tabelas: plano.novas.filter((n) => n.alterou).map((n) => n.tabela), compostos: atualizados, novas: plano.novas };
}

/**
 * Custo pela engenharia (composição em com_prod): Σ (quantidade + perda) × custo médio do componente (× índice se
 * indexado), como TProdutoUtils.getCustoMedioEngenharia (UProdutoUtils.pas:234). Leitura.
 * @returns {Promise<Map<number, number>>} produto → custo em reais (só os que têm composição)
 */
async function custoEngenharia(produtos, { transaction = null, indice = 0 } = {}) {
	const codigos = [...new Set([].concat(produtos || []).map(Number).filter(Boolean))];
	const mapa = new Map();
	if (!codigos.length) return mapa;
	const linhas = await consultar(`SELECT CP.PRODUTO produto, SUM((COALESCE(CP.QUANTIDADE, 0) + COALESCE(CP.PERDA, 0))
			* IF(P.INDEXADO = 'S' AND :indice > 0, COALESCE(P.CUSTO_MEDIO, 0) * :indice, COALESCE(P.CUSTO_MEDIO, 0))) custo
		FROM ${PUB()}.com_prod CP LEFT JOIN ${PUB()}.cad_prod P ON P.CODIGO = CP.SUBPRODUTO
		WHERE CP.PRODUTO IN (:codigos) GROUP BY CP.PRODUTO`, { codigos, indice: num(indice) }, transaction);
	for (const l of linhas) mapa.set(Number(l.produto), num(l.custo));
	return mapa;
}

module.exports = {
	AJUSTES, exigeCusto, estadoInicial, aplicarAjuste, aplicarAjustes, camposAlterados, variacao, precoUnidade, precoBase,
	planejar, gravar, dependentesDaTabela, custoEngenharia,
};
