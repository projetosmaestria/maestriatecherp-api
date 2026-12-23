const calculo = require('./calculo');
const tabelas = require('./tabelas');
const extensoes = require('./extensoes');
const { PUB, PRI, XLOG, consultar, executar, inserir, agora } = require('./banco');

/*
 * Custo do produto (cad_prod: CUSTO_MEDIO, ULT_CUSTO, ULT_RECALC, BLOQ_RECALC) e o histórico do custo
 * (principal.historico_custo_produto). É o ÚNICO lugar da API que grava esses campos (ver api/CLAUDE.md, "Preços").
 *
 * novoCustoPelaUltimaCompra(produto): regra completa da transação da última compra, como
 * TCAD.RecalcCustoMedioProd (DADOS.pas:13851-14397), e não a simplificada do CalcAuto (RecalcPrecos.pas:118):
 *   - última compra: mvto_produtos TIPO 'F', não cancelada, transação de entrada com CUSTO <> 'N' (itens do mesmo
 *     produto na nota somados, como o "group by CHAVE_MVTO" do desktop);
 *   - custo líquido = unitário (÷ PERC_PROD_MANIP × 100) − desconto proporcional (3 casas); 6 casas;
 *   - CUSTO da transação: A/E/I/N/P calcula; E/I/P somam IPI, ICMS-ST (mvto_tributos ou cálculo) e ICMS recolhido;
 *     E/P subtraem ICMS (regime normal, com diferimento), PIS e COFINS; com CUSTO 'P' cada parcela só entra com o
 *     campo CUSTO_SUBTRAIR_* / CUSTO_SOMAR_* = 'S'; frete, seguro e outras despesas (da nota e das notas que a
 *     referenciam, fatur_refer) e DIFAL por unidade;
 *   - ATUAL_CUSTO 'M' = média ponderada pelo estoque antes da compra; senão o custo de aquisição;
 *   - produto indexado: divide pelo índice (parametros.INDICE);
 *   - CUSTO 'M' (manual) e 'L': o desktop não calcula — o novo custo é o atual (ajuste manual na tela).
 * Custo anterior à compra: o do log de preços antes da data/hora da compra (RecalcPrecos.pas:163), senão o do cadastro.
 */

const num = (v) => Number(v) || 0;
const sn = (v) => String(v || '').toUpperCase() === 'S';

