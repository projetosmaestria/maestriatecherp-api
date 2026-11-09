const { QueryTypes } = require('sequelize');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * UNIDADES DE MEDIDA NO ESTOQUE (regras do SAX desktop, ver CLAUDE.md da API "Estoque: gravação só pela rotina única").
 *
 *   publico.unid_prod        unidades do produto: FATOR_QTDE = quantas unidades base (a de fator 1) cabem nela;
 *                            PADR_ENT/PADR_SAI = padrão de entrada/saída; FRACIONAVEL = 'N' só aceita quantidade inteira.
 *   principal.mvto_produtos  QUANTIDADE já gravada NA UNIDADE BASE (quantidade do documento × FATOR_QTDE, NF.pas);
 *                            VALOR_UNITARIO, CUSTO_MEDIO e ULT_CUSTO por unidade base. A quantidade do documento é
 *                            QUANTIDADE / FATOR_QTDE (como o desktop lê em ACERTOS.pas, ConsNF.pas, funSaldoMovimento).
 *   principal.prod_setor     saldo na unidade ligada ao setor (padrão de entrada); ESTOQUE × FATOR_QTDE = unidade base.
 *
 * Nunca multiplique mvto_produtos.QUANTIDADE pelo fator outra vez (o erro das consultas corrigido em 07/11/2026).
 * Em pedidos e orçamentos (pro_orca, pro_comp...) a QUANTIDADE fica na unidade do documento: lá × FATOR_QTDE está certo.
 */

const numero = (v) => Number(v) || 0;
const fator = (v) => numero(v) || 1;

/** RoundDec do desktop: arredonda (meio para cima, longe do zero) em `casas` casas. */
function arredondar(valor, casas = 7) {
	const c = Math.min(Math.max(parseInt(casas, 10) || 0, 0), 10);
	const n = numero(valor);
	const m = 10 ** c;
	return Math.sign(n) * Math.round(Math.abs(n) * m + 1e-9) / m;
}

/** Trunca em `casas` casas (o desktop trunca a quantidade do item em 7 casas antes de multiplicar pelo fator). */
function truncar(valor, casas = 7) {
	const m = 10 ** casas;
	return Math.trunc(numero(valor) * m + Math.sign(numero(valor)) * 1e-9) / m;
}

/** Quantidade do documento → unidade base, como o desktop grava mvto_produtos.QUANTIDADE: RoundDec(qtd × fator, DEC_QTDE). */
function quantidadeBase(quantidadeDocumento, fatorQtde, casas = 7) {
	return arredondar(truncar(quantidadeDocumento, 7) * fator(fatorQtde), casas);
}

/** Unidade base (mvto_produtos.QUANTIDADE) → quantidade do documento. Fator 0/nulo vale 1. */
function quantidadeDocumento(quantidadeBaseMvto, fatorQtde) {
	return arredondar(numero(quantidadeBaseMvto) / fator(fatorQtde), 7);
}

/** Expressões SQL das quantidades de mvto_produtos (alias `t`). */
const sql = {
	base: (t = 'm') => `${t}.QUANTIDADE`,
	documento: (t = 'm') => `(${t}.QUANTIDADE / IFNULL(NULLIF(${t}.FATOR_QTDE, 0), 1))`,
	/** Unitário por unidade do documento (VALOR_UNITARIO é gravado por unidade base). */
	unitarioDocumento: (t = 'm') => `(${t}.VALOR_UNITARIO * IFNULL(NULLIF(${t}.FATOR_QTDE, 0), 1))`,
	/** Fator do movimento (0/nulo vale 1). */
	fator: (t = 'm') => `IFNULL(NULLIF(${t}.FATOR_QTDE, 0), 1)`,
	/**
	 * Sigla da unidade base do produto (a de fator 1; sem ela, a primeira cadastrada). `produto` é a expressão SQL do
	 * código do produto (ex.: 'm.PRODUTO'). Use junto com `base()` e com somas de QUANTIDADE de vários movimentos.
	 */
	siglaBase: (produto = 'm.PRODUTO') => `(SELECT TRIM(ub.SIGLA) FROM \`${bancoEmpresa.prefixo()}_publico\`.unid_prod ub
		WHERE ub.PRODUTO = ${produto} ORDER BY ABS(IFNULL(NULLIF(ub.FATOR_QTDE, 0), 1) - 1) < 0.0000001 DESC, ub.ITEM LIMIT 1)`,
	/**
	 * Colunas de um item de mvto_produtos para exibição: quantidade/unidade/unitário NA UNIDADE DO DOCUMENTO e, ao lado,
	 * a quantidade na unidade base com a sigla dela (quantidade_base, unidade_base) e o fator.
	 */
	colunasItem: (t = 'm', { unitario = 'unitario' } = {}) => [
		`${sql.documento(t)} quantidade`, `TRIM(${t}.UNIDADE) unidade`, `${sql.unitarioDocumento(t)} ${unitario}`,
		`${sql.fator(t)} fator`, `${t}.QUANTIDADE quantidade_base`, `${sql.siglaBase(`${t}.PRODUTO`)} unidade_base`,
	].join(', '),
	/** Saldo de prod_setor na unidade base: ESTOQUE × fator da linha; linha com fator 0 usa o da unidade ligada (ou 1). */
	saldoBase: (ps = 'ps', u = 'ups') => `(${ps}.ESTOQUE * IF(${ps}.FATOR_QTDE > 0, ${ps}.FATOR_QTDE, IF(IFNULL(${u}.FATOR_QTDE, 0) > 0, ${u}.FATOR_QTDE, 1)))`,
};

