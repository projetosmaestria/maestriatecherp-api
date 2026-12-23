const calculo = require('./calculo');
const tabelas = require('./tabelas');
const extensoes = require('./extensoes');
const { PUB, consultar, executar, colunas } = require('./banco');

/*
 * Ações da tela Tabelas de preços (SAX Web), do menu de contexto do desktop (TabPrecos.pas):
 *   - Copiar para (CopiarPara1Click): preços, promoções e margens de uma tabela para outra, com os descontos máximos opcionais;
 *   - Atualizar pela tabela base / Atualizar dependentes: preço da dependente = preço da base com o reajuste do cadastro.
 *
 * A prévia e a gravação usam a mesma conta (planejarDependente / situacaoCopia): a prévia lê as duas tabelas de uma vez;
 * a gravação refaz a conta dentro da transação, em lotes de produtos. O custo do produto nunca muda aqui.
 *
 * Correções em relação ao desktop: produto sem preço na origem mantém o preço do destino (lá ficava zerado); produto que
 * falta na dependente ganha a linha; nada de custo é regravado; a promoção da dependente não é recalculada.
 */

const num = (v) => Number(v) || 0;
const dif = (a, b) => Math.abs(num(a) - num(b)) > 1e-7;

// Tudo o que a cópia leva da linha de preço (o vínculo com a tabela e os campos de sincronização ficam de fora)
const COLUNAS_COPIA = [
	'LBV', 'LBC', 'PRECO', 'PROMOCAO', 'VALID_PROM', 'PERC_LBV_PROMOCAO', 'PERC_LBC_PROMOCAO',
	'PERC_MARGEM_ADICIONAL_CUSTO_PROMOCAO', 'PERC_MARGEM_ADICIONAL_VENDA_PROMOCAO', 'PERC_MARGEMLUCRO_TOTAL_CUSTO_PROMOCAO',
	'PERC_MARGEMLUCRO_TOTAL_VENDA_PROMOCAO', 'VALOR_TOTAL_MARGEM_ADICIONAL_PROMOCAO', 'VALOR_TOTAL_LUCRO_PROMOCAO', 'VALOR_TOTAL_MAGEMLUCRO_PROMOCAO',
	'VALIDADE_PRECO_NORMAL', 'PERC_MARGEM_ADICIONAL_CUSTO', 'PERC_MARGEM_ADICIONAL_VENDA', 'PERC_MARGEMLUCRO_TOTAL_CUSTO', 'PERC_MARGEMLUCRO_TOTAL_VENDA',
	'VALOR_TOTAL_MARGEM_ADICIONAL', 'VALOR_TOTAL_LUCRO', 'VALOR_TOTAL_MAGEMLUCRO', 'PRECO_MINIMO', 'PRECO_MINIMO_PROMOCAO', 'PONTO_EQUILIBRIO',
	'PONTO_EQUILIBRIO_PROMOCAO', 'NIVEL', 'UNID_PROD', 'PROMOCIONAL_MARCADO', 'AJUSTE_PELO_CUSTO_MEDIO',
];
const COLUNAS_DATA = ['VALID_PROM', 'VALIDADE_PRECO_NORMAL'];
const COLUNAS_DESCONTO = ['PERC', 'VALOR', 'PERC_PROMOCIONAL', 'VALOR_PROMOCIONAL'];

async function existentes(tabela, lista, transaction) {
	const cols = await colunas(PUB(), tabela, transaction);
	return lista.filter((c) => cols.has(c));
}

const SQL_TABELA = () => `SELECT CODIGO TABELA, TRIM(DESCRICAO) TAB_DESCRICAO, AJUSTE_CUSTO, AJUSTE_DESC, ATIVO, COALESCE(TABELA_BASE_ID, 0) TABELA_BASE_ID,
	COALESCE(TIPO_REAJUSTE_TABELA_BASE, 'PERCENTUAL') TIPO_REAJUSTE, COALESCE(VALOR_REAJUSTE_TABELA_BASE, 0) VALOR_REAJUSTE,
	COALESCE(PERCENTUAL_REAJUSTE_TABELA_BASE, 0) PERCENTUAL_REAJUSTE FROM ${PUB()}.tab_precos`;

