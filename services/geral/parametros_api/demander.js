const b = require('./banco');
const filiais = require('../../../utils/filiais_usuario');

/*
 * Acesso da Demander (pronta entrega): único uso do usuário e senha (Basic) dos Parâmetros da API no SAX Web
 * (services/integracao/demander/pronta_entrega.js). A empresa do pedido é a única com a integração ativa entre as
 * liberadas no token (PERMITIR_TODAS_EMPRESAS ou parametro_api_sax_empresas), por isso ela é escolhida nesta tela.
 * Tudo isto só aparece com a integração Demander ativa em alguma empresa liberada ao usuário.
 */

const semTabela = (erro) => /doesn't exist|Unknown column/i.test(String(erro && erro.message));

/** Empresas com a Demander ativa que o usuário vê ([{ codigo, nome }]); base sem a integração: []. */
async function empresasAtivas(req) {
	let linhas;
	try {
		linhas = await b.consultar(`SELECT DISTINCT d.EMPRESA_ID AS codigo,
			COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), TRIM(e.RAZAO_SOCIAL)) AS nome
			FROM ${b.PRI()}.integracao_demander d JOIN ${b.PRI()}.empresas e ON e.FILIAL = d.EMPRESA_ID
			WHERE d.ATIVO = 'S' ORDER BY d.EMPRESA_ID`);
	} catch (erro) {
		if (semTabela(erro)) return [];
		throw erro;
	}
	if (!linhas.length) return [];
	const permitidas = await filiais.permitidas(req);
	return linhas.map((l) => ({ codigo: Number(l.codigo), nome: l.nome || '' })).filter((l) => !permitidas || permitidas.includes(l.codigo));
}

/** Empresas liberadas no token: null = todas; senão os códigos (como a pronta entrega lê). */
async function empresasDoToken(id, permitirTodas, t = null) {
	if (String(permitirTodas || '').toUpperCase() === 'S') return null;
	const linhas = await b.consultar(`SELECT DISTINCT EMPRESA_ID AS codigo FROM ${b.PRI()}.parametro_api_sax_empresas WHERE PARAMETRO_API_SAX_ID = :id ORDER BY EMPRESA_ID`, { id }, t);
	return linhas.map((l) => Number(l.codigo)).filter(Boolean);
}

/** Deixa o token com uma empresa só (empresa > 0) ou com todas (0). */
async function gravarEmpresa(id, empresa, t) {
	await b.executar(`UPDATE ${b.PRI()}.parametro_api_sax SET PERMITIR_TODAS_EMPRESAS = :todas WHERE ID = :id`, { id, todas: empresa ? 'N' : 'S' }, t);
	await b.executar(`DELETE FROM ${b.PRI()}.parametro_api_sax_empresas WHERE PARAMETRO_API_SAX_ID = :id`, { id }, t);
	if (empresa) await b.executar(`INSERT INTO ${b.PRI()}.parametro_api_sax_empresas (PARAMETRO_API_SAX_ID, EMPRESA_ID) VALUES (:id, :empresa)`, { id, empresa }, t);
}

module.exports = { empresasAtivas, empresasDoToken, gravarEmpresa };