/** Última compra do produto com os dados da transação e da empresa. */
async function ultimaCompra(produto, { transaction = null } = {}) {
	const [m] = await consultar(`
		SELECT M.CHAVE_MVTO chave, MAX(M.DATA_MVTO) data, MAX(M.HORA_MVTO) hora, GROUP_CONCAT(M.ITEM) itens, COUNT(M.ITEM) registros,
			SUM(M.QUANTIDADE) quantidade, SUM(M.VALOR_UNITARIO) unitario, SUM(M.VALOR_DESCONTO) desconto,
			SUM(COALESCE(M.VALOR_DIFAL, 0)) difal, SUM(M.FRETE) frete, SUM(M.SEGURO) seguro, SUM(M.OUTRAS_DESP) outras,
			MAX(M.TIPO_TRIBUT_IPI) tipo_ipi, MAX(M.ALIQ_VAL_IPI) aliq_ipi, MAX(M.CST) cst, MAX(M.ALIQ_ICMS) aliq_icms,
			MAX(M.INCI_ICMS) inci_icms, MAX(M.REC_ICMS) rec_icms, MAX(M.DIFER) difer, MAX(M.ALIQ_SUBST) aliq_subst,
			MAX(M.INCID_SUBST) incid_subst, MAX(M.PAUTA_SUBST) pauta_subst, MAX(M.MARG_SUBST) marg_subst,
			MAX(M.ALIQ_SUBTR) aliq_subtr, MAX(M.INCID_SUBTR) incid_subtr, MAX(M.APLIC_MVA) aplic_mva,
			MAX(M.ALIQ_COFINS) aliq_cofins, MAX(M.ALIQ_PIS) aliq_pis,
			MAX(N.NUMERO_NF) numero_nf, MAX(N.SERIE) serie, MAX(N.CLI_FOR) cli_for, MAX(N.CODIGO_CLI_FOR) fornecedor_id,
			MAX(N.PERC_PROD_MANIP) perc_manip, MAX(N.FILIAL) filial, MAX(N.TRANSACAO) transacao_id,
			MAX(T.NOME) transacao, MAX(T.CUSTO) custo, MAX(T.ATUAL_CUSTO) atual_custo, MAX(T.BLOQ_PROD) bloq_prod,
			MAX(T.CUSTO_SUBTRAIR_COFINS) s_cofins, MAX(T.CUSTO_SUBTRAIR_PIS) s_pis, MAX(T.CUSTO_SUBTRAIR_ICMS) s_icms,
			MAX(T.CUSTO_SOMAR_ICMS_RECOLHIDO) s_recol, MAX(T.CUSTO_SOMAR_ICMS_ST) s_st, MAX(T.CUSTO_SOMAR_IPI) s_ipi,
			MAX(T.CUSTO_SOMAR_OUTRAS_DESPESAS) s_outras, MAX(T.CUSTO_SOMAR_FRETE) s_frete, MAX(T.CUSTO_SOMAR_SEGURO) s_seguro,
			MAX(T.CUSTO_SOMAR_DIFAL) s_difal,
			MAX(COALESCE(E.TIPO_DESC_TRIBUT, 'I')) tipo_desc_tribut, MAX(COALESCE(E.REGIME_TRIBUT, 'N')) regime_tribut
		  FROM ${PRI()}.mvto_produtos M
		  JOIN ${PRI()}.cad_nf N ON N.CODIGO = M.CHAVE_MVTO
		  JOIN ${PRI()}.transacoes T ON T.CODIGO = N.TRANSACAO AND T.FILIAL = N.FILIAL
		  LEFT JOIN ${PRI()}.empresas E ON E.FILIAL = N.FILIAL
		 WHERE M.PRODUTO = :produto AND M.TIPO = 'F' AND M.CANCELADA = 'N' AND T.CUSTO <> 'N' AND COALESCE(T.ENT_SAI, M.ENT_SAI) = 'E'
		 GROUP BY M.CHAVE_MVTO ORDER BY M.CHAVE_MVTO DESC LIMIT 1`, { produto }, transaction);
	if (!m) return null;
	if (m.cli_for === 'F' && m.fornecedor_id) {
		const [f] = await consultar(`SELECT TRIM(COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL)) nome FROM ${PUB()}.cad_forn WHERE CODIGO = :c`, { c: m.fornecedor_id }, transaction).catch(() => []);
		m.fornecedor = f ? f.nome : '';
	} else m.fornecedor = '';
	return m;
}

/** Frete, seguro e outras despesas das notas que referenciam a compra, rateados para o item (DespProdFatur, DADOS.pas:13706). */
async function despesasReferenciadas(chave, itens, transaction) {
	const total = { frete: 0, seguro: 0, outras: 0 };
	const refs = await consultar(`SELECT FR.REFERENCIADOR r, N.VALOR_FRETE frete, N.VALOR_SEGURO seguro, N.VALOR_OUTRAS_DESPESAS outras
		FROM ${PRI()}.fatur_refer FR JOIN ${PRI()}.cad_nf N ON N.CODIGO = FR.REFERENCIADOR WHERE N.CANCELADA = 'N' AND FR.REFERENCIADO = :chave`, { chave }, transaction);
	if (!refs.length) return total;
	for (const item of itens) {
		const [v] = await consultar(`SELECT (MP.TOTAL - MP.VALOR_DESCONTO) prod, (N.TOTAL_PRODUTOS - N.DESC_PROD) fatur
			FROM ${PRI()}.mvto_produtos MP JOIN ${PRI()}.cad_nf N ON N.CODIGO = MP.CHAVE_MVTO WHERE MP.CHAVE_MVTO = :chave AND MP.ITEM = :item`, { chave, item }, transaction);
		if (!v || !(num(v.fatur) > 0)) continue;
		for (const r of refs) {
			const [t] = await consultar(`SELECT SUM(N.TOTAL_PRODUTOS - N.DESC_PROD) total FROM ${PRI()}.fatur_refer FR JOIN ${PRI()}.cad_nf N ON N.CODIGO = FR.REFERENCIADO
				WHERE N.CANCELADA = 'N' AND FR.REFERENCIADOR = :r`, { r: r.r }, transaction);
			const prop = t && num(t.total) > 0 ? num(v.fatur) / num(t.total) : 0;
			for (const c of ['frete', 'seguro', 'outras']) total[c] += num(v.prod) * ((num(r[c]) * prop) / num(v.fatur));
		}
	}
	return total;
}

