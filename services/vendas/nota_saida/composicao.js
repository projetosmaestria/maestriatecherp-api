const b = require('../../financeiro/baixa/banco');

/*
 * Composição padrão dos produtos da nota de saída manual (decisão 9 de 23/12/2026, automática e sem telas): como o SAX
 * desktop ao gravar o faturamento (NF.pas), cada item com estrutura no cadastro (com_prod) grava em comp_nf os
 * componentes do primeiro nível, com a quantidade da estrutura × a do item na unidade base. É só o registro da
 * composição, usado nos relatórios (notas fiscais e projetos): não movimenta o estoque dos componentes nem usa a perda.
 * Quem não grava: a complementar (só valores), a nota de débito e o SAX PDV (no desktop, só o faturamento grava).
 */

const num = (v) => Number(v) || 0;
const r6 = (v) => Math.round((num(v) + Number.EPSILON) * 1e6) / 1e6;

/** Linhas de comp_nf. itens: os da nota, na ordem (item = posição + 1); estrutura: linhas de com_prod. */
function linhasDaComposicao(itens, estrutura) {
	const porProduto = new Map();
	for (const e of estrutura) {
		if (!(num(e.SUBPRODUTO) > 0)) continue;
		if (!porProduto.has(num(e.PRODUTO))) porProduto.set(num(e.PRODUTO), []);
		porProduto.get(num(e.PRODUTO)).push(e);
	}
	return itens.flatMap((p, indice) => {
		const base = num(p.quantidade) * (num(p.unid && p.unid.fatorQtde) || 1);
		if (!(base > 0)) return [];
		return (porProduto.get(num(p.produto)) || []).map((e) => ({
			item: indice + 1, seq: num(e.SEQ), subproduto: num(e.SUBPRODUTO), quantidade: r6(num(e.QUANTIDADE) * base),
		}));
	});
}

/** Grava a composição padrão dos itens da nota, na transação dela. Devolve quantas linhas gravou. */
async function gravarComposicao(t, { c, nota }) {
	if (c.complementar || c.notaDebito || c.perfil || !c.produtos.length) return 0;
	const estrutura = await b.consultar(`SELECT PRODUTO, SEQ, SUBPRODUTO, QUANTIDADE FROM ${b.PUB()}.com_prod
		WHERE PRODUTO IN (:produtos) ORDER BY PRODUTO, SEQ`, { produtos: [...new Set(c.produtos.map((p) => num(p.produto)))] }, t);
	const linhas = linhasDaComposicao(c.produtos, estrutura);
	if (!linhas.length) return 0;
	await b.executar(`INSERT INTO ${b.PRI()}.comp_nf (CHAVE_MVTO, SEQUENCIA, SEQ, SUBPRODUTO, QUANTIDADE) VALUES :linhas`,
		{ linhas: linhas.map((l) => [nota, l.item, l.seq, l.subproduto, l.quantidade]) }, t);
	return linhas.length;
}

module.exports = { gravarComposicao, linhasDaComposicao };
