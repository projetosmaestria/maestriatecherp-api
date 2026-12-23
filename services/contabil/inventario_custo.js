const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const { arredondar } = require('../precos/calculo');

/*
 * Contábil > Inventários: quantidades e custos da geração do inventário (services/contabil/inventario.js), sem HTTP.
 *
 * Porte do desktop (newsax, ramo develop, corrigido no commit eb2b31c2e):
 *   - _Shared/CadInventario.pas (Gerar): quantidade de cada produto = itens do inventário anterior da empresa +
 *     movimentos do período (notas da empresa com série que gera estoque, CFOP marcado para o inventário em
 *     regras_cfop, item não cancelado, TIPO F ou I de mvto_produtos); o item entra só com quantidade diferente de zero,
 *     com o custo de CustoInventario × multiplicador;
 *   - _Shared/DADOS.pas TCAD.CustoInventario: custo médio (M: parte do custo e da quantidade do inventário anterior e
 *     refaz a média a cada compra, na ordem das notas) ou último custo (U: o custo de aquisição da última compra do
 *     período); grava o custo de cada movimento percorrido em mvto_custo_inventario;
 *   - _Shared/DADOS.pas TCAD.DespProdFatur: frete, seguro e outras despesas das notas que referenciam a compra
 *     (conhecimento de frete, nota de despesas), rateados pelo valor do item.
 *
 * Diferenças de propósito do desktop:
 *   - nada de tabela temporária nem de uma consulta por produto: os movimentos vêm em consultas agrupadas (lotes de
 *     até 1.000 produtos) e o cálculo é feito aqui, com os mesmos arredondamentos (RoundDec/RoundDecimal do desktop =
 *     arredondar() de services/precos/calculo.js, para longe do zero);
 *   - a quantidade do item é arredondada em 7 casas (as da coluna) antes de comparar com zero: a soma em ponto
 *     flutuante do desktop deixava itens com quantidade 0,0000000 quando entradas e saídas se anulavam;
 *   - último custo sem nenhuma compra no período: 0 (no desktop a variável do custo ficava sem valor inicial);
 *   - na média, compra que zera o estoque (estoque + quantidade = 0) fica com o custo de aquisição (o desktop dividia
 *     por zero);
 *   - o mvto_tributos não entra na consulta (o desktop o juntava só para um cálculo que está comentado).
 * Os movimentos TIPO I (diferenças do bloco K280) continuam na soma das quantidades como no desktop; eles não têm
 * CFOP, então a regra de CFOP do inventário os deixa de fora na prática.
 */

const LOTE_PRODUTOS = 1000;
const LOTE_GRAVACAO = 500;
const SEM_DESPESA = Object.freeze({ frete: 0, seguro: 0, outras: 0 });

const n = (v) => Number(v) || 0;
const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction) => principal.query(sql, { replacements, transaction });
const emLotes = (lista, tamanho) => Array.from({ length: Math.ceil(lista.length / tamanho) }, (_, i) => lista.slice(i * tamanho, (i + 1) * tamanho));

/**
 * Frete, seguro e outras despesas do item rateados das notas que referenciam a compra (TCAD.DespProdFatur).
 *   valorProduto: total do item − desconto; valorNota: total dos produtos da nota − desconto;
 *   referenciadores: [{ referenciador, frete, seguro, outras }] (notas não canceladas que referenciam esta);
 *   totais: Map referenciador → soma (total dos produtos − desconto) das notas que ele referencia.
 */
function despesasReferenciadas({ valorProduto, valorNota, referenciadores = [], totais = new Map() }) {
	const resultado = { frete: 0, seguro: 0, outras: 0 };
	const vProd = n(valorProduto);
	const vNota = n(valorNota);
	for (const r of referenciadores) {
		const total = n(totais.get(Number(r.referenciador)));
		const propFatur = total > 0 ? vNota / total : 0;
		for (const campo of ['frete', 'seguro', 'outras']) {
			// valor da despesa que cabe a esta nota e a parte dela que cabe ao item
			const temp = n(r[campo]) * propFatur;
			const prop = vNota > 0 ? temp / vNota : 0;
			resultado[campo] += vProd * prop;
		}
	}
	return resultado;
}

