const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;

/*
 * Empresas com a Integração Precode ativa (empresas.INTEGRACAO_PRECODE = 'ATIVO') e a configuração de cada uma. O token
 * só é lido para a chamada à API: nunca vai para a tela.
 */

const COLUNAS = `e.FILIAL filial, e.NOME_FANTASIA nome, e.URL_PRECODE url, e.TOKEN_INTEGRACAO_PRECODE token,
	IFNULL(e.VINCULO_PRODUTO_SKU_PRECODE, 'CODIGO') vinculo_sku, IFNULL(e.CODIGO_PRODUTO_PRECODE, 'SKU') codigo_produto,
	IFNULL(e.IMPORTAR_CODIGO_PRECODE, 'IDENTIFICACAO_1') importar_codigo, IFNULL(e.IMPORTAR_PRODUTO_GRADE_PRECODE, 'N') importar_produto_grade,
	IFNULL(e.TABELA_PRECO_PRODUTO_PRECODE_ID, 0) tabela_preco, IFNULL(e.CARACTERISTICA_LARGURA_PRECODE, 0) carac_largura,
	IFNULL(e.CARACTERISTICA_ALTURA_PRECODE, 0) carac_altura, IFNULL(e.CARACTERISTICA_COMPRIME_PRECODE, 0) carac_comprimento,
	IFNULL(e.CARACTERISTICA_CUBAGEM_PRECODE, 0) carac_cubagem`;

const paraTela = (e) => ({
	codigo: Number(e.filial), nome: e.nome || '', configurada: Boolean(String(e.url || '').trim() && String(e.token || '').trim()),
	importar_produto_grade: e.importar_produto_grade === 'S', vinculo_sku: e.vinculo_sku,
});

/** Empresas ativas liberadas ao usuário. ctx.filiaisEmpresa: condição sobre e.FILIAL. */
async function ativas(ctx, tr = null) {
	return b.consultar(`SELECT ${COLUNAS} FROM ${b.PRI()}.empresas e WHERE e.INTEGRACAO_PRECODE = 'ATIVO' ${ctx.filiaisEmpresa || ''} ORDER BY e.FILIAL`, {}, tr)
		.catch(() => []);
}

/** A empresa (ativa e liberada) com a configuração da API. 404 quando não é uma delas. */
async function empresa(filial, ctx, tr = null) {
	const e = (await ativas(ctx, tr)).find((x) => Number(x.filial) === Number(filial));
	if (!e) throw new ErroBaixa(404, `A empresa ${Number(filial) || ''} não tem a Integração Precode ativa (ou não está liberada para você).`);
	return {
		...e, filial: Number(e.filial), tabela_preco: Number(e.tabela_preco) || 0,
		caracteristicas: { largura: Number(e.carac_largura) || 0, altura: Number(e.carac_altura) || 0, comprimento: Number(e.carac_comprimento) || 0, cubagem: Number(e.carac_cubagem) || 0 },
	};
}

module.exports = { ativas, empresa, paraTela };