/**
 * Campos de exibição de um item lido com `sql.colunasItem()`: quantidade e unidade do documento, quantidade na
 * unidade base e a sigla dela (quando a unidade do documento já é a base, unidade_base = unidade) e o fator.
 */
function camposItem(l = {}) {
	const unidade = String(l.unidade || '').trim();
	return {
		quantidade: arredondar(l.quantidade, 7), unidade, fator: fator(l.fator),
		quantidade_base: numero(l.quantidade_base), unidade_base: String(l.unidade_base || '').trim() || unidade,
	};
}

/**
 * Casas decimais da quantidade (DEC_QTDE do desktop, NF.pas): a da transação (DECIMAL_PROD_QTDE > -1); sem ela, a da
 * empresa conforme o tipo da transação (V = DECIMAL_PROD_QTDE_VENDAS, C = DECIMAL_PROD_QTDE_COMPRAS, outros =
 * DECIMAL_PROD_QTDE). Sem nada, 7 (o máximo que mvto_produtos guarda).
 */
function casasQuantidade({ transacao = null, empresa = null } = {}) {
	const lido = (v) => (v === null || v === undefined || v === '' ? null : parseInt(v, 10));
	const t = transacao || {};
	const daTransacao = lido(t.decimal_prod_qtde ?? t.DECIMAL_PROD_QTDE);
	if (daTransacao !== null && daTransacao > -1) return Math.min(daTransacao, 7);
	const e = empresa || {};
	const tipo = String(t.tipo ?? t.TIPO ?? '').toUpperCase();
	const coluna = tipo === 'V' ? 'decimal_prod_qtde_vendas' : tipo === 'C' ? 'decimal_prod_qtde_compras' : 'decimal_prod_qtde';
	const daEmpresa = lido(e[coluna] ?? e[coluna.toUpperCase()]);
	return daEmpresa !== null && daEmpresa >= 0 ? Math.min(daEmpresa, 7) : 7;
}

/** Casas decimais de um número digitado (até 10). */
function casasDe(valor) {
	const n = numero(valor);
	for (let c = 0; c <= 10; c++) if (Math.abs(n * 10 ** c - Math.round(n * 10 ** c)) < 1e-7 * 10 ** c) return c;
	return 10;
}

/**
 * Confere a quantidade digitada contra a unidade e as casas da transação/empresa, como a tela de notas do desktop
 * (NF.pas: unidade FRACIONAVEL = 'N' aceita só inteiro; nas demais, até DEC_QTDE casas). Devolve a mensagem ou null.
 */
function conferirQuantidade({ quantidade, unidade = {}, casas = 7, rotulo = 'A quantidade' }) {
	const sigla = String(unidade.sigla || unidade.SIGLA || '').trim();
	const fracionavel = String(unidade.fracionavel || unidade.FRACIONAVEL || 'S').toUpperCase() !== 'N';
	if (!fracionavel && casasDe(quantidade) > 0) return `${rotulo} deve ser um número inteiro: a unidade ${sigla || 'escolhida'} não é fracionável (Cadastro de produtos > Unidades de medida).`;
	if (fracionavel && casasDe(quantidade) > casas) {
		const limite = casas === 0 ? 'só números inteiros' : `no máximo ${casas} ${casas === 1 ? 'casa decimal' : 'casas decimais'}`;
		return `${rotulo} aceita ${limite} (casas decimais da quantidade da transação ou, sem elas, de Empresas > Parâmetros da empresa).`;
	}
	return null;
}