/** Linha em branco de um produto que ainda não está na tabela. */
const linhaVazia = (tab) => ({
	...tab, CODIGO: null, PRECO: 0, LBV: 0, LBC: 0, PROMOCAO: 0, VALID_PROM: null, PONTO_EQUILIBRIO: 0,
	AJUSTE_PELO_CUSTO_MEDIO: 'TABELA_PRECO', PROMOCIONAL_MARCADO: 'N', PERC_MARGEM_ADICIONAL_VENDA: 0, PERC_MARGEM_ADICIONAL_CUSTO: 0,
});

/**
 * O que muda numa tabela dependente para um produto (puro).
 * @param {object} ctx contexto do produto (tabelas.contexto ou o leve da prévia) com a linha da base
 * @param {object} tab linha de tab_precos da dependente (TABELA, TABELA_BASE_ID, reajuste e AJUSTE_CUSTO)
 * @returns {{situacao:'sem_preco'|'igual'|'altera'|'novo'|'impedido', soMargem?:boolean, n?:object}}
 *   n: item no formato de tabelas.recalcular (gravado por tabelas.gravar)
 */
function planejarDependente(ctx, tab) {
	const base = ctx.linhas.find((l) => Number(l.TABELA) === num(tab.TABELA_BASE_ID));
	if (!base || !(num(base.PRECO) > 0)) return { situacao: 'sem_preco' };
	const existe = ctx.linhas.some((l) => Number(l.TABELA) === Number(tab.TABELA));
	const ctx2 = existe ? ctx : { ...ctx, linhas: [...ctx.linhas, linhaVazia(tab)] };
	const [n] = tabelas.recalcular(ctx2, ctx.produto.custo, { tabelas: [Number(tab.TABELA)] });
	// A promoção da dependente é própria dela: o preço novo não a recalcula (o custo não mudou)
	n.promo = null;
	n.depois.promocao = n.antes.promocao;
	// Preço que não existia: sem LBV gravado, a margem é a do preço novo
	if (!(n.antes.preco > 0) && n.regra === 'PRECO') {
		const lbv = calculo.lbvPeloPreco(n.depois.preco, ctx.produto.custo, n.comp);
		n.depois.lbv = calculo.arredondar(lbv, 7);
		n.depois.lbc = calculo.arredondar(calculo.lbcPeloLbv(ctx.produto.custo, lbv), 7);
	}
	if (!(n.depois.preco > 0)) return { situacao: 'impedido', n };
	const mudaPreco = dif(n.antes.preco, n.depois.preco);
	n.alterou = !existe || mudaPreco || dif(n.antes.lbv, n.depois.lbv) || dif(n.antes.lbc, n.depois.lbc);
	return { situacao: !existe ? 'novo' : n.alterou ? 'altera' : 'igual', soMargem: existe && n.alterou && !mudaPreco, n };
}

/** Contextos só com a base e a dependente, lidos de uma vez (prévia da tabela inteira). */
async function contextosDoPar(tab, { transaction = null } = {}) {
	const base = num(tab.TABELA_BASE_ID);
	const destino = Number(tab.TABELA);
	const [linhas, margens, cfg] = await Promise.all([
		consultar(`SELECT pt.CODIGO, pt.TABELA, pt.PRODUTO, pt.PRECO, pt.LBV, pt.LBC, pt.PROMOCAO, pt.PONTO_EQUILIBRIO, pt.AJUSTE_PELO_CUSTO_MEDIO,
				pt.PERC_MARGEM_ADICIONAL_VENDA, p.CUSTO_MEDIO, TRIM(p.DESCRICAO) DESCRICAO, TRIM(COALESCE(p.REFERENCIA, '')) REFERENCIA
			FROM ${PUB()}.prod_tabprecos pt JOIN ${PUB()}.cad_prod p ON p.CODIGO = pt.PRODUTO
			WHERE pt.TABELA IN (:base, :destino) AND pt.LIG_PROD_REFERENCIA = 0 ORDER BY p.DESCRICAO, p.CODIGO`, { base, destino }, transaction),
		consultar(`SELECT mp.PRODUTO, cm.PERC perc, mp.PERCENTUAL percentual FROM ${PUB()}.margem_prod mp
			LEFT JOIN ${PUB()}.comp_margem cm ON cm.CODIGO = mp.MARGEM WHERE mp.TABELA = :destino`, { destino }, transaction),
		tabelas.configuracao(transaction),
	]);
	const margensDe = new Map();
	for (const m of margens) margensDe.set(Number(m.PRODUTO), [...(margensDe.get(Number(m.PRODUTO)) || []), m]);
	const mapa = new Map();
	for (const l of linhas) {
		const produto = Number(l.PRODUTO);
		if (!mapa.has(produto)) {
			mapa.set(produto, {
				produto: { codigo: produto, descricao: l.DESCRICAO, referencia: l.REFERENCIA, custo: num(l.CUSTO_MEDIO) }, casas: cfg.casas, indice: cfg.indice, linhas: [],
				composicao: { [destino]: calculo.composicao(margensDe.get(produto) || []) }, descontos: [],
			});
		}
		mapa.get(produto).linhas.push(Number(l.TABELA) === destino ? { ...tab, ...l, TABELA: destino, PROMOCIONAL_MARCADO: 'N' } : { ...l, TABELA_BASE_ID: 0 });
	}
	return mapa;
}

