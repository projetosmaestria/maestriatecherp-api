const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;

/*
 * Empresas com a Integração Mercos ativa (integracao_mercos.INTEGRACAO_MERCOS = 'ATIVO'), como o getListaProdutos do
 * desktop. Os tokens só são lidos para a chamada à API: nunca vão para a tela.
 */

const COLUNAS = `im.ID id, im.EMPRESA_ID filial, TRIM(COALESCE(NULLIF(TRIM(e.NOME_REDUZ), ''), e.NOME_FANTASIA)) nome, im.URL_MERCOS url,
	im.APPLICATION_TOKEN_MERCOS application_token, im.COMPANY_TOKEN_MERCOS company_token`;

const paraTela = (e) => ({
	codigo: Number(e.filial), nome: e.nome || '',
	configurada: Boolean(String(e.url || '').trim() && String(e.application_token || '').trim() && String(e.company_token || '').trim()),
});

/**
 * Empresas ativas liberadas ao usuário. ctx.filiaisEmpresa: condição sobre e.FILIAL. URL e tokens: os gravados pela web
 * (CREDENCIAIS_WEB, configuracao.js) quando existem; senão os do desktop.
 */
async function ativas(ctx, tr = null) {
	const l = await b.consultar(`SELECT ${COLUNAS} FROM ${b.PRI()}.integracao_mercos im JOIN ${b.PRI()}.empresas e ON e.FILIAL = im.EMPRESA_ID
		WHERE im.INTEGRACAO_MERCOS = 'ATIVO' ${ctx.filiaisEmpresa || ''} ORDER BY im.EMPRESA_ID`, {}, tr).catch(() => []);
	const configuracao = require('./configuracao');
	const lista = [];
	for (const x of l) {
		const e = { ...x, filial: Number(x.filial) };
		const conf = await configuracao.configuracao(e.filial, tr).catch(() => null);
		if (conf) Object.assign(e, { url: conf.urlBase, application_token: conf.applicationToken, company_token: conf.companyToken });
		lista.push(e);
	}
	return lista;
}

/** A empresa (ativa e liberada) com a configuração da API. 404 quando não é uma delas. */
async function empresa(filial, ctx, tr = null) {
	const e = (await ativas(ctx, tr)).find((x) => x.filial === Number(filial));
	if (!e) throw new ErroBaixa(404, `A empresa ${Number(filial) || ''} não tem a Integração Mercos ativa (ou não está liberada para você).`);
	return e;
}

module.exports = { ativas, empresa, paraTela };