/** Estoque do produto antes de um momento (PosicaoEstoqueAtual, DADOS.pas:13815): saldo atual − movimentos a partir dele. */
async function estoqueAntes(produto, data, hora, transaction) {
	const [s] = await consultar(`SELECT COALESCE(SUM(ESTOQUE), 0) e FROM ${PRI()}.prod_setor WHERE PRODUTO = :produto`, { produto }, transaction);
	const [m] = await consultar(`SELECT COALESCE(SUM(IF(ENT_SAI = 'E', QUANTIDADE, 0)) - SUM(IF(ENT_SAI = 'S', QUANTIDADE, 0)), 0) t
		FROM ${PRI()}.mvto_produtos WHERE PRODUTO = :produto AND ENT_SAI <> 'X' AND CANCELADA = 'N'
		AND ((DATA_MVTO = :data AND HORA_MVTO >= :hora) OR DATA_MVTO > :data)`, { produto, data, hora }, transaction);
	return num(s.e) - num(m.t);
}

/** Custo médio antes da compra: o do log de preços antes da data/hora da compra (com o índice da época), senão o do cadastro. */
async function custoAntesDaCompra(produto, indexado, compra, custoCadastro, transaction) {
	if (!compra) return custoCadastro;
	const [l] = await consultar(`SELECT CUSTO_MEDIO, INDICE FROM ${XLOG()}.log_prod WHERE PRODUTO = :produto
		AND ((DATA = :data AND HORA < :hora) OR DATA < :data) ORDER BY DATA DESC, HORA DESC, CODIGO DESC LIMIT 1`,
	{ produto, data: compra.data, hora: compra.hora }, transaction);
	if (!l) return custoCadastro;
	return indexado ? num(l.CUSTO_MEDIO) * num(l.INDICE || 1) : num(l.CUSTO_MEDIO);
}

/**
 * Componentes do custo de aquisição de uma compra pela regra da transação (DADOS.pas:14144-14377). Puro.
 * @param {object} m linha de ultimaCompra()
 * @param {{frete:number, seguro:number, outras:number}} [refer] despesas das notas que referenciam a compra
 * @param {number} [stUnitario] ICMS-ST por unidade gravado em mvto_tributos (null = calcular)
 */
