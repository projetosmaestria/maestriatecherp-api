const { QueryTypes } = require('sequelize');
const db_financeiro = require('../../databases/sq_financeiro');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const helper = require('../../utils/helper.util');

/*
 * Contas movimento que o usuário pode ver e escolher (regra única, vale para todas as telas do SAX Web).
 *
 * Como o desktop (Contas.pas, MOVCONTAS.pas, BAIXAR_RECEBER.pas): quem não é supervisor só vê as contas liberadas
 * para ele em Colaboradores > Contas do colaborador (financeiro.conta_vendedor). Supervisor e acesso restrito veem
 * todas. Rotina interna sem requisição (cron, req = null) não sofre restrição. Além disso, valem as empresas
 * (filiais) liberadas ao usuário (utils/filiais_usuario.js): use `condicaoCompleta`/`visivel` para as duas regras.
 *
 *   await contasAcesso.permitidas(req)                  null (todas) ou [3, 7] ([] = nenhuma)
 *   await contasAcesso.condicao(req, 'C.CODIGO')        ' AND C.CODIGO IN (3,7)' ('' para todas; ' AND 1 = 0' para nenhuma)
 *   await contasAcesso.condicaoCompleta(req, 'C')       a condição acima mais a das empresas (C.FILIAL)
 *   await contasAcesso.where(req, 'codigo')             condição Sequelize { codigo: [3, 7] } ({} para todas)
 *   await contasAcesso.liberada(req, codigo)            true/false (só conta_vendedor)
 *   await contasAcesso.visivel(req, { codigo, filial }) true/false (conta e empresa)
 *
 * O resultado fica guardado no req: várias consultas da mesma requisição leem a tabela uma vez só.
 */

const MENSAGEM = 'Conta movimento não liberada para você (Cadastros > Colaboradores > Contas do colaborador).';

/** Sem restrição: rotina interna (sem req), supervisor ou acesso restrito. */
function semRestricao(req) {
	return !req || !!req.restrito || helper.ehSupervisor(req.supervisor);
}

async function permitidas(req) {
	if (semRestricao(req)) return null;
	if (req._contasPermitidas !== undefined) return req._contasPermitidas;
	const linhas = await db_financeiro.query(`SELECT DISTINCT CONTA c FROM ${bancoEmpresa.banco('financeiro')}.conta_vendedor WHERE VENDEDOR = :u`,
		{ replacements: { u: Number(req.userId) || 0 }, type: QueryTypes.SELECT });
	req._contasPermitidas = linhas.map((l) => Number(l.c)).filter((c) => Number.isInteger(c) && c > 0);
	return req._contasPermitidas;
}

async function condicao(req, coluna) {
	const lista = await permitidas(req);
	if (lista === null) return '';
	return lista.length ? ` AND ${coluna} IN (${lista.join(',')})` : ' AND 1 = 0';
}

/** Contas liberadas e das empresas liberadas; `alias` é o apelido da tabela ct_mvto na consulta. */
async function condicaoCompleta(req, alias) {
	return `${await filiais.condicao(req, `${alias}.FILIAL`)}${await condicao(req, `${alias}.CODIGO`)}`;
}

async function where(req, atributo = 'codigo') {
	const lista = await permitidas(req);
	if (lista === null) return {};
	return { [atributo]: lista.length ? lista : [-1] };
}

async function liberada(req, codigo) {
	const lista = await permitidas(req);
	return lista === null || lista.includes(Number(codigo));
}

async function visivel(req, conta) {
	return !!conta && (await filiais.liberada(req, conta.filial)) && (await liberada(req, conta.codigo));
}

module.exports = { MENSAGEM, semRestricao, permitidas, condicao, condicaoCompleta, where, liberada, visivel };
