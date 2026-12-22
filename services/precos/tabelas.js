const calculo = require('./calculo');
const { PUB, PRI, XLOG, consultar, executar, inserir, colunas, agora } = require('./banco');
const extensoes = require('./extensoes');

/*
 * Preços por tabela (prod_tabprecos), descontos máximos (descmax_prod), preços por grade (grade_tabprecos) e o log
 * de preços (xlog.log_prod). É o ÚNICO lugar da API que grava nessas tabelas (ver api/CLAUDE.md, "Preços").
 *
 * Fluxo do recálculo pelo custo (fonte: TCAD.RecalcCustoMedioProd, DADOS.pas:14531-14819):
 *   const ctx = await tabelas.contexto(produto, { transaction });
 *   const novas = tabelas.recalcular(ctx, novoCusto);         // puro: antes → depois de cada tabela
 *   await tabelas.gravar(ctx, novas, { transaction, usuario, origem: 'RC' });
 * As tabelas base (sem TABELA_BASE_ID) são calculadas primeiro; as dependentes usam o preço novo da base.
 */

const num = (v) => Number(v) || 0;
const sn = (v) => String(v || '').toUpperCase() === 'S';

/** Índice financeiro (parametros.INDICE) e casas decimais do valor unitário da empresa do login. */
async function configuracao(transaction) {
	const [par] = await consultar(`SELECT INDICE FROM ${PRI()}.parametros LIMIT 1`, {}, transaction).catch(() => [{}]);
	let casas = 2;
	try {
		const { empresaDoLogin } = require('../../utils/parametros_cliente');
		const e = await empresaDoLogin();
		if (e && e.filial) {
			const [linha] = await consultar(`SELECT DECIMAL_PROD_UNIT FROM ${PRI()}.empresas WHERE FILIAL = :f`, { f: e.filial }, transaction);
			if (linha) casas = num(linha.DECIMAL_PROD_UNIT);
		}
	} catch (erro) { /* sem empresa: 2 casas */ }
	return { indice: num(par && par.INDICE), casas };
}

/**
 * Lê tudo o que o cálculo precisa de um ou mais produtos, numa leitura só por tabela do banco.
 * @param {number|number[]} produtos
 * @param {{transaction?:object}} [opcoes]
 * @returns {Promise<object|Map<number,object>>} um contexto (produto único) ou Map código → contexto
 *   contexto = { produto:{codigo,descricao,custo,ultCusto,indexado,bloqueado,ultRecalc,ultCompra}, indice, casas,
 *                linhas:[linha de prod_tabprecos + tabela], composicao:{tabela:%}, descontos:[...] }
 */
async function contexto(produtos, { transaction = null } = {}) {
	const unico = !Array.isArray(produtos);
	const codigos = [...new Set((unico ? [produtos] : produtos).map(Number).filter(Boolean))];
	const mapa = new Map();
	if (!codigos.length) return unico ? null : mapa;
	const cfg = await configuracao(transaction);
	const [prods, linhas, margens, descontos] = await Promise.all([
		consultar(`SELECT CODIGO, TRIM(DESCRICAO) DESCRICAO, CUSTO_MEDIO, ULT_CUSTO, INDEXADO, BLOQ_RECALC, ULT_RECALC, ULT_COMPRA
			FROM ${PUB()}.cad_prod WHERE CODIGO IN (:codigos)`, { codigos }, transaction),
		consultar(`SELECT pt.*, TRIM(t.DESCRICAO) TAB_DESCRICAO, t.AJUSTE_CUSTO, t.AJUSTE_DESC, COALESCE(t.TABELA_BASE_ID, 0) TABELA_BASE_ID,
				COALESCE(t.TIPO_REAJUSTE_TABELA_BASE, 'PERCENTUAL') TIPO_REAJUSTE, COALESCE(t.VALOR_REAJUSTE_TABELA_BASE, 0) VALOR_REAJUSTE,
				COALESCE(t.PERCENTUAL_REAJUSTE_TABELA_BASE, 0) PERCENTUAL_REAJUSTE, t.ATIVO TAB_ATIVO, t.PADRAO TAB_PADRAO
			FROM ${PUB()}.prod_tabprecos pt JOIN ${PUB()}.tab_precos t ON t.CODIGO = pt.TABELA
			WHERE pt.PRODUTO IN (:codigos) ORDER BY pt.PRODUTO, COALESCE(t.TABELA_BASE_ID, 0), pt.TABELA`, { codigos }, transaction),
		consultar(`SELECT mp.PRODUTO, mp.TABELA, cm.PERC perc, mp.PERCENTUAL percentual
			FROM ${PUB()}.margem_prod mp LEFT JOIN ${PUB()}.comp_margem cm ON cm.CODIGO = mp.MARGEM
			WHERE mp.PRODUTO IN (:codigos)`, { codigos }, transaction),
		consultar(`SELECT dp.CODIGO, dp.PRODUTO, dp.TABELA, dp.UNIDADE, dp.PERC, dp.VALOR, up.FATOR_VAL, TRIM(up.SIGLA) SIGLA, t.AJUSTE_DESC
			FROM ${PUB()}.descmax_prod dp
			LEFT JOIN ${PUB()}.unid_prod up ON up.PRODUTO = dp.PRODUTO AND up.ITEM = dp.UNIDADE
			LEFT JOIN ${PUB()}.tab_precos t ON t.CODIGO = dp.TABELA
			WHERE dp.PRODUTO IN (:codigos) AND dp.LIG_COD_REFERENCIA = 0`, { codigos }, transaction),
	]);
	for (const p of prods) {
		const codigo = Number(p.CODIGO);
		const composicaoPorTabela = {};
		for (const m of margens.filter((x) => Number(x.PRODUTO) === codigo)) {
			(composicaoPorTabela[m.TABELA] = composicaoPorTabela[m.TABELA] || []).push(m);
		}
		const composicao = {};
		for (const [tabela, lista] of Object.entries(composicaoPorTabela)) composicao[tabela] = calculo.composicao(lista);
		mapa.set(codigo, {
			produto: {
				codigo, descricao: p.DESCRICAO, custo: num(p.CUSTO_MEDIO), ultCusto: num(p.ULT_CUSTO), indexado: sn(p.INDEXADO),
				bloqueado: sn(p.BLOQ_RECALC), ultRecalc: p.ULT_RECALC, ultCompra: p.ULT_COMPRA,
			},
			indice: cfg.indice, casas: cfg.casas,
			linhas: linhas.filter((l) => Number(l.PRODUTO) === codigo && num(l.LIG_PROD_REFERENCIA) === 0),
			composicao,
			descontos: descontos.filter((d) => Number(d.PRODUTO) === codigo),
		});
	}
	return unico ? (mapa.get(codigos[0]) || null) : mapa;
}