/**
 * Custo do movimento F, como o desktop grava (NF.pas): custo do produto por unidade base, em 6 casas
 * (RoundDec(custo × fator / fator, 6)); produto indexado usa o custo × índice de Parâmetros.
 */
function custoDoMovimento(produto = {}, { indice = 1 } = {}) {
	const indexado = String(produto.indexado ?? produto.INDEXADO ?? '').toUpperCase() === 'S';
	const multiplicador = indexado && numero(indice) > 0 ? numero(indice) : 1;
	return {
		custoMedio: arredondar(numero(produto.custo_medio ?? produto.CUSTO_MEDIO) * multiplicador, 6),
		ultCusto: arredondar(numero(produto.ult_custo ?? produto.ULT_CUSTO) * multiplicador, 6),
	};
}

/** Ordem das unidades de um produto para um uso: 'entrada' (padrão de entrada primeiro), 'saida' ou 'base' (fator 1). */
function ordenar(unidades, uso = 'entrada') {
	const chave = (u) => {
		const f = fator(u.fator_qtde ?? u.FATOR_QTDE);
		const ent = String(u.padr_ent ?? u.PADR_ENT) === 'S';
		const sai = String(u.padr_sai ?? u.PADR_SAI) === 'S';
		const item = numero(u.item ?? u.ITEM);
		if (uso === 'saida') return [sai ? 0 : 1, Math.abs(f - 1) < 1e-7 ? 0 : 1, item];
		if (uso === 'base') return [Math.abs(f - 1) < 1e-7 ? 0 : 1, ent ? 0 : 1, item];
		return [ent ? 0 : 1, Math.abs(f - 1) < 1e-7 ? 0 : 1, item];
	};
	return [...unidades].sort((a, b) => {
		const x = chave(a);
		const y = chave(b);
		for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i];
		return 0;
	});
}

/** Formato público de uma linha de unid_prod (listagens da API, telas da web e do aplicativo). */
function formatar(u) {
	return {
		id: numero(u.CODIGO ?? u.codigo), item: numero(u.ITEM ?? u.item), sigla: String(u.SIGLA ?? u.sigla ?? '').trim(),
		descricao: String(u.DESCRICAO ?? u.descricao ?? '').trim(), fator_qtde: fator(u.FATOR_QTDE ?? u.fator_qtde),
		fator_val: fator(u.FATOR_VAL ?? u.fator_val), padr_ent: String(u.PADR_ENT ?? u.padr_ent ?? 'N'), padr_sai: String(u.PADR_SAI ?? u.padr_sai ?? 'N'),
		fracionavel: String(u.FRACIONAVEL ?? u.fracionavel ?? 'S'),
	};
}

/** Unidades de vários produtos: Map(produto => [unidades formatadas, padrão de entrada primeiro]). */
async function doProdutos(seq, produtos, opcoes = {}) {
	const mapa = new Map();
	const ids = [...new Set((produtos || []).map(numero).filter(Boolean))];
	if (!ids.length) return mapa;
	const linhas = await seq.query(`SELECT CODIGO, PRODUTO, ITEM, SIGLA, DESCRICAO, FATOR_QTDE, FATOR_VAL, PADR_ENT, PADR_SAI, FRACIONAVEL
		FROM \`${bancoEmpresa.prefixo()}_publico\`.unid_prod WHERE PRODUTO IN (:ids) ORDER BY PRODUTO, ITEM`,
	{ type: QueryTypes.SELECT, replacements: { ids }, transaction: opcoes.transaction });
	for (const l of linhas) {
		const p = numero(l.PRODUTO);
		if (!mapa.has(p)) mapa.set(p, []);
		mapa.get(p).push(formatar(l));
	}
	for (const [p, lista] of mapa) mapa.set(p, ordenar(lista, opcoes.uso || 'entrada'));
	return mapa;
}

module.exports = {
	arredondar, truncar, quantidadeBase, quantidadeDocumento, sql, camposItem, casasQuantidade, casasDe, conferirQuantidade,
	custoDoMovimento, ordenar, formatar, doProdutos,
};
