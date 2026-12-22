/*
 * Contas dos direitos autorais, sem banco (SAX desktop: u_cadastroApuracaoDireitosAutorais.pas Distribuir_Comissao e
 * u_cadastroComissaoDireitosAutorais.pas).
 */

const num = (v) => Number(v) || 0;
const r2 = (v) => Math.round((num(v) + Number.EPSILON) * 100) / 100;

// Retenções da comissão do autor, em % da base (fixas no desktop)
const TRIBUTOS = { irrf: 1.5, pis: 0.65, cofins: 3, csll: 1 };

/**
 * Base de cálculo do autor numa parcela da nota: o total do produto dividido pelas parcelas, menos o que o cadastro do
 * produto manda descontar (comissão do vendedor, desconto do item e ICMS).
 *
 * O desktop divergia de si mesmo: ao apurar, dividia a comissão do vendedor só pelas parcelas; ao refazer, só pelos
 * produtos da nota; e o ICMS inteiro saía de cada parcela. Aqui vale uma conta só: tudo é dividido pelas parcelas, e a
 * comissão do vendedor, que é da nota toda, também pelos produtos dela.
 * @param {object} l { valor_produto, valor_desconto, valor_icms, comissao_vendedor, parcelas, produtos_nota, considera_* }
 * @returns {{ base: number, comissao_vendedor: number, desconto: number, icms: number }}
 */
function basePorParcela(l) {
	const parcelas = Math.max(1, num(l.parcelas));
	const comissao = l.considera_comissao === 'S' ? num(l.comissao_vendedor) / (parcelas * Math.max(1, num(l.produtos_nota))) : 0;
	const desconto = l.considera_descontos === 'S' ? num(l.valor_desconto) / parcelas : 0;
	const icms = l.considera_impostos === 'S' ? num(l.valor_icms) / parcelas : 0;
	return { base: r2(num(l.valor_produto) / parcelas - comissao - desconto - icms), comissao_vendedor: r2(comissao), desconto: r2(desconto), icms: r2(icms) };
}

/** Linhas a gravar na apuração: só autor com base positiva. */
const linhasApuradas = (linhas) => linhas.map((l) => ({ ...l, ...basePorParcela(l) })).filter((l) => l.base > 0 && num(l.autor_id) > 0);

const chaveComissao = (l) => [l.projeto_id, l.atividade_id, l.produto_id, l.autor_id].map(num).join('|');

/**
 * Agrupa os itens apurados em comissões (projeto + atividade + produto + autor). O desktop usava o percentual do
 * primeiro item para o grupo todo; aqui percentuais diferentes formam comissões separadas.
 */
function agrupar(itens) {
	const grupos = new Map();
	for (const i of itens) {
		const chave = `${chaveComissao(i)}|${num(i.perc_comis)}`;
		if (!grupos.has(chave)) {
			grupos.set(chave, {
				projeto_id: num(i.projeto_id), atividade_id: num(i.atividade_id), produto_id: num(i.produto_id), autor_id: num(i.autor_id),
				projeto: i.projeto || '', atividade: i.atividade || '', produto: i.produto || '', autor: i.autor || '', percentual: num(i.perc_comis), vendas: 0, itens: [],
			});
		}
		const g = grupos.get(chave);
		g.vendas = r2(g.vendas + num(i.valor_base));
		g.itens.push(i);
	}
	return [...grupos.values()];
}

/** Comissão do autor: (vendas − despesas do projeto) × percentual, menos as retenções. Sem saldo positivo, nada a pagar. */
function calcularComissao({ vendas, despesas, percentual }) {
	const saldo = r2(num(vendas) - num(despesas));
	const comissao = saldo > 0 ? r2((saldo * num(percentual)) / 100) : 0;
	const tributos = Object.fromEntries(Object.entries(TRIBUTOS).map(([nome, aliquota]) => [nome, r2((comissao * aliquota) / 100)]));
	const pagar = r2(comissao - Object.values(tributos).reduce((s, v) => s + v, 0));
	return { saldo, comissao, ...tributos, pagar };
}

/** Situação da comissão: ABERTA (lote não finalizado), A_PAGAR (com título) ou PAGA. */
const situacaoComissao = (l) => (!num(l.usuario_finalizacao) ? 'ABERTA' : num(l.valor_pago) > 0 ? 'PAGA' : 'A_PAGAR');

/** Documento do título: DA + produto/autor/lote/mmaaaa; sem o lote quando passa de 20 caracteres. */
function documento({ produto_id: produto, autor_id: autor, lote, inicio }) {
	const tres = (v) => String(num(v)).padStart(3, '0');
	const periodo = `${String(inicio).slice(5, 7)}${String(inicio).slice(0, 4)}`;
	const completo = `DA${tres(produto)}/${tres(autor)}/${tres(lote)}/${periodo}`;
	return completo.length > 20 ? `DA${tres(produto)}/${tres(autor)}/${periodo}` : completo;
}

module.exports = { TRIBUTOS, num, r2, basePorParcela, linhasApuradas, agrupar, calcularComissao, situacaoComissao, documento, chaveComissao };