const compDa = (ctx, tabela) => num(ctx.composicao[tabela]);

/**
 * Linha com os valores finais vindos da tela (Reajuste de preços): preço, LBV e LBC como calculados lá; a promoção só
 * é regravada quando mudou ou está marcada como promocional (com o LBV dela pelo custo novo). Puro.
 */
function linhaDaTela(l, m, custo, antes) {
	const comp = num(m.comp);
	const depois = {
		preco: calculo.arredondar(num(m.preco), 7), lbv: calculo.arredondar(num(m.lbv), 7), lbc: calculo.arredondar(num(m.lbc), 7),
		pe: calculo.arredondar(calculo.pontoEquilibrio(custo, comp), 2),
		promocao: m.promocao === undefined || m.promocao === null ? antes.promocao : calculo.arredondar(num(m.promocao), 7),
	};
	let promo = null;
	if (Math.abs(depois.promocao - antes.promocao) > 1e-7 || sn(l.PROMOCIONAL_MARCADO)) {
		const lbvP = calculo.lbvPeloPreco(depois.promocao, custo, comp);
		promo = { promocao: depois.promocao, lbv: lbvP, lbc: calculo.lbcPeloLbv(custo, lbvP) };
	}
	const validAntes = dataTexto(l.VALID_PROM);
	const validProm = m.validProm === undefined ? undefined : (m.validProm || '1899-12-30');
	const mudouValidade = validProm !== undefined && (dataTexto(validProm) !== validAntes);
	const percAdicionalVenda = m.margemAlterada ? comp : undefined;
	// Cadastro de produtos (precos/produto.js): regra de ajuste pelo custo médio, promoção ativa e preço mínimo da linha
	const ajusteCusto = m.ajusteCusto && m.ajusteCusto !== (l.AJUSTE_PELO_CUSTO_MEDIO || 'TABELA_PRECO') ? m.ajusteCusto : undefined;
	const promocional = m.promocional === undefined || m.promocional === sn(l.PROMOCIONAL_MARCADO) ? undefined : !!m.promocional;
	const precoMinimo = m.precoMinimo === undefined || Math.abs(num(m.precoMinimo) - num(l.PRECO_MINIMO)) < 1e-7 ? undefined : calculo.arredondar(num(m.precoMinimo), 7);
	if (promocional && !promo) {
		const lbvP = calculo.lbvPeloPreco(depois.promocao, custo, comp);
		promo = { promocao: depois.promocao, lbv: lbvP, lbc: calculo.lbcPeloLbv(custo, lbvP) };
	}
	// o ponto de equilíbrio é derivado (pode estar desatualizado no banco): sozinho não conta como alteração
	const alterou = ['preco', 'lbv', 'lbc', 'promocao'].some((c) => Math.abs(num(antes[c]) - num(depois[c])) > 1e-7)
		|| mudouValidade || (percAdicionalVenda !== undefined && Math.abs(percAdicionalVenda - num(l.PERC_MARGEM_ADICIONAL_VENDA)) > 1e-7)
		|| ajusteCusto !== undefined || promocional !== undefined || precoMinimo !== undefined;
	return { comp, depois, promo, validProm, percAdicionalVenda, ajusteCusto, promocional, precoMinimo, alterou };
}

