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

module.exports = {
	calculo, tabelas, custoMedio, bloqueio, extensoes, reajuste,
	// atalhos mais usados
	atualizarCustoEPrecos,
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