function componentesDaCompra(m, refer = { frete: 0, seguro: 0, outras: 0 }, stUnitario = null) {
	const custoT = String(m.custo || 'N').toUpperCase();
	const registros = num(m.registros) || 1;
	const qtde = num(m.quantidade) || 1;
	let unitario = num(m.unitario) / registros;
	let desconto = unitario * qtde > 0 ? unitario * (num(m.desconto) / (unitario * qtde)) : 0;
	desconto = calculo.arredondar(desconto, 3);
	let custoLiq = calculo.arredondar(unitario - desconto, 6);
	const c = { ipi: 0, st: 0, recol: 0, icms: 0, cofins: 0, pis: 0 };
	const freteQ = num(m.frete) / qtde;
	if (['E', 'I', 'P'].includes(custoT)) {
		if (m.tipo_ipi === 'A') c.ipi = ((m.tipo_desc_tribut === 'I' ? custoLiq : unitario) + freteQ) * (num(m.aliq_ipi) / 100);
		else c.ipi = freteQ * (num(m.aliq_ipi) / 100);
		const cst = String(m.cst || '');
		if (num(m.aliq_subst) > 0 && cst.substr(1, 3) !== '60' && cst.substr(1, 3) !== '500') {
			if (stUnitario !== null) c.st = stUnitario;
			else {
				const icmsProprio = (custoLiq * (num(m.incid_subtr) / 100)) * (num(m.aliq_subtr) / 100);
				let base = num(m.pauta_subst) > 0 ? num(m.pauta_subst) + c.ipi : custoLiq + c.ipi;
				const va = base * (num(m.marg_subst) / 100);
				base = m.aplic_mva === 'A' ? base + va : va;
				c.st = (base * (num(m.aliq_subst) / 100)) - icmsProprio;
			}
		}
		c.recol = (custoLiq * (num(m.inci_icms) / 100)) * (num(m.rec_icms) / 100);
	}
	if (['E', 'P'].includes(custoT)) {
		if (m.regime_tribut === 'N') c.icms = ((custoLiq * (num(m.inci_icms) / 100)) * (num(m.aliq_icms) / 100)) * ((100 - num(m.difer)) / 100);
		c.cofins = custoLiq * (num(m.aliq_cofins) / 100);
		c.pis = custoLiq * (num(m.aliq_pis) / 100);
	}
	c.outras = (refer.outras / qtde) + (num(m.outras) / qtde);
	c.frete = (refer.frete / qtde) + freteQ;
	c.seguro = (refer.seguro / qtde) + (num(m.seguro) / qtde);
	c.difal = num(m.difal) / qtde;
	// Produto manipulado: valor sobre o percentual da nota (o desktop zera sem percentual)
	unitario = num(m.perc_manip) !== 0 ? ((num(m.unitario) * 100) / num(m.perc_manip)) / registros : 0;
	desconto = unitario * qtde > 0 ? unitario * (num(m.desconto) / ((num(m.unitario) / registros) * qtde)) : 0;
	desconto = calculo.arredondar(desconto, 3);
	custoLiq = calculo.arredondar(unitario - desconto, 6);
	if (custoT === 'P') {
		if (!sn(m.s_cofins)) c.cofins = 0;
		if (!sn(m.s_pis)) c.pis = 0;
		if (!sn(m.s_icms)) c.icms = 0;
		if (!sn(m.s_recol)) c.recol = 0;
		if (!sn(m.s_st)) c.st = 0;
		if (!sn(m.s_ipi)) c.ipi = 0;
		if (!sn(m.s_outras)) c.outras = 0;
		if (!sn(m.s_frete)) c.frete = 0;
		if (!sn(m.s_seguro)) c.seguro = 0;
		if (!sn(m.s_difal)) c.difal = 0;
	}
	const aquisicao = custoLiq - c.cofins - c.pis - c.icms + c.recol + c.st + c.ipi + c.outras + c.frete + c.seguro + c.difal;
	return { unitario, desconto, custoLiq, quantidade: qtde, ...c, aquisicao };
}

/**
 * Novo custo médio do produto pela última compra (ver o comentário do arquivo).
 * custoDoCadastro: usa o custo atual do produto como custo anterior, sem procurar no log de preços (nota de entrada que
 * acabou de ser gravada: RecalcCustoMedioProd com CustoAtual = True, DADOS.pas:13916).
 * @returns {Promise<{produto:number, custoAtual:number, custoAnterior:number, novoCusto:number, manual:boolean,
 *   compra:object|null, estoque:number, componentes:object|null, variacao:number|null}>}
 */
async function novoCustoPelaUltimaCompra(produto, { transaction = null, ctx = null, indice = null, custoDoCadastro = false } = {}) {
	const c = ctx || await tabelas.contexto(produto, { transaction });
	if (!c) return null;
	const idx = indice !== null ? indice : c.indice;
	const indexado = c.produto.indexado && idx > 0;
	const custoCadastro = indexado ? c.produto.custo * idx : c.produto.custo;
	const compra = await ultimaCompra(produto, { transaction });
	const custoAnterior = custoDoCadastro ? custoCadastro : await custoAntesDaCompra(produto, indexado, compra, custoCadastro, transaction);
	let novo = c.produto.custo;
	let componentes = null;
	let estoque = 0;
	let manual = false;
	if (compra && ['A', 'E', 'I', 'N', 'P'].includes(String(compra.custo).toUpperCase())) {
		estoque = Math.max(0, await estoqueAntes(produto, compra.data, compra.hora, transaction));
		const refer = await despesasReferenciadas(compra.chave, String(compra.itens || '').split(',').map(Number).filter(Boolean), transaction);
		let st = null;
		if (num(compra.aliq_subst) > 0) {
			const itens = String(compra.itens || '').split(',').map(Number).filter(Boolean);
			const [t] = itens.length ? await consultar(`SELECT COUNT(*) n, SUM(VALOR_SUBST) v FROM ${PRI()}.mvto_tributos WHERE CHAVE_MVTO = :chave AND ITEM IN (:itens)`,
				{ chave: compra.chave, itens }, transaction).catch(() => [null]) : [null];
			if (t && num(t.n) > 0) st = num(t.v) / (num(compra.quantidade) || 1);
		}
		componentes = componentesDaCompra(compra, refer, st);
		const qtde = componentes.quantidade;
		let custo = compra.atual_custo === 'M' && (estoque + qtde) > 0
			? ((custoAnterior * estoque) + (componentes.aquisicao * qtde)) / (estoque + qtde)
			: componentes.aquisicao;
		if (indexado) custo /= idx;
		novo = calculo.arredondar(custo, 6);
	} else if (compra) {
		manual = true;
	}
	return {
		produto: c.produto.codigo, custoAtual: c.produto.custo, custoAnterior: indexado ? custoAnterior / idx : custoAnterior,
		novoCusto: novo, manual, compra, estoque, componentes,
		variacao: c.produto.custo > 0 ? ((novo - c.produto.custo) / c.produto.custo) * 100 : null,
	};
}

