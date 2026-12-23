/*
 * Serviço único de custos e preços. Toda gravação de custo do produto, preço por tabela, desconto máximo, margem
 * do produto, preço por grade, histórico do custo e log de preços passa por aqui (ver api/CLAUDE.md, "Custos e
 * preços: gravação só pelo serviço único" e o README desta pasta).
 */
const calculo = require('./calculo');
const tabelas = require('./tabelas');
const custoMedio = require('./custo_medio');
const bloqueio = require('./bloqueio');
const extensoes = require('./extensoes');
const reajuste = require('./reajuste');
const produto = require('./produto');
const grade = require('./grade');
const recalculoTabelas = require('./recalculo_tabelas');
const venda = require('./venda');
const notaEntrada = require('./nota_entrada');
const { emTransacao } = require('./banco');

/**
 * Recalcula e grava o custo e os preços de um produto (desbloqueio "Desbloquear e atualizar", reajuste pelo custo).
 * @param {{produto:number, novoCusto:number, precosManuais?:Object<number,number>, desbloquear?:boolean, ultRecalc?:boolean,
 *          historico?:object}} d
 * @param {{transaction?:object, usuario?:number, origem:'RC'|'RA'|string, chave?:number}} opcoes
 * @returns {Promise<{ctx:object, novas:Array<object>}>}
 */
async function atualizarCustoEPrecos(d, { transaction = null, usuario = 0, origem = 'RC', chave = 0 } = {}) {
	return emTransacao(transaction, async (t) => {
		const ctx = await tabelas.contexto(d.produto, { transaction: t });
		if (!ctx) throw new Error(`Produto ${d.produto} não encontrado.`);
		await custoMedio.gravarCusto({
			produto: d.produto, custoMedio: d.novoCusto, ultRecalc: d.ultRecalc ? true : undefined,
			bloqueado: d.desbloquear ? false : undefined, historico: d.historico,
		}, { transaction: t, origem });
		const novas = tabelas.recalcular(ctx, d.novoCusto, { precosManuais: d.precosManuais || {} });
		await tabelas.gravar(ctx, novas, { transaction: t, usuario, origem, chave });
		return { ctx, novas };
	});
}

/**
 * Custo médio pela composição (cadastro de produtos, 009.24): grava o custo calculado por custoMedio.custoPelaComposicao,
 * recalcula as tabelas de preços do produto (como o desktop avisa: "atualização de todos os Preços de Venda ou Lucros
 * deste produto em todas as Tabelas") e atualiza em cascata os compostos que usam o produto (AtualizarCustoComposto,
 * chamado pelo CadProdutos.pas:5866 quando o custo muda). Sem estrutura ou sem diferença, não grava nada.
 * @returns {Promise<null|object>} o cálculo + { alterado, tabelas, compostos }
 */
async function atualizarCustoPelaComposicao(produto, { transaction = null, usuario = 0 } = {}) {
	return emTransacao(transaction, async (t) => {
		const c = await custoMedio.custoPelaComposicao(produto, { transaction: t });
		if (!c || !c.temEstrutura || !(Math.abs(c.novoCusto - c.custoAtual) > 1e-7)) return c ? { ...c, alterado: false, tabelas: [], compostos: [] } : null;
		const { novas } = await atualizarCustoEPrecos({ produto: c.produto, novoCusto: c.novoCusto }, { transaction: t, usuario, origem: 'CP' });
		const { atualizados, pendencia } = await custoMedio.atualizarCompostos(c.produto, { transaction: t, usuario });
		return { ...c, alterado: true, tabelas: novas.filter((n) => n.alterou).map((n) => n.tabela), compostos: atualizados, pendencia };
	});
}

module.exports = {
	calculo, tabelas, custoMedio, bloqueio, extensoes, reajuste, produto, grade,
	// Tabelas de preços: copiar para outra, atualizar pela base e atualizar as dependentes
	recalculoTabelas,
	// preço de venda do item para o cliente (só leitura): orçamento, pedido e OS do SAX Web e aplicativo
	venda,
	// custos dos produtos pela nota de entrada de compra (e desfazer na exclusão da nota)
	notaEntrada,
	// atalhos mais usados
	atualizarCustoEPrecos,
	atualizarCustoPelaComposicao,
	gravarCusto: custoMedio.gravarCusto,
	gravarPrecoManual: tabelas.gravarPrecoManual,
	criarLinhasTabela: tabelas.criarLinhasTabela,
	duplicarTabela: tabelas.duplicarTabela,
	excluirVinculosTabela: tabelas.excluirVinculosTabela,
	excluirPrecosProduto: tabelas.excluirPrecosProduto,
	duplicarPrecosProduto: tabelas.duplicarPrecosProduto,
	desvincularUnidade: tabelas.desvincularUnidade,
	gravarPrecoGrade: tabelas.gravarPrecoGrade,
	excluirPrecosGrade: tabelas.excluirPrecosGrade,
	gravarLinhasTabela: tabelas.gravarLinhasTabela,
	gravarDescontoMaximo: tabelas.gravarDescontoMaximo,
	trocarMargensProduto: tabelas.trocarMargensProduto,
};