/**
 * Custo de aquisição unitário de um item de compra (TCAD.CustoInventario, bloco "Só calculo custo em movimentos tipo
 * COMPRA"): preço − desconto − PIS − COFINS − ICMS (regime normal) + ICMS recolhido + ICMS-ST + IPI + outras
 * despesas + frete + seguro (do item e das notas que o referenciam, por unidade).
 */
function custoAquisicao(m, despesas = SEM_DESPESA) {
	const qtde = n(m.quantidade);
	const valUnit = n(m.valor_unitario);
	const custoCompra = arredondar(valUnit, 6);
	const desconto = valUnit * qtde > 0 ? arredondar(custoCompra * (n(m.valor_desconto) / (valUnit * qtde)), 3) : 0;
	const custoLiq = arredondar(custoCompra - desconto, 6);

	// IPI: alíquota (A) sobre o custo líquido ou o da compra, conforme a empresa (TIPO_DESC_TRIBUT); senão valor por unidade
	const ipi = m.tipo_tribut_ipi === 'A'
		? (m.tipo_desc_tribut === 'I' ? custoLiq : custoCompra) * (n(m.aliq_val_ipi) / 100)
		: n(m.aliq_val_ipi);

	// ICMS-ST (fora o CST 60 e o CSOSN 500, já retidos antes): Copy(CST, 2, 3) do desktop
	let icmsSub = 0;
	const cst = String(m.cst ?? '').trimEnd().slice(1, 4);
	if (n(m.aliq_subst) > 0 && cst !== '60' && cst !== '500') {
		const icmsProprio = (custoLiq * (n(m.incid_subtr) / 100)) * (n(m.aliq_subtr) / 100);
		let base = n(m.pauta_subst) > 0 ? n(m.pauta_subst) + ipi : (custoLiq * (n(m.incid_subst) / 100)) + ipi;
		const va = arredondar(base * (n(m.marg_subst) / 100), 2);
		base = m.aplic_mva === 'A' ? base + va : va;
		icmsSub = arredondar(base * (n(m.aliq_subst) / 100), 2) - icmsProprio;
	}

	const baseIcms = arredondar(custoLiq * (n(m.inci_icms) / 100), 2);
	const icms = m.regime_tribut === 'N'
		? arredondar(arredondar(baseIcms * (n(m.aliq_icms) / 100), 2) * ((100 - n(m.difer)) / 100), 2)
		: 0;
	const recolhido = arredondar(baseIcms * (n(m.rec_icms) / 100), 2);
	const cofins = arredondar(custoLiq * (n(m.aliq_cofins) / 100), 2);
	const pis = arredondar(custoLiq * (n(m.aliq_pis) / 100), 2);

	let outras = 0;
	let frete = 0;
	let seguro = 0;
	if (qtde > 0) {
		outras = (n(despesas.outras) / qtde) + (n(m.outras_desp) / qtde);
		frete = (n(despesas.frete) / qtde) + (n(m.frete) / qtde);
		seguro = (n(despesas.seguro) / qtde) + (n(m.seguro) / qtde);
	}
	return custoLiq - cofins - pis - icms + recolhido + icmsSub + ipi + outras + frete + seguro;
}

/**
 * TCAD.CustoInventario de um produto. Percorre os movimentos (já na ordem do desktop) e devolve o custo final e o
 * custo de cada movimento (o que vai para mvto_custo_inventario).
 *   tipo 'M' (médio): parte da quantidade e do custo digitado do inventário anterior; a cada compra, média ponderada
 *     com o estoque (estoque ≤ 0: o custo da compra);
 *   tipo 'U' (último custo): os movimentos são só a última compra; custo = custo de aquisição dela (sem compra: 0).
 *   despesasDe(m): despesas das notas que referenciam a compra (despesasReferenciadas).
 */