/**
 * Grava o custo do produto (cad_prod) — o ÚNICO ponto da API que altera CUSTO_MEDIO, ULT_CUSTO, ULT_RECALC e BLOQ_RECALC.
 * @param {{produto:number, custoMedio?:number, ultCusto?:number, ultRecalc?:string|true, bloqueado?:boolean,
 *          dataRecad?:string|true, historico?:object}} d historico: colunas de historico_custo_produto (DATA, FATURAMENTO_ID, ORDEM_PRODUCAO_ID, ...)
 * @param {{transaction:object, origem:string}} opcoes origem: 'RC', 'PR', 'CP', 'ESTORNO_OP', 'IMPORTACAO'...
 * @returns {Promise<number>} linhas afetadas
 */
async function gravarCusto(d, { transaction, origem = '' } = {}) {
	if (!transaction) throw new Error('services/precos/custo_medio.gravarCusto: informe a transação.');
	const sets = [];
	const repl = { produto: Number(d.produto) };
	if (d.custoMedio !== undefined && d.custoMedio !== null) { sets.push('CUSTO_MEDIO = :custo'); repl.custo = calculo.arredondar(d.custoMedio, 7); }
	if (d.ultCusto !== undefined && d.ultCusto !== null) { sets.push('ULT_CUSTO = :ult'); repl.ult = calculo.arredondar(d.ultCusto, 7); }
	if (d.ultRecalc) { sets.push('ULT_RECALC = :rec'); repl.rec = d.ultRecalc === true ? agora().data : d.ultRecalc; }
	if (d.bloqueado !== undefined) { sets.push('BLOQ_RECALC = :bloq'); repl.bloq = d.bloqueado ? 'S' : 'N'; }
	// Data de recadastro do produto (o reajuste de preços do desktop atualiza a cada produto reajustado)
	if (d.dataRecad) { sets.push('DATA_RECAD = :recad'); repl.recad = d.dataRecad === true ? agora().data : d.dataRecad; }
	if (!sets.length) return 0;
	const afetadas = await executar(`UPDATE ${PUB()}.cad_prod SET ${sets.join(', ')} WHERE CODIGO = :produto`, repl, transaction);
	if (d.historico) {
		const h = { PRODUTO_ID: Number(d.produto), DATA: agora().data, ...d.historico };
		const cols = Object.keys(h).filter((c) => /^[A-Z_]+$/.test(c));
		await inserir(`INSERT INTO ${PRI()}.historico_custo_produto (${cols.join(', ')}) VALUES (${cols.map((c) => `:${c}`).join(', ')})`, h, transaction);
	}
	if (d.custoMedio !== undefined && d.custoMedio !== null) await extensoes.aoGravarCusto({ produto: Number(d.produto), custo: repl.custo, origem, transaction });
	return afetadas;
}

/** Apaga uma linha do histórico do custo (estorno de quem a gravou, ex.: encerramento de OP estornado). */
async function excluirHistorico(id, { transaction } = {}) {
	return executar(`DELETE FROM ${PRI()}.historico_custo_produto WHERE ID = :id`, { id }, transaction);
}