/** Leitura das tabelas (tab_precos) envolvidas, no formato que planejarDependente usa. */
async function lerTabelas(codigos, { transaction = null } = {}) {
	const lista = [].concat(codigos).map(Number).filter(Boolean);
	return lista.length ? consultar(`${SQL_TABELA()} WHERE CODIGO IN (:lista) ORDER BY DESCRICAO`, { lista }, transaction) : [];
}

/**
 * Prévia de uma dependente: todas as linhas que mudam e as contagens.
 * @returns {Promise<{linhas:object[], total:number, sem_preco:number, iguais:number}>}
 */
async function previaDependente(tab, opcoes = {}) {
	const r = { linhas: [], total: 0, sem_preco: 0, iguais: 0 };
	for (const ctx of (await contextosDoPar(tab, opcoes)).values()) {
		// Produto que só está na dependente não tem preço na base
		const p = planejarDependente(ctx, tab);
		r.total++;
		if (p.situacao === 'sem_preco') { r.sem_preco++; continue; }
		if (p.situacao === 'igual') { r.iguais++; continue; }
		r.linhas.push({
			produto: ctx.produto.codigo, descricao: ctx.produto.descricao, referencia: ctx.produto.referencia, tabela: Number(tab.TABELA), tabela_nome: tab.TAB_DESCRICAO,
			situacao: p.situacao, so_margem: !!p.soMargem,
			antes: { preco: p.n.antes.preco, lbv: p.n.antes.lbv, promocao: p.n.antes.promocao },
			depois: { preco: p.n.depois.preco, lbv: p.n.depois.lbv, promocao: p.n.depois.promocao },
		});
	}
	return r;
}

/** Cria a linha do produto na tabela (preço zerado, com a unidade da linha de origem) e o desconto máximo da unidade 1. */
async function criarLinha(produto, tabela, origem, transaction) {
	await executar(`INSERT INTO ${PUB()}.prod_tabprecos (TABELA, PRODUTO, LBV, PRECO, PROMOCAO, VALID_PROM, UNID_PROD)
		SELECT :tabela, PRODUTO, 0, 0, 0, '1899-12-30', UNID_PROD FROM ${PUB()}.prod_tabprecos WHERE TABELA = :origem AND PRODUTO = :produto AND LIG_PROD_REFERENCIA = 0 LIMIT 1`,
	{ produto, tabela, origem }, transaction);
	await executar(`INSERT INTO ${PUB()}.descmax_prod (TABELA, PRODUTO, UNIDADE, PERC, VALOR) SELECT :tabela, :produto, 1, 0, 0 FROM DUAL
		WHERE NOT EXISTS (SELECT 1 FROM (SELECT CODIGO FROM ${PUB()}.descmax_prod WHERE TABELA = :tabela AND PRODUTO = :produto LIMIT 1) x)`, { produto, tabela }, transaction);
}

/**
 * Atualiza um lote de produtos nas tabelas dependentes informadas pelo preço atual da base.
 * @param {number[]} produtos
 * @param {object[]} tabs linhas de lerTabelas()
 * @returns {Promise<Array<{produto:number, descricao:string, novas:object[]}>>} só os produtos que mudaram
 */