function custoInventario({ tipo, estoqueInicial = 0, custoInicial = 0, movimentos = [], despesasDe = () => SEM_DESPESA }) {
	const medio = tipo !== 'U';
	let estoque = medio ? n(estoqueInicial) : 0;
	let custo = medio ? arredondar(custoInicial, 6) : 0;
	const custos = [];
	for (const m of movimentos) {
		const qtde = n(m.quantidade);
		if (m.tipo_transacao === 'C') {
			const aquisicao = custoAquisicao(m, despesasDe(m));
			custo = medio && estoque > 0 && estoque + qtde !== 0
				? ((custo * estoque) + (aquisicao * qtde)) / (estoque + qtde)
				: aquisicao;
			custo = arredondar(custo, 6);
		}
		estoque = arredondar(m.ent_sai === 'E' ? estoque + qtde : estoque - qtde, 6);
		custos.push({ chave: Number(m.chave) || 0, item: Number(m.item) || 0, custo });
	}
	return { custo, custos };
}

/** CFOPs (3 últimos dígitos) marcados para o inventário em regras_cfop, por entrada e saída. */
async function cfopsDoInventario(transaction) {
	const pub = bancoEmpresa.banco('publico');
	const linhas = await consultar(`SELECT TRIM(CFOP) cfop, ENT_SAI ent_sai FROM ${pub}.regras_cfop WHERE CONSID_INVENT = 'S'`, {}, transaction);
	const cfops = { E: [], S: [] };
	for (const l of linhas) if (cfops[l.ent_sai] && l.cfop) cfops[l.ent_sai].push(String(l.cfop));
	return cfops;
}

/** Filtro de notas do inventário (empresa, série que gera, período, item não cancelado e CFOP do inventário). */
function filtroNotas(cfops) {
	const partes = [];
	if (cfops.E.length) partes.push("(T.ENT_SAI = 'E' AND SUBSTR(M.CFOP, -3) IN (:cfops_e))");
	if (cfops.S.length) partes.push("(T.ENT_SAI = 'S' AND SUBSTR(M.CFOP, -3) IN (:cfops_s))");
	return `N.FILIAL = :filial AND S.GERAR = 'S' AND M.CANCELADA = 'N'
		AND N.DATA_SAIDA_ENTRADA >= :inicio AND N.DATA_SAIDA_ENTRADA <= :fim
		AND ${partes.length ? `(${partes.join(' OR ')})` : '1 = 0'}`;
}

const JUNCOES = `LEFT JOIN cad_nf N ON N.CODIGO = M.CHAVE_MVTO
	LEFT JOIN series S ON S.CODIGO = N.SERIE
	LEFT JOIN transacoes T ON T.CODIGO = N.TRANSACAO AND T.FILIAL = N.FILIAL`;

/** Quantidade movimentada no período por produto (entradas − saídas) dos tipos escolhidos: Map produto → quantidade. */
async function quantidadesDoPeriodo({ filial, inicio, fim, tipos, cfops }, transaction) {
	const pub = bancoEmpresa.banco('publico');
	const linhas = await consultar(`SELECT M.PRODUTO produto, SUM(IF(T.ENT_SAI = 'E', M.QUANTIDADE, -M.QUANTIDADE)) quantidade
		FROM mvto_produtos M ${JUNCOES}
		LEFT JOIN ${pub}.cad_prod P ON P.CODIGO = M.PRODUTO
		WHERE ${filtroNotas(cfops)} AND M.TIPO IN ('F', 'I') AND P.TIPO IN (:tipos)
		GROUP BY M.PRODUTO`, { filial, inicio, fim, tipos, cfops_e: cfops.E, cfops_s: cfops.S }, transaction);
	return new Map(linhas.map((l) => [Number(l.produto), n(l.quantidade)]));
}

