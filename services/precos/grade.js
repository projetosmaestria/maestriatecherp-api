const calculo = require('./calculo');
const tabelas = require('./tabelas');
const produto = require('./produto');
const reajuste = require('./reajuste');
const custoMedio = require('./custo_medio');
const { PUB, consultar, executar, inserir } = require('./banco');

/*
 * Preços da grade (modelo das variações): o bloco de preços do cadastro de grades usa o MESMO cálculo do cadastro de
 * produtos (services/precos/produto.js: estado, aplicar, demonstrativo), com o contexto lido de grades,
 * grade_tabprecos, margem_grade e descmax_grade (unid_grade), e grava pelo mesmo tabelas.gravar (alvo 'grade').
 * Fonte no desktop: u_cadastroGrade.pas (aba Definição de preços: ListaTabelas 5675, salvarDefinicaoPrecos 8083,
 * salvarDescontos 8181) e u_dm_grade.pas (atualizarDefinicaoPrecosDoProduto 1211, atualizarDescontosDoProduto 1279,
 * atualizarMargensAdicionaisDoProduto 1365: a linha da grade copiada para cada produto).
 *
 * Diferença deliberada: o desktop copiava a linha da grade (preço, LBV, LBC...) para os produtos. Aqui cada variação
 * recebe as mesmas edições (preço, promoção, regra pelo custo, descontos) pelo cálculo do cadastro de produtos
 * (produto.gravarEdicoes, log de preços origem 'P'): o preço fica igual ao da grade e o LBV/LBC de cada variação é o do
 * custo dela.
 */

const num = (v) => Number(v) || 0;
const sn = (v) => String(v || '').toUpperCase() === 'S';

/**
 * Contexto da grade no formato de tabelas.contexto (produto = a grade), com alvo 'grade'.
 * @returns {Promise<object|null>}
 */
async function contexto(grade, { transaction = null } = {}) {
	const codigo = Number(grade) || 0;
	const [g] = await consultar(`SELECT CODIGO, TRIM(DESCRICAO) DESCRICAO, CUSTO_MEDIO, ULT_CUSTO, INDEXADO, ULT_RECALC FROM ${PUB()}.grades WHERE CODIGO = :codigo`, { codigo }, transaction);
	if (!g) return null;
	const cfg = await tabelas.configuracao(transaction);
	const [linhas, margens, descontos] = await Promise.all([
		consultar(`SELECT gt.*, TRIM(t.DESCRICAO) TAB_DESCRICAO, t.AJUSTE_CUSTO, t.AJUSTE_DESC, COALESCE(t.TABELA_BASE_ID, 0) TABELA_BASE_ID,
				COALESCE(t.TIPO_REAJUSTE_TABELA_BASE, 'PERCENTUAL') TIPO_REAJUSTE, COALESCE(t.VALOR_REAJUSTE_TABELA_BASE, 0) VALOR_REAJUSTE,
				COALESCE(t.PERCENTUAL_REAJUSTE_TABELA_BASE, 0) PERCENTUAL_REAJUSTE, t.ATIVO TAB_ATIVO, t.PADRAO TAB_PADRAO
			FROM ${PUB()}.grade_tabprecos gt JOIN ${PUB()}.tab_precos t ON t.CODIGO = gt.TABELA
			WHERE gt.GRADE = :codigo AND gt.LIG_PROD_REFERENCIA = 0 ORDER BY COALESCE(t.TABELA_BASE_ID, 0), gt.TABELA`, { codigo }, transaction),
		consultar(`SELECT mg.TABELA, cm.PERC perc, mg.PERCENTUAL percentual FROM ${PUB()}.margem_grade mg
			LEFT JOIN ${PUB()}.comp_margem cm ON cm.CODIGO = mg.MARGEM WHERE mg.GRADE = :codigo`, { codigo }, transaction).catch(() => []),
		consultar(`SELECT dg.CODIGO, dg.GRADE, dg.TABELA, dg.UNIDADE, dg.PERC, dg.VALOR, ug.FATOR_VAL, TRIM(ug.SIGLA) SIGLA, t.AJUSTE_DESC
			FROM ${PUB()}.descmax_grade dg
			LEFT JOIN ${PUB()}.unid_grade ug ON ug.GRADE = dg.GRADE AND ug.ITEM = dg.UNIDADE
			LEFT JOIN ${PUB()}.tab_precos t ON t.CODIGO = dg.TABELA
			WHERE dg.GRADE = :codigo AND dg.LIG_COD_REFERENCIA = 0`, { codigo }, transaction),
	]);
	const porTabela = {};
	for (const m of margens) (porTabela[m.TABELA] = porTabela[m.TABELA] || []).push(m);
	const composicao = {};
	for (const [tabela, lista] of Object.entries(porTabela)) composicao[tabela] = calculo.composicao(lista);
	return {
		alvo: 'grade',
		produto: { codigo, descricao: g.DESCRICAO, custo: num(g.CUSTO_MEDIO), ultCusto: num(g.ULT_CUSTO), indexado: sn(g.INDEXADO), bloqueado: false, ultRecalc: g.ULT_RECALC },
		indice: cfg.indice, casas: cfg.casas, linhas, composicao, descontos,
	};
}