async function atualizarProdutos(produtos, tabs, { transaction, usuario = 0 }) {
	const contextos = await tabelas.contexto(produtos, { transaction });
	const criadas = [];
	for (const [produto, ctx] of contextos) {
		for (const t of tabs) {
			if (planejarDependente(ctx, t).situacao !== 'novo') continue;
			await criarLinha(produto, Number(t.TABELA), num(t.TABELA_BASE_ID), transaction);
			criadas.push(produto);
		}
	}
	if (criadas.length) for (const [produto, ctx] of await tabelas.contexto(criadas, { transaction })) contextos.set(produto, ctx);
	const gravados = [];
	for (const [produto, ctx] of contextos) {
		const novas = [];
		for (const t of tabs) {
			const p = planejarDependente(ctx, t);
			if (p.situacao === 'impedido') throw new Error(`${ctx.produto.descricao}: o preço ficaria zerado em ${t.TAB_DESCRICAO}`);
			if (p.situacao === 'altera') novas.push(p.n);
		}
		if (!novas.length) continue;
		await tabelas.gravar(ctx, novas, { transaction, usuario, origem: 'RC' });
		gravados.push({ produto, descricao: ctx.produto.descricao, novas });
	}
	return gravados;
}

/* ------------------------------------------------------------------ copiar para */

const assinaturaMargem = (m) => [m.MARGEM, m.PROMOCAO || 'N', num(m.PERCENTUAL), m.LBV_LBC || 'LBV', num(m.VALOR)].join('|');

/** Agrupa linhas por produto e tabela: mapa.get(produto)[tabela] = [...] */
function porProduto(linhas) {
	const mapa = new Map();
	for (const l of linhas) {
		const p = Number(l.PRODUTO);
		if (!mapa.has(p)) mapa.set(p, {});
		(mapa.get(p)[Number(l.TABELA)] = mapa.get(p)[Number(l.TABELA)] || []).push(l);
	}
	return mapa;
}

/** As margens do produto são as mesmas nas duas tabelas? (puro) */
function margensIguais(origem = [], destino = []) {
	return origem.map(assinaturaMargem).sort().join(';') === destino.map(assinaturaMargem).sort().join(';');
}

/** Cada unidade com desconto na origem tem o mesmo desconto no destino? Unidade só do destino não conta. (puro) */
function descontosIguais(origem = [], destino = []) {
	return origem.every((o) => {
		const d = destino.find((x) => Number(x.UNIDADE) === Number(o.UNIDADE));
		return !!d && COLUNAS_DESCONTO.every((c) => Math.abs(num(o[c]) - num(d[c])) < 1e-5);
	});
}

/**
 * Situação de um produto na cópia (puro): sem preço na origem mantém o destino; senão, o que muda.
 * @param {object} l { preco_o, preco_d, promocao_o, promocao_d, validade_o, validade_d, marcado_o, marcado_d, existe, difere }
 */
function situacaoCopia(l, { margens = true, descontos = true } = {}) {
	if (!(num(l.preco_o) > 0)) return { situacao: 'sem_preco', muda: [] };
	if (!Number(l.existe)) return { situacao: 'novo', muda: ['preco'] };
	const muda = [];
	if (dif(l.preco_o, l.preco_d)) muda.push('preco');
	if (dif(l.promocao_o, l.promocao_d) || (l.validade_o || '') !== (l.validade_d || '') || (l.marcado_o || 'N') !== (l.marcado_d || 'N')) muda.push('promocao');
	if (!margens || dif(l.lbv_o, l.lbv_d)) muda.push('margem');
	if (!descontos) muda.push('desconto');
	if (!muda.length && Number(l.difere)) muda.push('outros');
	return { situacao: muda.length ? 'altera' : 'igual', muda };
}

async function sqlCopia(transaction) {
	const cols = await existentes('prod_tabprecos', COLUNAS_COPIA, transaction);
	const lado = (a, c) => (COLUNAS_DATA.includes(c) ? `IF(${a}.${c} > '1900-01-01', ${a}.${c}, NULL)` : `${a}.${c}`);
	const data = (a) => `IF(${a}.VALID_PROM > '1900-01-01', DATE_FORMAT(${a}.VALID_PROM, '%Y-%m-%d'), '')`;
	const marcado = (a) => (cols.includes('PROMOCIONAL_MARCADO') ? `COALESCE(${a}.PROMOCIONAL_MARCADO, 'N')` : "'N'");
	return `SELECT p.CODIGO produto, TRIM(p.DESCRICAO) descricao, TRIM(COALESCE(p.REFERENCIA, '')) referencia, d.CODIGO IS NOT NULL existe,
			o.PRECO preco_o, d.PRECO preco_d, o.PROMOCAO promocao_o, d.PROMOCAO promocao_d, ${data('o')} validade_o, ${data('d')} validade_d,
			${marcado('o')} marcado_o, ${marcado('d')} marcado_d, o.LBV lbv_o, d.LBV lbv_d,
			NOT (${cols.map((c) => `${lado('o', c)} <=> ${lado('d', c)}`).join(' AND ')}) difere
		FROM ${PUB()}.prod_tabprecos o JOIN ${PUB()}.cad_prod p ON p.CODIGO = o.PRODUTO
		LEFT JOIN ${PUB()}.prod_tabprecos d ON d.PRODUTO = o.PRODUTO AND d.TABELA = :destino AND d.LIG_PROD_REFERENCIA = 0
		WHERE o.TABELA = :origem AND o.LIG_PROD_REFERENCIA = 0`;
}