/** Produtos dos tipos escolhidos com a quantidade e o custo digitado no inventário anterior da empresa. */
async function produtosDosTipos({ filial, tipos, anterior }, transaction) {
	const pub = bancoEmpresa.banco('publico');
	const linhas = anterior > 0
		? await consultar(`SELECT P.CODIGO produto, COALESCE(T.QUANTIDADE, 0) qtde_ant, COALESCE(T.CUSTO_DIGIT, 0) custo_ant
			FROM ${pub}.cad_prod P LEFT JOIN itens_inventario T ON T.PRODUTO = P.CODIGO AND T.FILIAL = :filial AND T.INVENTARIO = :anterior
			WHERE P.TIPO IN (:tipos) ORDER BY P.CODIGO`, { filial, tipos, anterior }, transaction)
		: await consultar(`SELECT P.CODIGO produto, 0 qtde_ant, 0 custo_ant FROM ${pub}.cad_prod P WHERE P.TIPO IN (:tipos) ORDER BY P.CODIGO`, { tipos }, transaction);
	return linhas.map((l) => ({ produto: Number(l.produto), qtde_ant: n(l.qtde_ant), custo_ant: n(l.custo_ant) }));
}

const CAMPOS_MOVIMENTO = `N.CODIGO nota, M.CHAVE_MVTO chave, M.ITEM item, M.PRODUTO produto, M.QUANTIDADE quantidade,
	M.VALOR_UNITARIO valor_unitario, M.VALOR_DESCONTO valor_desconto, M.TIPO_TRIBUT_IPI tipo_tribut_ipi, M.ALIQ_VAL_IPI aliq_val_ipi,
	M.CST cst, M.ALIQ_ICMS aliq_icms, M.INCI_ICMS inci_icms, M.REC_ICMS rec_icms, M.DIFER difer, M.ALIQ_SUBST aliq_subst,
	M.INCID_SUBST incid_subst, M.PAUTA_SUBST pauta_subst, M.MARG_SUBST marg_subst, M.APLIC_MVA aplic_mva, M.ALIQ_SUBTR aliq_subtr,
	M.INCID_SUBTR incid_subtr, M.ALIQ_COFINS aliq_cofins, M.ALIQ_PIS aliq_pis, M.OUTRAS_DESP outras_desp, M.FRETE frete, M.SEGURO seguro,
	(M.TOTAL - M.VALOR_DESCONTO) valor_produto, (N.TOTAL_PRODUTOS - N.DESC_PROD) valor_nota,
	T.TIPO tipo_transacao, T.ENT_SAI ent_sai, E.TIPO_DESC_TRIBUT tipo_desc_tribut, E.REGIME_TRIBUT regime_tribut`;

/**
 * Movimentos que entram no custo dos produtos (Map produto → movimentos na ordem do desktop): no custo médio, todos os
 * itens de nota (TIPO F) do período por data e nota; no último custo, só a última compra (transação do tipo C).
 */
async function movimentosDeCusto({ filial, inicio, fim, cfops, tipoCusto, produtos }, transaction) {
	const ultimo = tipoCusto === 'U';
	const linhas = await consultar(`SELECT ${CAMPOS_MOVIMENTO}
		FROM mvto_produtos M ${JUNCOES}
		LEFT JOIN empresas E ON E.FILIAL = N.FILIAL
		WHERE ${filtroNotas(cfops)} AND M.TIPO = 'F' AND M.PRODUTO IN (:produtos)${ultimo ? " AND T.TIPO = 'C'" : ''}
		ORDER BY M.PRODUTO, ${ultimo ? 'N.DATA_SAIDA_ENTRADA DESC, M.CHAVE_MVTO DESC, M.ITEM DESC' : 'N.DATA_SAIDA_ENTRADA, M.CHAVE_MVTO, M.ITEM'}`,
	{ filial, inicio, fim, produtos, cfops_e: cfops.E, cfops_s: cfops.S }, transaction);
	const porProduto = new Map();
	for (const m of linhas) {
		const produto = Number(m.produto);
		if (!porProduto.has(produto)) porProduto.set(produto, []);
		const lista = porProduto.get(produto);
		// Último custo: a primeira linha (LIMIT 1 do desktop)
		if (!ultimo || !lista.length) lista.push(m);
	}
	return porProduto;
}

/**
 * Notas que referenciam as compras (fatur_refer) com as despesas e, de cada uma, o total das notas que ela referencia:
 * { referenciadores: Map nota → [{ referenciador, frete, seguro, outras }], totais: Map referenciador → total }.
 */