/** Marca ou tira o bloqueio de recálculo (BLOQ_RECALC) de vários produtos. */
async function marcarBloqueio(produtos, bloqueado, { transaction } = {}) {
	const codigos = [].concat(produtos).map(Number).filter(Boolean);
	if (!codigos.length) return 0;
	return executar(`UPDATE ${PUB()}.cad_prod SET BLOQ_RECALC = :b WHERE CODIGO IN (:codigos)`, { b: bloqueado ? 'S' : 'N', codigos }, transaction);
}

/** Campos de custo de um produto novo (duplicar produto): sem última compra, sem bloqueio. */
const CUSTO_PRODUTO_NOVO = Object.freeze({ ULT_FORNECEDOR: 0, ULT_FATUR: 0, ULT_COMPRA: '1899-12-30', ULT_RECALC: '1899-12-30', BLOQ_RECALC: 'N', ULT_CUSTO: 0 });

/** Campos de custo que as rotas genéricas de produto não podem alterar (só por este serviço). */
const CAMPOS_PROTEGIDOS = ['custo_medio', 'ult_custo', 'ult_recalc', 'bloq_recalc', 'CUSTO_MEDIO', 'ULT_CUSTO', 'ULT_RECALC', 'BLOQ_RECALC'];
/** Copia o objeto sem os campos de custo (rotas genéricas de cadastro de produto). */
function semCamposDeCusto(obj) {
	const copia = { ...(obj || {}) };
	for (const c of CAMPOS_PROTEGIDOS) delete copia[c];
	return copia;
}

/**
 * Custo dos produtos compostos (com.prod / com_serv) que usam a matéria-prima, e os preços deles, em cascata.
 * Fonte: AtualizarCustoComposto (FuncoesProdutos.pas:709). Correção: o desktop somava só um grupo (indexados ou
 * não) dos subprodutos; aqui soma todos (indexados × índice). Com o parâmetro ATUALIZAR_CUSTO_MEDIO_SERVICO = 'S'
 * grava a pendência para o serviço do desktop (pendencia_integracao_custo_medio), como o desktop.
 * @returns {Promise<{atualizados:number[], pendencia:boolean}>}
 */
async function atualizarCompostos(materiaPrima, { transaction, usuario = 0, tipo = 'P' } = {}) {
	const [par] = await consultar(`SELECT * FROM ${PRI()}.parametros LIMIT 1`, {}, transaction).catch(() => [{}]);
	const indice = num(par && par.INDICE);
	if (par && sn(par.ATUALIZAR_CUSTO_MEDIO_SERVICO)) {
		const { data, hora } = agora();
		await inserir(`INSERT INTO ${PRI()}.pendencia_integracao_custo_medio (MATERIA_PRIMA_ID, TIPO_MATERIA_PRIMA, INDICE, DATA_CADASTRO) VALUES (:m, :t, :i, :d)`,
			{ m: materiaPrima, t: tipo, i: indice, d: `${data} ${hora}` }, transaction);
		return { atualizados: [], pendencia: true };
	}
	const atualizados = [];
	const visitados = new Set([Number(materiaPrima)]);
	let fila = [Number(materiaPrima)];
	let tipoAtual = tipo;
	while (fila.length) {
		const proxima = [];
		for (const mp of fila) {
			const compostos = tipoAtual === 'P'
				? await consultar(`SELECT DISTINCT PRODUTO p FROM ${PUB()}.com_prod WHERE SUBPRODUTO = :mp`, { mp }, transaction)
				: await consultar(`SELECT DISTINCT PRODUTO p FROM ${PUB()}.com_serv WHERE SERVICO = :mp`, { mp }, transaction);
			for (const { p } of compostos) {
				const produto = Number(p);
				if (visitados.has(produto)) continue;
				visitados.add(produto);
				const [s] = await consultar(`SELECT COALESCE(SUM(COALESCE(C.QUANTIDADE, 0) * COALESCE(P.CUSTO_MEDIO, 0) * IF(P.INDEXADO = 'S' AND :i > 0, :i, 1)), 0) c
					FROM ${PUB()}.com_prod C LEFT JOIN ${PUB()}.cad_prod P ON P.CODIGO = C.SUBPRODUTO WHERE C.PRODUTO = :produto`, { produto, i: indice }, transaction);
				const [sv] = await consultar(`SELECT COALESCE(SUM(COALESCE(C.QUANTIDADE, 0) * COALESCE(S.CUSTO_MEDIO, 0)), 0) c
					FROM ${PUB()}.com_serv C LEFT JOIN ${PUB()}.cad_serv S ON S.CODIGO = C.SERVICO WHERE C.PRODUTO = :produto`, { produto }, transaction).catch(() => [{ c: 0 }]);
				const ctx = await tabelas.contexto(produto, { transaction });
				if (!ctx) continue;
				let novo = num(s.c) + num(sv.c);
				if (ctx.produto.indexado && indice > 0) novo /= indice;
				await gravarCusto({ produto, custoMedio: novo, ultCusto: novo }, { transaction, origem: 'CP' });
				await tabelas.gravar(ctx, tabelas.semZerarPreco(tabelas.recalcular(ctx, novo)).gravar, { transaction, usuario, origem: 'CP', ultCusto: novo });
				atualizados.push(produto);
				proxima.push(produto);
			}
		}
		fila = proxima;
		tipoAtual = 'P';
	}
	return { atualizados, pendencia: false };
}