async function lerCopia(origem, destino, { descontos, produtos = null, transaction = null }) {
	const repl = { origem, destino, produtos };
	const doProduto = produtos ? ' AND PRODUTO IN (:produtos)' : '';
	const [linhas, margens, descs] = await Promise.all([
		consultar(`${await sqlCopia(transaction)}${produtos ? ' AND o.PRODUTO IN (:produtos)' : ''} ORDER BY p.DESCRICAO, p.CODIGO`, repl, transaction),
		consultar(`SELECT * FROM ${PUB()}.margem_prod WHERE TABELA IN (:origem, :destino)${doProduto}`, repl, transaction),
		descontos
			? consultar(`SELECT PRODUTO, TABELA, UNIDADE, PERC, VALOR, PERC_PROMOCIONAL, VALOR_PROMOCIONAL FROM ${PUB()}.descmax_prod
				WHERE TABELA IN (:origem, :destino) AND LIG_COD_REFERENCIA = 0${doProduto}`, repl, transaction)
			: [],
	]);
	const m = porProduto(margens);
	const d = porProduto(descs);
	return linhas.map((l) => {
		const mp = m.get(Number(l.produto)) || {};
		const dp = d.get(Number(l.produto)) || {};
		return { ...l, produto: Number(l.produto), ...situacaoCopia(l, { margens: margensIguais(mp[origem], mp[destino]), descontos: descontosIguais(dp[origem], dp[destino]) }) };
	});
}

/** Prévia da cópia: linhas que mudam e contagens. */
async function previaCopia(origem, destino, { descontos = true, transaction = null } = {}) {
	const r = { linhas: [], total: 0, sem_preco: 0, iguais: 0 };
	for (const l of await lerCopia(origem, destino, { descontos, transaction })) {
		r.total++;
		if (l.situacao === 'sem_preco') { r.sem_preco++; continue; }
		if (l.situacao === 'igual') { r.iguais++; continue; }
		r.linhas.push({
			produto: l.produto, descricao: l.descricao, referencia: l.referencia, tabela: destino, situacao: l.situacao, muda: l.muda, so_margem: !l.muda.includes('preco'),
			antes: { preco: num(l.preco_d), lbv: num(l.lbv_d), promocao: num(l.promocao_d), validade: l.validade_d || '' },
			depois: { preco: num(l.preco_o), lbv: num(l.lbv_o), promocao: num(l.promocao_o), validade: l.validade_o || '' },
		});
	}
	return r;
}

/**
 * Copia um lote de produtos da tabela de origem para a de destino (linha de preço, margens e, com a opção, descontos
 * máximos). Sem a opção dos descontos, os do destino seguem a regra da tabela pelo preço novo.
 * @returns {Promise<object[]>} as linhas que mudaram (com o antes e o depois, como na prévia)
 */
