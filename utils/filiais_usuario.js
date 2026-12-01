const { QueryTypes } = require('sequelize');
const principal = require('../databases/sq_principal');
const bancoEmpresa = require('./banco_empresa');

/*
 * Empresas (filiais) que o usuário pode ver, como no desktop: as liberadas em Colaboradores > Liberação de filial
 * (principal.usuario_filial). Supervisor e acesso restrito veem todas; sem empresa liberada, nenhuma.
 * Vale para todo registro que pertence a uma empresa (vendas, compras, notas, títulos, estoque por empresa...).
 *
 *   await filiais.permitidas(req)                  null (todas) ou [1, 3] ([] = nenhuma)
 *   await filiais.condicao(req, 'nf.FILIAL')       ' AND nf.FILIAL IN (1,3)' ('' para todas; ' AND 1 = 0' para nenhuma)
 *   await filiais.where(req, 'filial')             condição Sequelize { filial: [1, 3] } ({} para todas)
 *   await filiais.liberada(req, filial)            true/false para um registro
 *
 * O resultado fica guardado no req: várias consultas da mesma requisição leem a tabela uma vez só.
 */

async function permitidas(req) {
	if (!req) return null;
	if (req.restrito || req.supervisor === 'S') return null;
	if (req._filiaisPermitidas !== undefined) return req._filiaisPermitidas;
	const linhas = await principal.query(`SELECT LIG_ID_FILIAL f FROM ${bancoEmpresa.prefixo()}_principal.usuario_filial WHERE LIG_ID_USUARIO = :u`,
		{ replacements: { u: Number(req.userId) || 0 }, type: QueryTypes.SELECT });
	req._filiaisPermitidas = [...new Set(linhas.map((l) => Number(l.f)).filter((f) => Number.isInteger(f)))];
	return req._filiaisPermitidas;
}

async function condicao(req, coluna) {
	const lista = await permitidas(req);
	if (lista === null) return '';
	return lista.length ? ` AND ${coluna} IN (${lista.join(',')})` : ' AND 1 = 0';
}

async function where(req, atributo) {
	const lista = await permitidas(req);
	if (lista === null) return {};
	return { [atributo]: lista.length ? lista : [-1] };
}

async function liberada(req, filial) {
	const lista = await permitidas(req);
	return lista === null || lista.includes(Number(filial));
}

module.exports = { permitidas, condicao, where, liberada };