async function despesasDasNotas(notas, transaction) {
	const referenciadores = new Map();
	const totais = new Map();
	for (const lote of emLotes([...new Set(notas)].filter((c) => c > 0), LOTE_PRODUTOS)) {
		const linhas = await consultar(`SELECT FR.REFERENCIADO referenciado, FR.REFERENCIADOR referenciador, N.VALOR_FRETE frete,
			N.VALOR_SEGURO seguro, N.VALOR_OUTRAS_DESPESAS outras
			FROM fatur_refer FR LEFT JOIN cad_nf N ON N.CODIGO = FR.REFERENCIADOR
			WHERE N.CANCELADA = 'N' AND FR.REFERENCIADO IN (:notas)`, { notas: lote }, transaction);
		for (const l of linhas) {
			const nota = Number(l.referenciado);
			if (!referenciadores.has(nota)) referenciadores.set(nota, []);
			referenciadores.get(nota).push({ referenciador: Number(l.referenciador), frete: n(l.frete), seguro: n(l.seguro), outras: n(l.outras) });
		}
	}
	const codigos = [...new Set([...referenciadores.values()].flat().map((r) => r.referenciador))];
	for (const lote of emLotes(codigos, LOTE_PRODUTOS)) {
		const linhas = await consultar(`SELECT FR.REFERENCIADOR referenciador, SUM(N.TOTAL_PRODUTOS - N.DESC_PROD) total
			FROM fatur_refer FR LEFT JOIN cad_nf N ON N.CODIGO = FR.REFERENCIADO
			WHERE N.CANCELADA = 'N' AND FR.REFERENCIADOR IN (:codigos) GROUP BY FR.REFERENCIADOR`, { codigos: lote }, transaction);
		for (const l of linhas) totais.set(Number(l.referenciador), n(l.total));
	}
	return { referenciadores, totais };
}

/** Grava (ou atualiza) o custo fiscal de cada movimento percorrido, como o desktop (chave PRODUTO, CHAVE_MVTO, ITEM, TIPO_CUSTO_BASE). */
async function gravarCustosFiscais(filial, tipoCusto, linhas, transaction) {
	for (const lote of emLotes(linhas, LOTE_GRAVACAO)) {
		await executar(`INSERT INTO mvto_custo_inventario (FILIAL, PRODUTO, CHAVE_MVTO, ITEM, CUSTO_FISCAL, TIPO_CUSTO_BASE)
			VALUES ${lote.map(() => '(?, ?, ?, ?, ?, ?)').join(', ')}
			ON DUPLICATE KEY UPDATE CUSTO_FISCAL = VALUES(CUSTO_FISCAL)`,
		lote.flatMap((l) => [filial, l.produto, l.chave, l.item, arredondar(l.custo, 7), tipoCusto]), transaction);
	}
}

/**
 * Custo (CustoInventario × multiplicador) de produtos que já têm a quantidade e o custo do inventário anterior
 * ([{ produto, qtde_ant, custo_ant }], até LOTE_PRODUTOS por vez). Grava o custo fiscal dos movimentos percorridos
 * (mvto_custo_inventario) na transação de quem chama; gravar = false só calcula (consultas). Devolve { custos: Map
 * produto → custo, movimentos }.
 */
async function custosDoLote({ filial, inicio, fim, cfops, tipoCusto, multiplicador, lote, gravar = true }, transaction) {
	const custos = new Map();
	if (!lote.length) return { custos, movimentos: 0 };
	const porProduto = await movimentosDeCusto({ filial, inicio, fim, cfops, tipoCusto, produtos: lote.map((p) => p.produto) }, transaction);
	const compras = [...porProduto.values()].flat().filter((m) => m.tipo_transacao === 'C').map((m) => Number(m.nota));
	const { referenciadores, totais } = await despesasDasNotas(compras, transaction);
	const despesasDe = (m) => {
		const refs = referenciadores.get(Number(m.nota));
		return refs ? despesasReferenciadas({ valorProduto: m.valor_produto, valorNota: m.valor_nota, referenciadores: refs, totais }) : SEM_DESPESA;
	};
	const custosFiscais = [];
	for (const p of lote) {
		const lista = porProduto.get(p.produto) || [];
		const r = custoInventario({ tipo: tipoCusto, estoqueInicial: p.qtde_ant, custoInicial: p.custo_ant, movimentos: lista, despesasDe });
		custos.set(p.produto, arredondar(r.custo * multiplicador, 7));
		r.custos.forEach((c) => custosFiscais.push({ produto: p.produto, ...c }));
	}
	if (gravar) await gravarCustosFiscais(filial, tipoCusto, custosFiscais, transaction);
	return { custos, movimentos: custosFiscais.length };
}