/** Unidades da grade no formato do bloco de preços. */
function unidadesDaGrade(grade, transaction) {
	return consultar(`SELECT ITEM item, TRIM(SIGLA) sigla, FATOR_VAL fator_val, FATOR_QTDE fator_qtde, PADR_SAI padr_sai, PADR_ENT padr_ent, CODUNID codunid
		FROM ${PUB()}.unid_grade WHERE GRADE = :grade ORDER BY ITEM`, { grade: Number(grade) }, transaction);
}

/**
 * Como produto.carregar: contexto da grade com a tabela pedida (linha virtual quando a grade ainda não tem preço nela),
 * as unidades da grade e o modo de cálculo (CALCULO_PONTO_EQUILIBRIO).
 */
async function carregar(grade, tabela, { transaction = null } = {}) {
	const [t] = await consultar(`SELECT * FROM ${PUB()}.tab_precos WHERE CODIGO = :tabela`, { tabela: Number(tabela) }, transaction);
	if (!t) return null;
	const ctx = await contexto(grade, { transaction });
	if (!ctx) return null;
	if (!ctx.linhas.some((l) => Number(l.TABELA) === Number(tabela))) ctx.linhas.push(produto.linhaVirtual(t));
	const [unidades, modo] = await Promise.all([unidadesDaGrade(grade, transaction), produto.modoCalculo(transaction)]);
	return { ctx, unidades, modo, tabela: t };
}

/**
 * Estado de uma tabela da grade com as edições da tela, opcionalmente com um custo médio novo (ainda não gravado):
 * o custo é trocado antes das edições (a regra de ajuste pelo custo de cada tabela vale, como o desktop ao sair do custo).
 * Puro sobre `dados` (carregar). @returns {{inicial:object, final:object}}
 */
function simular(dados, edicoes = [], { custo } = {}) {
	const tabela = Number(dados.tabela.CODIGO);
	let inicial = produto.estado(dados.ctx, { tabela, unidades: dados.unidades, modo: dados.modo });
	if (custo !== undefined && custo !== null && custo !== '' && Number.isFinite(Number(custo))) {
		const comCusto = reajuste.aplicarAjuste(inicial, { ajuste: 'custo_medio_alterar', valor: Number(custo) });
		inicial = { ...inicial, custo: comCusto.custo, preco: comCusto.preco, lbv: comCusto.lbv, lbc: calculo.lbcPeloLbv(comCusto.custo, comCusto.lbv) };
	}
	return { inicial, final: produto.aplicar(inicial, edicoes) };
}

/** Linha de preço da grade na tabela (cria quando ainda não existe). */
async function criarLinha(grade, tabela, transaction) {
	const [atual] = await consultar(`SELECT CODIGO FROM ${PUB()}.grade_tabprecos WHERE GRADE = :grade AND TABELA = :tabela AND LIG_PROD_REFERENCIA = 0`, { grade, tabela }, transaction);
	if (atual) return Number(atual.CODIGO);
	return Number(await inserir(`INSERT INTO ${PUB()}.grade_tabprecos (TABELA, GRADE, PRECO, PROMOCAO, VALID_PROM) VALUES (:tabela, :grade, 0, 0, '1899-12-30')`, { grade, tabela }, transaction));
}