/**
 * Custo do produto pela composição (estrutura em com_prod + serviços em com_serv), como o cadastro de produtos do
 * desktop ao gravar com a estrutura alterada (CadProdutos.pas: TotalizaProdServ 2047 e a pergunta "Deseja atualizar o
 * Custo Médio do Produto?" 5255, permissão 009.24): Σ (quantidade + perda) × custo médio do componente (× índice se o
 * componente é indexado, getCustoMedioEngenharia em UProdutoUtils.pas:234) + Σ quantidade × custo do serviço; o
 * produto indexado grava o total ÷ índice. Leitura (a gravação é precos.atualizarCustoPelaComposicao).
 * @returns {Promise<null|{produto:number, temEstrutura:boolean, componentes:number, servicos:number, total:number,
 *          indexado:boolean, indice:number, custoAtual:number, novoCusto:number}>} valores em reais (total) e gravável (novoCusto)
 */
async function custoPelaComposicao(produto, { transaction = null } = {}) {
	const [par] = await consultar(`SELECT INDICE FROM ${PRI()}.parametros LIMIT 1`, {}, transaction).catch(() => [{}]);
	const indice = num(par && par.INDICE);
	const [p] = await consultar(`SELECT CUSTO_MEDIO custo, INDEXADO indexado FROM ${PUB()}.cad_prod WHERE CODIGO = :produto`, { produto }, transaction);
	if (!p) return null;
	const [s] = await consultar(`SELECT COUNT(*) n, COALESCE(SUM((COALESCE(C.QUANTIDADE, 0) + COALESCE(C.PERDA, 0))
			* IF(P.INDEXADO = 'S' AND :indice > 0, COALESCE(P.CUSTO_MEDIO, 0) * :indice, COALESCE(P.CUSTO_MEDIO, 0))), 0) c
		FROM ${PUB()}.com_prod C LEFT JOIN ${PUB()}.cad_prod P ON P.CODIGO = C.SUBPRODUTO WHERE C.PRODUTO = :produto`, { produto, indice }, transaction);
	const [sv] = await consultar(`SELECT COUNT(*) n, COALESCE(SUM(COALESCE(C.QUANTIDADE, 0) * COALESCE(S.CUSTO_MEDIO, 0)), 0) c
		FROM ${PUB()}.com_serv C LEFT JOIN ${PUB()}.cad_serv S ON S.CODIGO = C.SERVICO WHERE C.PRODUTO = :produto`, { produto }, transaction).catch(() => [{ n: 0, c: 0 }]);
	const componentes = calculo.arredondar(num(s.c), 7);
	const servicos = calculo.arredondar(num(sv.c), 7);
	const total = calculo.arredondar(componentes + servicos, 7);
	const indexado = sn(p.indexado);
	return {
		produto: Number(produto), temEstrutura: num(s.n) + num(sv.n) > 0, componentes, servicos, total, indexado, indice,
		custoAtual: num(p.custo), novoCusto: calculo.arredondar(indexado && indice > 0 ? total / indice : total, 7),
	};
}

module.exports = {
	ultimaCompra, componentesDaCompra, novoCustoPelaUltimaCompra, gravarCusto, excluirHistorico, marcarBloqueio, atualizarCompostos, custoPelaComposicao,
	estoqueAntes, CUSTO_PRODUTO_NOVO, CAMPOS_PROTEGIDOS, semCamposDeCusto,
};