/**
 * Itens do inventário novo: quantidade (anterior + movimentos) e custo (CustoInventario × multiplicador) de cada produto
 * dos tipos escolhidos com quantidade diferente de zero. Grava o custo fiscal dos movimentos (mvto_custo_inventario) na
 * transação de quem chama. Devolve { itens: [{ produto, quantidade, custo }], produtos (quantos dos tipos), movimentos }.
 */
async function calcularItens({ filial, inicio, fim, tipos, tipoCusto, multiplicador, anterior = 0 }, transaction) {
	const cfops = await cfopsDoInventario(transaction);
	const quantidades = await quantidadesDoPeriodo({ filial, inicio, fim, tipos, cfops }, transaction);
	const produtos = await produtosDosTipos({ filial, tipos, anterior }, transaction);

	const comQuantidade = [];
	for (const p of produtos) {
		const quantidade = arredondar(n(quantidades.get(p.produto)) + p.qtde_ant, 7);
		if (quantidade !== 0) comQuantidade.push({ ...p, quantidade });
	}

	const itens = [];
	let movimentos = 0;
	for (const lote of emLotes(comQuantidade, LOTE_PRODUTOS)) {
		const r = await custosDoLote({ filial, inicio, fim, cfops, tipoCusto, multiplicador, lote }, transaction);
		for (const p of lote) itens.push({ produto: p.produto, quantidade: p.quantidade, custo: r.custos.get(p.produto) });
		movimentos += r.movimentos;
	}
	return { itens, produtos: produtos.length, movimentos };
}

/**
 * Custo fiscal (CustoInventario × multiplicador) de uma lista de produtos, sem filtro de tipo: parte da quantidade e do
 * custo digitado no inventário anterior da empresa e percorre as notas do período. Usado pelo inventário a partir de
 * balanços (services/contabil/inventario_balanco.js). Devolve { custos: Map produto → custo, movimentos }.
 */
async function custosDosProdutos({ filial, inicio, fim, tipoCusto, multiplicador, anterior = 0, produtos, gravar = true }, transaction) {
	const cfops = await cfopsDoInventario(transaction);
	const custos = new Map();
	let movimentos = 0;
	for (const codigos of emLotes([...new Set(produtos.map(Number))].filter((p) => p > 0), LOTE_PRODUTOS)) {
		const ant = anterior > 0
			? await consultar(`SELECT PRODUTO produto, QUANTIDADE qtde_ant, CUSTO_DIGIT custo_ant FROM itens_inventario
				WHERE FILIAL = :filial AND INVENTARIO = :anterior AND PRODUTO IN (:codigos)`, { filial, anterior, codigos }, transaction)
			: [];
		const doAnterior = new Map(ant.map((l) => [Number(l.produto), l]));
		const lote = codigos.map((produto) => ({
			produto, qtde_ant: n(doAnterior.get(produto)?.qtde_ant), custo_ant: n(doAnterior.get(produto)?.custo_ant),
		}));
		const r = await custosDoLote({ filial, inicio, fim, cfops, tipoCusto, multiplicador, lote, gravar }, transaction);
		r.custos.forEach((v, k) => custos.set(k, v));
		movimentos += r.movimentos;
	}
	return { custos, movimentos };
}

module.exports = {
	SEM_DESPESA, despesasReferenciadas, custoAquisicao, custoInventario, cfopsDoInventario, quantidadesDoPeriodo, produtosDosTipos,
	movimentosDeCusto, despesasDasNotas, gravarCustosFiscais, custosDoLote, calcularItens, custosDosProdutos, emLotes, filtroNotas, JUNCOES,
};