/** Desconto máximo de uma unidade da grade numa tabela (descmax_grade). */
async function gravarDescontoMaximo({ grade, tabela, unidade, perc, valor }, { transaction } = {}) {
	const repl = {
		grade: Number(grade), tabela: Number(tabela), unidade: Number(unidade) || 1,
		perc: calculo.arredondar(Math.max(0, Math.min(100, num(perc))), 2), valor: calculo.arredondar(Math.max(0, num(valor)), 5),
	};
	const [existe] = await consultar(`SELECT CODIGO FROM ${PUB()}.descmax_grade WHERE GRADE = :grade AND TABELA = :tabela AND UNIDADE = :unidade AND LIG_COD_REFERENCIA = 0`, repl, transaction);
	if (existe) {
		await executar(`UPDATE ${PUB()}.descmax_grade SET PERC = :perc, VALOR = :valor WHERE CODIGO = :codigo`, { ...repl, codigo: existe.CODIGO }, transaction);
		return 'alterado';
	}
	await inserir(`INSERT INTO ${PUB()}.descmax_grade (GRADE, TABELA, UNIDADE, PERC, VALOR) VALUES (:grade, :tabela, :unidade, :perc, :valor)`, repl, transaction);
	return 'incluido';
}

/**
 * Grava as edições de uma tabela da grade (dentro da transação de quem chama), como produto.gravarEdicoes: a linha
 * (preço, LBV, LBC, ponto de equilíbrio, margem adicional, promoção, regra de ajuste, preço mínimo), as tabelas
 * dependentes e os descontos máximos por unidade. Devolve o estado final, usado para replicar nas variações.
 */
async function gravarEdicoes(grade, tabela, edicoes, { transaction } = {}) {
	if (!transaction) throw new Error('services/precos/grade.gravarEdicoes: informe a transação.');
	let dados = await carregar(grade, tabela, { transaction });
	if (!dados) return { alterou: false, tabelas: [] };
	if (dados.ctx.linhas.find((l) => Number(l.TABELA) === Number(tabela)).virtual) {
		await criarLinha(Number(grade), Number(tabela), transaction);
		dados = await carregar(grade, tabela, { transaction });
	}
	const { inicial, final } = simular(dados, edicoes);
	const mudou = produto.alterados(inicial, final);
	if (!mudou.length) return { alterou: false, tabelas: [], final };
	const plano = reajuste.planejar(dados.ctx, inicial, final, { dependentes: true });
	await tabelas.gravar(plano.ctx, plano.novas, { transaction, origem: 'G', somenteAlteradas: true });
	for (const u of final.unidades.filter((x) => x.alterado)) {
		await gravarDescontoMaximo({ grade, tabela, unidade: u.item, perc: u.perc, valor: u.valor }, { transaction });
	}
	return { alterou: true, campos: mudou, tabelas: plano.novas.filter((n) => n.alterou).map((n) => n.tabela), final, antes: produto.demonstrativo(inicial), depois: produto.demonstrativo(final) };
}

/**
 * Custo médio e último custo da grade (campos da aba de preços do desktop). Custo médio novo recalcula todas as tabelas
 * da grade pela regra de ajuste de cada uma (tabelas.recalcular), como ajustarLucrosTabelaDePrecos do desktop.
 */
