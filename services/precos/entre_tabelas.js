const { PUB, XLOG, consultar, executar, emTransacao, colunas, agora } = require('./banco');
const tabelas = require('./tabelas');
const extensoes = require('./extensoes');

/*
 * Ações entre tabelas de preços (menu de contexto da consulta do SAX desktop, TabPrecos.pas):
 *   - atualizarPelaBase: refaz os preços de uma tabela dependente a partir da tabela base e do reajuste cadastrado
 *     ("Atualizar tabela de preços a partir da tabela base" e, para cada dependente, "Atualizar tabelas dependentes").
 *     Como o desktop, percorre os produtos da base e recalcula só a tabela dependente; a base não muda.
 *   - copiarPrecos: troca as linhas de preço da tabela de destino pelas da origem ("Copiar para").
 * Ao contrário do desktop, só grava (e só registra em log_prod) o que mudou.
 */

const LOTE = 200;

/** Produtos da tabela base que também estão na dependente (o desktop também não cria a linha que falta). */
async function produtosDaBase(tabela, base) {
	return (await consultar(`SELECT b.PRODUTO produto FROM ${PUB()}.prod_tabprecos b
		JOIN ${PUB()}.prod_tabprecos d ON d.PRODUTO = b.PRODUTO AND d.TABELA = :tabela AND d.LIG_PROD_REFERENCIA = 0
		JOIN ${PUB()}.cad_prod p ON p.CODIGO = b.PRODUTO
		WHERE b.TABELA = :base AND b.LIG_PROD_REFERENCIA = 0 ORDER BY b.PRODUTO`, { tabela, base })).map((l) => Number(l.produto));
}

/**
 * Atualiza uma tabela dependente pela tabela base dela.
 * @param {{tabela:number, base:number}} d
 * @param {{usuario?:number}} opcoes
 * @returns {Promise<{produtos:number, alterados:number, falhas:string[]}>} cada lote de produtos é uma transação
 */
async function atualizarPelaBase({ tabela, base }, { usuario = 0 } = {}) {
	const produtos = await produtosDaBase(tabela, base);
	const resultado = { produtos: produtos.length, alterados: 0, falhas: [] };
	for (let i = 0; i < produtos.length; i += LOTE) {
		const lote = produtos.slice(i, i + LOTE);
		try {
			resultado.alterados += await emTransacao(null, async (transaction) => {
				let gravados = 0;
				for (const ctx of (await tabelas.contexto(lote, { transaction })).values()) {
					const novas = tabelas.recalcular(ctx, ctx.produto.custo, { tabelas: [tabela] });
					gravados += await tabelas.gravar(ctx, novas, { transaction, usuario, origem: 'RC', somenteAlteradas: true });
				}
				return gravados;
			});
		} catch (erro) {
			resultado.falhas.push(`produtos ${lote[0]} a ${lote[lote.length - 1]}: ${String((erro && erro.message) || erro).slice(0, 120)}`);
		}
	}
	return resultado;
}

const MUDOU = 'd.CODIGO IS NULL OR o.PRECO <> d.PRECO OR o.LBV <> d.LBV OR o.PROMOCAO <> d.PROMOCAO';

/**
 * Troca os preços da tabela de destino pelos da origem (e, se pedido, os descontos máximos), na transação de quem chama.
 * O log de preços (origem RA) recebe os produtos em que o preço, o LBV ou a promoção mudou.
 * @returns {Promise<number[]>} produtos que mudaram (para avisar as integrações depois da transação)
 */
async function copiarPrecos(origem, destino, { colunasPreco, colunasDesconto = [], transaction, usuario = 0 }) {
	const repl = { origem, destino };
	const mudaram = (await consultar(`SELECT o.PRODUTO produto FROM ${PUB()}.prod_tabprecos o
		LEFT JOIN ${PUB()}.prod_tabprecos d ON d.TABELA = :destino AND d.PRODUTO = o.PRODUTO AND d.LIG_PROD_REFERENCIA = 0
		WHERE o.TABELA = :origem AND o.LIG_PROD_REFERENCIA = 0 AND (${MUDOU})`, repl, transaction)).map((l) => Number(l.produto));
	await executar(`DELETE FROM ${PUB()}.prod_tabprecos WHERE TABELA = :destino`, repl, transaction);
	if (colunasDesconto.length) await executar(`DELETE FROM ${PUB()}.descmax_prod WHERE TABELA = :destino`, repl, transaction);
	const existentes = await colunas(PUB(), 'prod_tabprecos', transaction);
	await tabelas.duplicarTabela(origem, destino, { colunasPreco: colunasPreco.filter((c) => existentes.has(c)), colunasDesconto, transaction });
	const { indice } = await tabelas.configuracao(transaction);
	for (let i = 0; i < mudaram.length; i += 1000) {
		await executar(`INSERT INTO ${XLOG()}.log_prod (DATA, HORA, PRODUTO, TABELA, USUARIO, CHAVE_ORIGEM, ORIGEM, CUSTO_MEDIO, ULT_CUSTO, PRECO, COMP_MARGEM, LBV, PROMOCAO, VALID_PROM, INDICE)
			SELECT :data, :hora, n.PRODUTO, n.TABELA, :usuario, :origem, 'RA', p.CUSTO_MEDIO, p.ULT_CUSTO, n.PRECO, IFNULL(n.PERC_MARGEM_ADICIONAL_VENDA, 0),
				GREATEST(-9999999, LEAST(9999999, n.LBV)), n.PROMOCAO, n.VALID_PROM, :indice
			FROM ${PUB()}.prod_tabprecos n JOIN ${PUB()}.cad_prod p ON p.CODIGO = n.PRODUTO
			WHERE n.TABELA = :destino AND n.LIG_PROD_REFERENCIA = 0 AND n.PRODUTO IN (:lote)`,
		{ ...repl, ...agora(), usuario: Number(usuario) || 0, indice, lote: mudaram.slice(i, i + 1000) }, transaction);
	}
	return mudaram;
}

/** Põe na fila das integrações o preço dos produtos que mudaram (depois da gravação, fora da transação). */
async function avisarIntegracoes(produtos, tabela) {
	for (const produto of produtos) await extensoes.aoGravarPreco({ produto, tabelas: [tabela], origem: 'RA', transaction: null });
}

module.exports = { atualizarPelaBase, copiarPrecos, avisarIntegracoes };