async function copiarProdutos(lote, origem, destino, { descontos = true, transaction, usuario = 0 }) {
	const mudam = (await lerCopia(origem, destino, { descontos, produtos: lote, transaction })).filter((l) => ['novo', 'altera'].includes(l.situacao));
	if (!mudam.length) return [];
	const produtos = mudam.map((l) => l.produto);
	const repl = { produtos, origem, destino };
	for (const l of mudam.filter((x) => x.situacao === 'novo')) await criarLinha(l.produto, destino, origem, transaction);
	const cols = await existentes('prod_tabprecos', COLUNAS_COPIA, transaction);
	await executar(`UPDATE ${PUB()}.prod_tabprecos d JOIN ${PUB()}.prod_tabprecos o ON o.PRODUTO = d.PRODUTO AND o.TABELA = :origem AND o.LIG_PROD_REFERENCIA = 0
		SET ${cols.map((c) => `d.${c} = o.${c}`).join(', ')} WHERE d.PRODUTO IN (:produtos) AND d.TABELA = :destino AND d.LIG_PROD_REFERENCIA = 0`, repl, transaction);

	await executar(`DELETE FROM ${PUB()}.margem_prod WHERE PRODUTO IN (:produtos) AND TABELA = :destino`, repl, transaction);
	const colsMargem = await existentes('margem_prod', ['MARGEM', 'PRODUTO', 'PROMOCAO', 'PERCENTUAL', 'LBV_LBC', 'VALOR'], transaction);
	await executar(`INSERT INTO ${PUB()}.margem_prod (TABELA, ${colsMargem.join(', ')}) SELECT :destino, ${colsMargem.join(', ')}
		FROM ${PUB()}.margem_prod WHERE PRODUTO IN (:produtos) AND TABELA = :origem`, repl, transaction);

	const copiadas = new Set();
	if (descontos) {
		await executar(`UPDATE ${PUB()}.descmax_prod d JOIN ${PUB()}.descmax_prod o ON o.PRODUTO = d.PRODUTO AND o.UNIDADE = d.UNIDADE AND o.TABELA = :origem AND o.LIG_COD_REFERENCIA = 0
			SET ${COLUNAS_DESCONTO.map((c) => `d.${c} = o.${c}`).join(', ')} WHERE d.PRODUTO IN (:produtos) AND d.TABELA = :destino AND d.LIG_COD_REFERENCIA = 0`, repl, transaction);
		await executar(`INSERT INTO ${PUB()}.descmax_prod (TABELA, PRODUTO, UNIDADE, ${COLUNAS_DESCONTO.join(', ')})
			SELECT :destino, o.PRODUTO, o.UNIDADE, ${COLUNAS_DESCONTO.map((c) => `o.${c}`).join(', ')} FROM ${PUB()}.descmax_prod o
			LEFT JOIN ${PUB()}.descmax_prod d ON d.PRODUTO = o.PRODUTO AND d.UNIDADE = o.UNIDADE AND d.TABELA = :destino AND d.LIG_COD_REFERENCIA = 0
			WHERE o.PRODUTO IN (:produtos) AND o.TABELA = :origem AND o.LIG_COD_REFERENCIA = 0 AND d.CODIGO IS NULL`, repl, transaction);
		for (const x of await consultar(`SELECT PRODUTO, UNIDADE FROM ${PUB()}.descmax_prod WHERE PRODUTO IN (:produtos) AND TABELA = :origem AND LIG_COD_REFERENCIA = 0`, repl, transaction)) {
			copiadas.add(`${Number(x.PRODUTO)}-${Number(x.UNIDADE)}`);
		}
	}

	// Contexto depois de gravar: descontos que não vieram da origem seguem o preço novo; log de preços do desktop
	const contextos = await tabelas.contexto(produtos, { transaction });
	for (const produto of produtos) {
		const ctx = contextos.get(produto);
		const linha = ctx.linhas.find((x) => Number(x.TABELA) === destino);
		const proprios = ctx.descontos.filter((d) => Number(d.TABELA) === destino && !copiadas.has(`${produto}-${Number(d.UNIDADE)}`));
		if (proprios.length) await tabelas.atualizarDescontos({ ...ctx, descontos: proprios }, { [destino]: num(linha.PRECO) }, transaction);
		await tabelas.registrarLog({
			produto, tabela: destino, origem: 'RC', chave: origem, usuario, custo: ctx.produto.custo, ultCusto: ctx.produto.ultCusto, preco: linha.PRECO,
			comp: num(ctx.composicao[destino]), lbv: linha.LBV, promocao: linha.PROMOCAO, validProm: tabelas.dataTexto(linha.VALID_PROM) || '1899-12-30', indice: ctx.indice,
		}, transaction);
		await extensoes.aoGravarPreco({ produto, tabelas: [destino], origem: 'RC', transaction });
	}
	return mudam;
}

module.exports = {
	planejarDependente, previaDependente, atualizarProdutos, lerTabelas,
	situacaoCopia, margensIguais, descontosIguais, previaCopia, copiarProdutos, COLUNAS_COPIA,
};