async function gravarCusto(grade, { custoMedio: custo, ultCusto }, { transaction } = {}) {
	if (!transaction) throw new Error('services/precos/grade.gravarCusto: informe a transação.');
	const ctx = await contexto(grade, { transaction });
	if (!ctx) return { alterou: false };
	const sets = [];
	const repl = { grade: Number(grade) };
	const mudouCusto = custo !== undefined && Math.abs(num(custo) - ctx.produto.custo) > 1e-7;
	if (mudouCusto) { sets.push('CUSTO_MEDIO = :custo'); repl.custo = calculo.arredondar(Math.max(0, num(custo)), 7); }
	if (ultCusto !== undefined && Math.abs(num(ultCusto) - ctx.produto.ultCusto) > 1e-7) { sets.push('ULT_CUSTO = :ult'); repl.ult = calculo.arredondar(Math.max(0, num(ultCusto)), 7); }
	if (!sets.length) return { alterou: false };
	await executar(`UPDATE ${PUB()}.grades SET ${sets.join(', ')} WHERE CODIGO = :grade`, repl, transaction);
	if (mudouCusto && ctx.linhas.length) {
		const novas = tabelas.recalcular(ctx, repl.custo);
		await tabelas.gravar(ctx, novas, { transaction, origem: 'G', somenteAlteradas: true });
	}
	return { alterou: true, custo: mudouCusto };
}

/**
 * Custo das variações pela grade (o desktop copiava CUSTO_MEDIO/ULT_CUSTO da grade para os produtos ao gravar):
 * pelo serviço único (custo, tabelas de preço do produto pela regra de ajuste e log de preços).
 */
async function custoNasVariacoes(produtos, { custoMedio: custo, ultCusto }, { transaction, usuario = 0 } = {}) {
	for (const p of produtos) {
		if (custo !== undefined) {
			const ctx = await tabelas.contexto(p, { transaction });
			if (ctx) {
				await custoMedio.gravarCusto({ produto: p, custoMedio: custo }, { transaction, origem: 'P' });
				await tabelas.gravar(ctx, tabelas.recalcular(ctx, custo), { transaction, usuario, origem: 'P', somenteAlteradas: true });
			}
		}
		if (ultCusto !== undefined) await custoMedio.gravarCusto({ produto: p, ultCusto }, { transaction, origem: 'P' });
	}
}

/**
 * Edições que levam a tabela de uma variação ao mesmo estado da grade (preço, margem adicional, promoção, regra de
 * ajuste e descontos das unidades). `itemProduto(itemGrade)` traduz o item da unidade da grade para o do produto.
 */
function edicoesParaVariacao(final, { margem = false, itemProduto = (i) => i } = {}) {
	const lista = [];
	if (margem && final.margemAlterada) lista.push({ campo: 'margem_adicional', valor: final.comp });
	lista.push({ campo: 'preco', valor: final.preco });
	lista.push({ campo: 'ajuste_custo', valor: final.ajusteProduto });
	lista.push({ campo: 'promocional', valor: final.promocional ? 'S' : 'N' });
	lista.push({ campo: 'promocao', valor: final.promocao });
	lista.push({ campo: 'validade_promocao', valor: final.validProm || '' });
	for (const u of final.unidades.filter((x) => x.alterado)) {
		const item = itemProduto(u.item);
		if (item) lista.push({ campo: 'desconto_perc', valor: u.perc, unidade: item });
	}
	return lista;
}

/**
 * Duplicar grade: margens adicionais e descontos máximos da grade original copiados para a nova, ao gravar a cópia
 * (o preço e a promoção de cada tabela vêm do formulário, que o usuário pode ter alterado).
 */
async function duplicarPrecosGrade(origem, nova, { transaction } = {}) {
	const tabelasGrade = ['margem_grade', 'descmax_grade'];
	for (const nome of tabelasGrade) {
		const cols = [...(await require('./banco').colunas(PUB(), nome, transaction))].filter((c) => !['CODIGO', 'GRADE', 'SINCRONIZADO'].includes(c));
		await executar(`INSERT INTO ${PUB()}.${nome} (GRADE, ${cols.join(', ')}) SELECT :nova, ${cols.join(', ')} FROM ${PUB()}.${nome} WHERE GRADE = :origem`,
			{ origem: Number(origem), nova: Number(nova) }, transaction);
	}
}

module.exports = { contexto, carregar, simular, gravarEdicoes, gravarCusto, custoNasVariacoes, edicoesParaVariacao, gravarDescontoMaximo, duplicarPrecosGrade, unidadesDaGrade };