/** Data 'AAAA-MM-DD' de um valor do banco ('' para vazia/1899/0000). */
function dataTexto(v) {
	if (!v) return '';
	const t = v instanceof Date ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}` : String(v).slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(t) && !/^(0000|1899)/.test(t) ? t : '';
}

/**
 * Recalcula os preços de todas as tabelas do produto para um custo novo (puro, não grava).
 * Regra de cada linha (calculo.regraAjuste): 'LUCRO' mantém o preço e recalcula LBV/LBC; 'PRECO' mantém o LBV e
 * recalcula o preço. Tabela dependente: calculo.aplicarTabelaBase sobre o resultado da base.
 * Promoção: recalculada só com PROMOCIONAL_MARCADO = 'S', como o desktop.
 * @param {object} ctx contexto(produto)
 * @param {number} novoCusto custo médio novo (como gravado em cad_prod: dividido pelo índice se o produto for indexado)
 * @param {{tabelas?:number[], precosManuais?:Object<number,number>, linhasManuais?:Object<number,object>}} [opcoes]
 *   tabelas: só essas; precosManuais: tabela → preço digitado;
 *   linhasManuais: tabela → valores finais já calculados pela tela (Reajuste de preços, services/precos/reajuste.js):
 *   { preco, lbv, lbc, comp, promocao?, validProm?, margemAlterada?, ajusteCusto?, promocional?, precoMinimo? } — gravados como
 *   vieram (sem recalcular pela regra); os três últimos só pelo cadastro de produtos (AJUSTE_PELO_CUSTO_MEDIO,
 *   PROMOCIONAL_MARCADO e PRECO_MINIMO da linha, como o desktop grava em InsereProdTabPreco, CadProdutos.pas:16291)
 * @returns {Array<object>} [{ codigo, tabela, descricao, regra, base, antes:{preco,lbv,lbc,pe,promocao}, depois:{...}, alterou }]
 */
function recalcular(ctx, novoCusto, { tabelas = null, precosManuais = {}, linhasManuais = {} } = {}) {
	const custo = num(novoCusto);
	const resultado = new Map();
	const casas = ctx.casas;
	const linhas = ctx.linhas.filter((l) => !tabelas || tabelas.map(Number).includes(Number(l.TABELA)));
	// Bases primeiro (ORDER BY TABELA_BASE_ID do desktop); depois as dependentes
	const ordenadas = [...linhas].sort((a, b) => (num(a.TABELA_BASE_ID) > 0) - (num(b.TABELA_BASE_ID) > 0));
	for (const l of ordenadas) {
		const tabela = Number(l.TABELA);
		const comp = compDa(ctx, tabela);
		const regra = calculo.regraAjuste(l.AJUSTE_PELO_CUSTO_MEDIO, l.AJUSTE_CUSTO);
		const antes = { preco: num(l.PRECO), lbv: num(l.LBV), lbc: num(l.LBC), pe: num(l.PONTO_EQUILIBRIO), promocao: num(l.PROMOCAO) };
		let preco;
		let lbv;
		let lbc;
		const baseId = num(l.TABELA_BASE_ID);
		const linhaManual = linhasManuais && linhasManuais[tabela] ? linhasManuais[tabela] : null;
		if (linhaManual) {
			const r = linhaDaTela(l, linhaManual, custo, antes);
			resultado.set(tabela, {
				codigo: Number(l.CODIGO), tabela, descricao: l.TAB_DESCRICAO, regra, base: baseId || null, comp: r.comp, manual: true,
				antes, depois: r.depois, promo: r.promo, linha: l, custo, validProm: r.validProm, percAdicionalVenda: r.percAdicionalVenda,
				ajusteCusto: r.ajusteCusto, promocional: r.promocional, precoMinimo: r.precoMinimo, alterou: r.alterou,
			});
			continue;
		}
		const manual = precosManuais[tabela] !== undefined && precosManuais[tabela] !== null && precosManuais[tabela] !== '';
		if (manual) {
			// "Ajustar novos valores": preço digitado; LBV e LBC acompanham o preço
			preco = calculo.corrigirArredondamento(num(precosManuais[tabela]), casas);
			lbv = calculo.lbvPeloPreco(preco, custo, comp);
			lbc = calculo.lbcPeloLbv(custo, lbv);
		} else if (baseId > 0 && (resultado.has(baseId) || ctx.linhas.some((x) => Number(x.TABELA) === baseId))) {
			const b = resultado.get(baseId) || (() => {
				const x = ctx.linhas.find((y) => Number(y.TABELA) === baseId);
				return { depois: { preco: num(x.PRECO), lbv: num(x.LBV) } };
			})();
			const r = calculo.aplicarTabelaBase({
				precoBase: b.depois.preco, lbvBase: b.depois.lbv, precoAtual: antes.preco,
				tipo: l.TIPO_REAJUSTE, valor: num(l.VALOR_REAJUSTE), percentual: num(l.PERCENTUAL_REAJUSTE), regra,
			});
			if (regra === 'LUCRO') {
				preco = r.preco;
				lbv = r.lbv;
				lbc = calculo.lbcPeloLbv(custo, lbv);
			} else {
				preco = calculo.corrigirArredondamento(r.preco, casas);
				lbv = antes.lbv;
				lbc = antes.lbc;
			}
		} else if (regra === 'LUCRO') {
			preco = antes.preco;
			lbv = calculo.lbvPeloPreco(preco, custo, comp);
			lbc = calculo.lbcPeloLbv(custo, lbv);
		} else {
			// Sem margem adicional ligada ao produto, o desktop usa o percentual adicional gravado na linha
			const adicional = comp || num(l.PERC_MARGEM_ADICIONAL_VENDA);
			lbv = antes.lbv;
			preco = calculo.corrigirArredondamento(calculo.precoPelaMargem(custo, lbv, adicional), casas);
			lbc = calculo.lbcPeloLbv(custo, lbv);
		}

		// Promoção (só com o promocional marcado)
		let promo = null;
		if (sn(l.PROMOCIONAL_MARCADO)) {
			if (regra === 'LUCRO' || manual) {
				const lbvP = calculo.lbvPeloPreco(num(l.PROMOCAO), custo, comp);
				promo = { promocao: num(l.PROMOCAO), lbv: lbvP, lbc: calculo.lbcPeloLbv(custo, lbvP) };
			} else {
				const adicionalP = comp || num(l.PERC_MARGEM_ADICIONAL_VENDA_PROMOCAO);
				const lbvP = num(l.PERC_LBV_PROMOCAO);
				promo = { promocao: calculo.corrigirArredondamento(calculo.precoPelaMargem(custo, lbvP, adicionalP), casas), lbv: lbvP, lbc: num(l.PERC_LBC_PROMOCAO) };
			}
		}

		const pe = calculo.pontoEquilibrio(custo, comp);
		const depois = {
			preco: calculo.arredondar(preco, 7), lbv: calculo.arredondar(lbv, 7), lbc: calculo.arredondar(lbc, 7), pe: calculo.arredondar(pe, 2),
			promocao: promo ? calculo.arredondar(promo.promocao, 7) : antes.promocao,
		};
		resultado.set(tabela, {
			codigo: Number(l.CODIGO), tabela, descricao: l.TAB_DESCRICAO, regra, base: baseId || null, comp, manual,
			antes, depois, promo, linha: l, custo,
			alterou: ['preco', 'lbv', 'lbc', 'pe', 'promocao'].some((c) => Math.abs(num(antes[c]) - num(depois[c])) > 1e-7),
		});
	}
	return [...resultado.values()];
}

/**
 * Separa as linhas em que o recálculo zeraria um preço que existe (margem de 100 % ou mais numa tabela que ajusta o
 * preço): elas ficam como estão. O desktop grava zero; aqui a compra não apaga preço de venda. Puro.
 * @returns {{gravar:Array<object>, mantidas:Array<object>}}
 */
function semZerarPreco(novas) {
	const zera = (n) => n.antes.preco > 0 && !(n.depois.preco > 0);
	return { gravar: novas.filter((n) => !zera(n)), mantidas: novas.filter(zera) };
}

/** Atualiza os descontos máximos (descmax_prod) do produto nas tabelas informadas, pelo preço já gravado. */
async function atualizarDescontos(ctx, precosPorTabela, transaction) {
	const destino = ctx.alvo === 'grade' ? 'descmax_grade' : 'descmax_prod';
	for (const d of ctx.descontos) {
		const preco = precosPorTabela[d.TABELA];
		if (preco === undefined) continue;
		const novo = calculo.descontoMaximo({ preco, fatorVal: d.FATOR_VAL, perc: d.PERC, valor: d.VALOR, ajuste: d.AJUSTE_DESC });
		if (Math.abs(novo.perc - num(d.PERC)) > 0.001 || Math.abs(novo.valor - num(d.VALOR)) > 0.000001) {
			await executar(`UPDATE ${PUB()}.${destino} SET PERC = :perc, VALOR = :valor WHERE CODIGO = :codigo`, { perc: novo.perc, valor: novo.valor, codigo: d.CODIGO }, transaction);
		}
	}
}

/**
 * Grava uma linha no log de preços do desktop (xlog.log_prod), com os valores já gravados.
 * Origem: RC = recálculo (desbloqueio), RA = reajuste de preços, P = produto, CP = composição, FE = nota de entrada, PR = produção.
 */
async function registrarLog({ produto, tabela, origem, chave = 0, usuario = 0, custo, ultCusto, preco, comp, lbv, promocao, validProm, indice }, transaction) {
	const { data, hora } = agora();
	await inserir(`INSERT INTO ${XLOG()}.log_prod (DATA, HORA, PRODUTO, TABELA, USUARIO, CHAVE_ORIGEM, ORIGEM, CUSTO_MEDIO, ULT_CUSTO, PRECO, COMP_MARGEM, LBV, PROMOCAO, VALID_PROM, INDICE)
		VALUES (:data, :hora, :produto, :tabela, :usuario, :chave, :origem, :custo, :ultCusto, :preco, :comp, :lbv, :promocao, :validProm, :indice)`, {
		data, hora, produto, tabela, usuario: Number(usuario) || 0, chave: Number(chave) || 0, origem,
		custo: calculo.arredondar(custo, 7), ultCusto: calculo.arredondar(ultCusto, 7), preco: calculo.arredondar(preco, 7),
		comp: calculo.arredondar(comp, 3), lbv: Math.max(-9999999, Math.min(9999999, calculo.arredondar(lbv, 3))),
		promocao: calculo.arredondar(promocao, 7), validProm: validProm || '0000-00-00', indice: calculo.arredondar(indice, 7),
	}, transaction);
}

/**
 * Grava o resultado de recalcular() em prod_tabprecos, atualiza os descontos máximos, grava o log_prod de cada
 * tabela e chama o ponto de extensão das integrações.
 * @param {object} ctx contexto do produto (o custo do log é o `custo` de cada resultado)
 * @param {Array<object>} novas resultado de recalcular()
 * @param {{transaction:object, usuario?:number, origem:string, chave?:number, somenteAlteradas?:boolean, ultCusto?:number}} opcoes
 * @returns {Promise<number>} tabelas gravadas
 */
async function gravar(ctx, novas, { transaction, usuario = 0, origem, chave = 0, somenteAlteradas = false, ultCusto } = {}) {
	if (!transaction) throw new Error('services/precos/tabelas.gravar: informe a transação.');
	// Contexto de grade (services/precos/grade.js): grava em grade_tabprecos, sem log_prod (o log é por produto)
	const grade = ctx.alvo === 'grade';
	const destino = grade ? 'grade_tabprecos' : 'prod_tabprecos';
	const temPromo = (await colunas(PUB(), destino, transaction)).has('PROMOCIONAL_MARCADO');
	const precos = {};
	let gravadas = 0;
	for (const n of novas) {
		if (somenteAlteradas && !n.alterou) continue;
		const l = n.linha;
		const novaMargem = n.percAdicionalVenda !== undefined;
		const percVenda = novaMargem ? num(n.percAdicionalVenda) : num(l.PERC_MARGEM_ADICIONAL_VENDA);
		const percCusto = novaMargem ? calculo.lbcPeloLbv(n.custo, percVenda) : num(l.PERC_MARGEM_ADICIONAL_CUSTO);
		const d = calculo.derivados({
			preco: n.depois.preco, custo: n.custo, lbv: n.depois.lbv, lbc: n.depois.lbc,
			percAdicionalVenda: percVenda, percAdicionalCusto: percCusto,
		});
		const valores = {
			codigo: n.codigo, lbv: n.depois.lbv, preco: n.depois.preco, lbc: n.depois.lbc, pe: n.depois.pe,
			ptc: calculo.arredondar(d.percTotalCusto, 7), ptv: calculo.arredondar(d.percTotalVenda, 7),
			vma: calculo.arredondar(d.valorMargemAdicional, 2), vl: calculo.arredondar(d.valorLucro, 2), vml: calculo.arredondar(d.valorMargemLucro, 2),
		};
		let promoSql = '';
		if (n.promo && temPromo) {
			const dp = calculo.derivados({
				preco: n.promo.promocao, custo: n.custo, lbv: n.promo.lbv, lbc: n.promo.lbc,
				percAdicionalVenda: num(l.PERC_MARGEM_ADICIONAL_VENDA_PROMOCAO), percAdicionalCusto: num(l.PERC_MARGEM_ADICIONAL_CUSTO_PROMOCAO),
			});
			promoSql = `, PROMOCAO = :promo, PERC_LBV_PROMOCAO = :plbv, PERC_LBC_PROMOCAO = :plbc, PONTO_EQUILIBRIO_PROMOCAO = :ppe,
				PERC_MARGEMLUCRO_TOTAL_CUSTO_PROMOCAO = :pptc, PERC_MARGEMLUCRO_TOTAL_VENDA_PROMOCAO = :pptv,
				VALOR_TOTAL_MARGEM_ADICIONAL_PROMOCAO = :pvma, VALOR_TOTAL_LUCRO_PROMOCAO = :pvl, VALOR_TOTAL_MAGEMLUCRO_PROMOCAO = :pvml`;
			Object.assign(valores, {
				promo: calculo.arredondar(n.promo.promocao, 7), plbv: calculo.arredondar(n.promo.lbv, 7), plbc: calculo.arredondar(n.promo.lbc, 7),
				ppe: calculo.arredondar(calculo.pontoEquilibrio(n.custo, n.comp), 2), pptc: calculo.arredondar(dp.percTotalCusto, 7),
				pptv: calculo.arredondar(dp.percTotalVenda, 7), pvma: calculo.arredondar(dp.valorMargemAdicional, 2),
				pvl: calculo.arredondar(dp.valorLucro, 2), pvml: calculo.arredondar(dp.valorMargemLucro, 2),
			});
		}
		let extraSql = '';
		if (n.validProm !== undefined) { extraSql += ', VALID_PROM = :vp'; valores.vp = n.validProm || '1899-12-30'; }
		if (n.ajusteCusto !== undefined) { extraSql += ', AJUSTE_PELO_CUSTO_MEDIO = :acm'; valores.acm = n.ajusteCusto; }
		if (n.promocional !== undefined && temPromo) { extraSql += ', PROMOCIONAL_MARCADO = :pm'; valores.pm = n.promocional ? 'S' : 'N'; }
		if (n.precoMinimo !== undefined) { extraSql += ', PRECO_MINIMO = :pmin'; valores.pmin = n.precoMinimo; }
		if (novaMargem) {
			extraSql += ', PERC_MARGEM_ADICIONAL_VENDA = :pav, PERC_MARGEM_ADICIONAL_CUSTO = :pac';
			valores.pav = calculo.arredondar(percVenda, 7);
			valores.pac = calculo.arredondar(percCusto, 2);
		}
		await executar(`UPDATE ${PUB()}.${destino} SET LBV = :lbv, PRECO = :preco, LBC = :lbc, PONTO_EQUILIBRIO = :pe,
				PERC_MARGEMLUCRO_TOTAL_CUSTO = :ptc, PERC_MARGEMLUCRO_TOTAL_VENDA = :ptv, VALOR_TOTAL_MARGEM_ADICIONAL = :vma,
				VALOR_TOTAL_LUCRO = :vl, VALOR_TOTAL_MAGEMLUCRO = :vml${promoSql}${extraSql}
			WHERE CODIGO = :codigo`, valores, transaction);
		precos[n.tabela] = n.depois.preco;
		gravadas++;
		if (grade) continue;
		await registrarLog({
			produto: ctx.produto.codigo, tabela: n.tabela, origem, chave, usuario, custo: n.custo,
			ultCusto: ultCusto !== undefined ? ultCusto : ctx.produto.ultCusto, preco: n.depois.preco, comp: n.comp,
			lbv: n.depois.lbv, promocao: n.promo ? n.promo.promocao : n.antes.promocao,
			validProm: n.validProm !== undefined ? (n.validProm || '1899-12-30') : l.VALID_PROM, indice: ctx.indice,
		}, transaction);
	}
	await atualizarDescontos(ctx, precos, transaction);
	if (gravadas) await extensoes.aoGravarPreco({ [grade ? 'grade' : 'produto']: ctx.produto.codigo, tabelas: Object.keys(precos).map(Number), origem, transaction });
	return gravadas;
}

/* ------------------------------------------------------------------ demais gravações de preço (cadastros) */

/**
 * Preço digitado de um produto numa tabela (cadastro de produtos, tabela de preços antiga):
 * grava preço, promoção e validade; LBV, LBC, ponto de equilíbrio e descontos máximos acompanham o preço.
 * Cria a linha se ainda não existir (com a unidade de venda informada). Log_prod com a origem 'P'.
 * @param {{produto:number, tabela:number, preco:number, promocao?:number, validProm?:string, unidProd?:number|null, criarSeZerado?:boolean,
 *          promocional?:boolean}} d promocional: marca/desmarca a promoção ativa (PROMOCIONAL_MARCADO; omitido mantém)
 * @param {{transaction:object, usuario?:number, origem?:string}} opcoes
 * @returns {Promise<'alterado'|'incluido'|'ignorado'>}
 */
async function gravarPrecoManual(d, { transaction, usuario = 0, origem = 'P' } = {}) {
	const produto = Number(d.produto);
	const tabela = Number(d.tabela);
	const ctx = await contexto(produto, { transaction });
	if (!ctx) return 'ignorado';
	const linha = ctx.linhas.find((l) => Number(l.TABELA) === tabela);
	const preco = num(d.preco);
	const promocao = num(d.promocao);
	const validProm = d.validProm || '1899-12-30';
	if (!linha) {
		if (!(preco > 0 || promocao > 0 || d.criarSeZerado)) return 'ignorado';
		const comp = compDa(ctx, tabela);
		const lbv = calculo.lbvPeloPreco(preco, ctx.produto.custo, comp);
		const pm = (await colunas(PUB(), 'prod_tabprecos', transaction)).has('PROMOCIONAL_MARCADO') ? ['PROMOCIONAL_MARCADO', ':pm'] : ['', ''];
		await inserir(`INSERT INTO ${PUB()}.prod_tabprecos (TABELA, PRODUTO, PRECO, PROMOCAO, VALID_PROM, UNID_PROD, LBV, LBC, PONTO_EQUILIBRIO${pm[0] ? `, ${pm[0]}` : ''})
			VALUES (:tabela, :produto, :preco, :promocao, :validProm, :unid, :lbv, :lbc, :pe${pm[1] ? `, ${pm[1]}` : ''})`, {
			tabela, produto, preco: calculo.arredondar(preco, 7), promocao: calculo.arredondar(promocao, 7), validProm, unid: d.unidProd || null,
			pm: d.promocional ? 'S' : 'N',
			lbv: calculo.arredondar(preco ? lbv : 0, 7), lbc: calculo.arredondar(preco ? calculo.lbcPeloLbv(ctx.produto.custo, lbv) : 0, 7),
			pe: calculo.arredondar(calculo.pontoEquilibrio(ctx.produto.custo, comp), 2),
		}, transaction);
		await registrarLog({ produto, tabela, origem, usuario, custo: ctx.produto.custo, ultCusto: ctx.produto.ultCusto, preco, comp, lbv, promocao, validProm, indice: ctx.indice }, transaction);
		await extensoes.aoGravarPreco({ produto, tabelas: [tabela], origem, transaction });
		return 'incluido';
	}
	const mudouPreco = Math.abs(num(linha.PRECO) - preco) > 1e-7;
	if (mudouPreco) {
		const novas = recalcular(ctx, ctx.produto.custo, { tabelas: [tabela], precosManuais: { [tabela]: preco } });
		// o preço digitado vale como está (sem o arredondamento de casas da empresa)
		novas[0].depois.preco = calculo.arredondar(preco, 7);
		await gravar(ctx, novas, { transaction, usuario, origem });
	}
	// Promoção informada no cadastro de produtos: marca a linha como promocional (PROMOCIONAL_MARCADO), sem o que as vendas
	// do desktop (NF.pas) não aplicam o preço promocional; d.promocional false desmarca
	const marcar = d.promocional === undefined || !(await colunas(PUB(), 'prod_tabprecos', transaction)).has('PROMOCIONAL_MARCADO') ? '' : ', PROMOCIONAL_MARCADO = :pm';
	await executar(`UPDATE ${PUB()}.prod_tabprecos SET PROMOCAO = :promocao, VALID_PROM = :validProm${marcar} WHERE CODIGO = :codigo`,
		{ promocao: calculo.arredondar(promocao, 7), validProm, codigo: linha.CODIGO, pm: d.promocional ? 'S' : 'N' }, transaction);
	return 'alterado';
}

/**
 * Linhas de uma tabela de preços nova: todos os produtos com preço e LBV zerados e o desconto máximo zerado na
 * unidade 1 (como o desktop ao incluir a tabela; os preços são preenchidos no cadastro do produto ou no reajuste).
 */
async function criarLinhasTabela(tabela, { transaction } = {}) {
	await executar(`INSERT INTO ${PUB()}.prod_tabprecos (TABELA, PRODUTO, LBV, PRECO, PROMOCAO, VALID_PROM)
		SELECT DISTINCT :tabela, A.CODIGO, 0, 0, 0, '0000-00-00' FROM ${PUB()}.cad_prod A`, { tabela }, transaction);
	await executar(`INSERT INTO ${PUB()}.descmax_prod (TABELA, PRODUTO, UNIDADE, PERC, VALOR)
		SELECT DISTINCT :tabela, A.CODIGO, 1, 0, 0 FROM ${PUB()}.cad_prod A`, { tabela }, transaction);
}

/** Copia as linhas de preço e os descontos máximos de uma tabela para outra (duplicar tabela). */
async function duplicarTabela(origem, destino, { colunasPreco, colunasDesconto = [], transaction } = {}) {
	const seguras = (lista) => lista.filter((c) => /^[A-Z_0-9]+$/.test(c));
	const cp = seguras(colunasPreco);
	await executar(`INSERT INTO ${PUB()}.prod_tabprecos (TABELA, ${cp.join(', ')}) SELECT :destino, ${cp.join(', ')} FROM ${PUB()}.prod_tabprecos WHERE TABELA = :origem`,
		{ origem, destino }, transaction);
	const cd = seguras(colunasDesconto);
	if (cd.length) {
		await executar(`INSERT IGNORE INTO ${PUB()}.descmax_prod (TABELA, ${cd.join(', ')}) SELECT :destino, ${cd.join(', ')} FROM ${PUB()}.descmax_prod WHERE TABELA = :origem`,
			{ origem, destino }, transaction);
	}
}

/** Tabelas de preço ligadas a uma tabela (tab_precos.CODIGO) que só este serviço apaga. */
const VINCULOS_TABELA = [['prod_tabprecos', 'TABELA'], ['descmax_prod', 'TABELA'], ['grade_tabprecos', 'TABELA'], ['descmax_grade', 'TABELA'], ['margem_prod', 'TABELA'], ['margem_grade', 'TABELA']];

/** Apaga os preços, descontos e margens de uma tabela que está sendo excluída (só as tabelas existentes no banco). */
async function excluirVinculosTabela(tabelasExcluidas, { transaction } = {}) {
	const codigos = [].concat(tabelasExcluidas).map(Number).filter(Boolean);
	if (!codigos.length) return;
	for (const [nome, coluna] of VINCULOS_TABELA) {
		await executar(`DELETE FROM ${PUB()}.${nome} WHERE ${coluna} IN (:codigos)`, { codigos }, transaction);
	}
}

/** Apaga os preços de produtos que estão sendo excluídos (prod_tabprecos, descmax_prod e margem_prod). */
async function excluirPrecosProduto(produtos, { transaction } = {}) {
	const codigos = [].concat(produtos).map(Number).filter(Boolean);
	if (!codigos.length) return;
	for (const nome of ['prod_tabprecos', 'descmax_prod', 'margem_prod']) {
		await executar(`DELETE FROM ${PUB()}.${nome} WHERE PRODUTO IN (:codigos)`, { codigos }, transaction);
	}
}

/**
 * Duplicar produto: copia as linhas de preço, desconto máximo e margem do produto de origem para o novo.
 * `unidade(coluna)` devolve a expressão SQL que troca o código da unidade antiga pela nova (ou a própria coluna).
 */
async function duplicarPrecosProduto(origem, novo, { transaction, unidade = (c) => c } = {}) {
	for (const nome of ['prod_tabprecos', 'margem_prod', 'descmax_prod']) {
		const todas = [...(await colunas(PUB(), nome, transaction))];
		const cols = todas.filter((c) => !['CODIGO', 'PRODUTO', 'SINCRONIZADO', 'DATA_ULTIMA_ATUALIZACAO'].includes(c));
		await executar(`INSERT INTO ${PUB()}.${nome} (PRODUTO, ${cols.join(', ')})
			SELECT :novo, ${cols.map((c) => (c === 'UNID_PROD' ? unidade('UNID_PROD') : c)).join(', ')} FROM ${PUB()}.${nome} WHERE PRODUTO = :origem`,
		{ origem, novo }, transaction);
	}
}

/** Unidade removida do produto: as linhas de preço que apontavam para ela ficam sem unidade. */
async function desvincularUnidade(idUnidade, { transaction } = {}) {
	await executar(`UPDATE ${PUB()}.prod_tabprecos SET UNID_PROD = NULL WHERE UNID_PROD = :id`, { id: idUnidade }, transaction);
}

/**
 * Preço e promoção de uma grade numa tabela (grade_tabprecos). Cria a linha quando há preço ou a tabela é a padrão.
 * @returns {Promise<'alterado'|'incluido'|'ignorado'>}
 */
async function gravarPrecoGrade({ grade, tabela, preco, promocao, validProm, codigo = null, criar = false }, { transaction } = {}) {
	const valores = { grade, tabela, preco: calculo.arredondar(preco, 7), promocao: calculo.arredondar(promocao, 7), valid_prom: validProm || '1899-12-30' };
	if (codigo) {
		await executar(`UPDATE ${PUB()}.grade_tabprecos SET PRECO = :preco, PROMOCAO = :promocao, VALID_PROM = :valid_prom WHERE CODIGO = :codigo`, { ...valores, codigo }, transaction);
		await extensoes.aoGravarPreco({ grade, tabelas: [Number(tabela)], origem: 'G', transaction });
		return 'alterado';
	}
	if (!criar) return 'ignorado';
	await inserir(`INSERT INTO ${PUB()}.grade_tabprecos (TABELA, GRADE, PRECO, PROMOCAO, VALID_PROM) VALUES (:tabela, :grade, :preco, :promocao, :valid_prom)`, valores, transaction);
	await extensoes.aoGravarPreco({ grade, tabelas: [Number(tabela)], origem: 'G', transaction });
	return 'incluido';
}

/** Apaga os preços, os descontos máximos e as margens de uma grade excluída. */
async function excluirPrecosGrade(grade, { transaction } = {}) {
	await executar(`DELETE FROM ${PUB()}.grade_tabprecos WHERE GRADE = :grade`, { grade }, transaction);
	await executar(`DELETE FROM ${PUB()}.descmax_grade WHERE GRADE = :grade`, { grade }, transaction);
	await executar(`DELETE FROM ${PUB()}.margem_grade WHERE GRADE = :grade`, { grade }, transaction);
}

/**
 * Linhas de tabela vindas do endpoint antigo de tabela de preços (PUT /tabela_preco com `produtos`):
 * cada linha { codigo?, produto, preco, promocao?, valid_prom? } passa por gravarPrecoManual.
 */
async function gravarLinhasTabela(tabela, linhas, { transaction, usuario = 0 } = {}) {
	for (const l of linhas || []) {
		let produto = Number(l.produto || l.produto_id) || 0;
		if (!produto && l.codigo) {
			const [x] = await consultar(`SELECT PRODUTO FROM ${PUB()}.prod_tabprecos WHERE CODIGO = :c`, { c: l.codigo }, transaction);
			produto = x ? Number(x.PRODUTO) : 0;
		}
		if (!produto) continue;
		await gravarPrecoManual({ produto, tabela, preco: l.preco, promocao: l.promocao, validProm: l.valid_prom, criarSeZerado: true }, { transaction, usuario });
	}
}

/**
 * Desconto máximo digitado para uma unidade do produto numa tabela (Reajuste de preços): grava percentual e valor como
 * vieram (o valor é o da unidade: preço × FATOR_VAL × percentual). Cria a linha se a unidade ainda não tiver.
 * Correção em relação ao desktop (ReajustePrecos.pas:839-845): lá o mesmo percentual e o mesmo VALOR iam para todas
 * as unidades do produto (a caixa com 12 ficava com o desconto em reais da unidade); aqui só a unidade editada muda e as
 * outras seguem a regra da tabela pelo preço novo (atualizarDescontos).
 * @returns {Promise<'alterado'|'incluido'>}
 */
async function gravarDescontoMaximo({ produto, tabela, unidade, perc, valor }, { transaction } = {}) {
	const repl = {
		produto: Number(produto), tabela: Number(tabela), unidade: Number(unidade) || 1,
		perc: calculo.arredondar(Math.max(0, Math.min(100, num(perc))), 2), valor: calculo.arredondar(Math.max(0, num(valor)), 5),
	};
	const afetadas = await executar(`UPDATE ${PUB()}.descmax_prod SET PERC = :perc, VALOR = :valor
		WHERE PRODUTO = :produto AND TABELA = :tabela AND UNIDADE = :unidade AND LIG_COD_REFERENCIA = 0`, repl, transaction);
	if (afetadas) return 'alterado';
	const [existe] = await consultar(`SELECT CODIGO FROM ${PUB()}.descmax_prod WHERE PRODUTO = :produto AND TABELA = :tabela AND UNIDADE = :unidade AND LIG_COD_REFERENCIA = 0`, repl, transaction);
	if (existe) return 'alterado';
	await inserir(`INSERT INTO ${PUB()}.descmax_prod (PRODUTO, TABELA, UNIDADE, PERC, VALOR) VALUES (:produto, :tabela, :unidade, :perc, :valor)`, repl, transaction);
	return 'incluido';
}

/**
 * Troca as margens adicionais do produto NUMA tabela (margem_prod): apaga as da tabela e grava as escolhidas, com o
 * percentual da margem (comp_margem.PERC; PERCENTUAL próprio vazio).
 * Correção em relação ao desktop (ReajustePrecos.pas:2694, GravaMargensAdicionaisSelecionadas): lá o DELETE não
 * filtrava a tabela e as margens do produto em TODAS as tabelas eram apagadas, sendo regravadas só na tabela do reajuste.
 * @param {{produto:number, tabela:number, margens:number[]}} d
 */
async function trocarMargensProduto({ produto, tabela, margens }, { transaction } = {}) {
	const repl = { produto: Number(produto), tabela: Number(tabela) };
	await executar(`DELETE FROM ${PUB()}.margem_prod WHERE PRODUTO = :produto AND TABELA = :tabela`, repl, transaction);
	const codigos = [...new Set([].concat(margens || []).map(Number).filter(Boolean))];
	if (!codigos.length) return 0;
	await executar(`INSERT INTO ${PUB()}.margem_prod (MARGEM, PRODUTO, TABELA, PROMOCAO)
		SELECT CODIGO, :produto, :tabela, 'N' FROM ${PUB()}.comp_margem WHERE CODIGO IN (:codigos)`, { ...repl, codigos }, transaction);
	return codigos.length;
}

module.exports = {
	gravarDescontoMaximo, trocarMargensProduto, dataTexto,
	contexto, recalcular, semZerarPreco, gravar, registrarLog, atualizarDescontos, configuracao,
	gravarPrecoManual, criarLinhasTabela, duplicarTabela, excluirVinculosTabela, excluirPrecosProduto,
	duplicarPrecosProduto, desvincularUnidade, gravarPrecoGrade, excluirPrecosGrade, gravarLinhasTabela, VINCULOS_TABELA,
};
