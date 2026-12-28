const { QueryTypes } = require('sequelize');
const publico = require('../databases/sq_publico');
const bancoEmpresa = require('./banco_empresa');

/*
 * Lista de fornecedores do colaborador (parâmetro do sistema FORNECEDOR_COLABORADOR e tabela
 * publico.fornecedor_colaborador, mantida no desktop em Colaboradores > Lista de fornecedores), como no desktop:
 *   'L' (liberar)   o usuário só vê os fornecedores da sua lista;
 *   'B' (bloquear)  o usuário não vê os fornecedores da sua lista (sem lista, vê todos).
 * Supervisor e acesso restrito veem todos. Vale para a listagem e os modais de busca de fornecedores, contas a
 * pagar, notas de entrada e compras.
 *
 *   await fornecedorColaborador.condicao(req, 'cp.FORNECEDOR')   ' AND cp.FORNECEDOR IN (...)' ou ''
 *   await fornecedorColaborador.liberado(req, codigo)            true/false
 *   await fornecedorColaborador.regra(req)                       null (vê todos) ou { modo: 'L'|'B', lista }
 */

const MENSAGEM = 'Ops, você não tem permissão para acessar este fornecedor! Ele está fora da sua lista de fornecedores (Cadastros > Colaboradores > Lista de fornecedores, no MaestriaTech desktop).';

async function regra(req) {
	if (!req || req.restrito || req.supervisor === 'S') return null;
	if (req._fornecedorColaborador !== undefined) return req._fornecedorColaborador;
	const P = bancoEmpresa.prefixo();
	const [param] = await publico.query(`SELECT FORNECEDOR_COLABORADOR modo FROM ${P}_principal.parametros LIMIT 1`, { type: QueryTypes.SELECT });
	const modo = param && String(param.modo || '').toUpperCase() === 'L' ? 'L' : 'B';
	const linhas = await publico.query(`SELECT FORNECEDOR_ID f FROM ${P}_publico.fornecedor_colaborador WHERE COLABORADOR_ID = :u`,
		{ replacements: { u: Number(req.userId) || 0 }, type: QueryTypes.SELECT });
	const lista = [...new Set(linhas.map((l) => Number(l.f)).filter(Boolean))];
	req._fornecedorColaborador = modo === 'B' && !lista.length ? null : { modo, lista };
	return req._fornecedorColaborador;
}

async function condicao(req, coluna) {
	const r = await regra(req);
	if (!r) return '';
	if (r.modo === 'L') return r.lista.length ? ` AND ${coluna} IN (${r.lista.join(',')})` : ' AND 1 = 0';
	return ` AND ${coluna} NOT IN (${r.lista.join(',')})`;
}

async function liberado(req, codigo) {
	const r = await regra(req);
	if (!r) return true;
	const naLista = r.lista.includes(Number(codigo));
	return r.modo === 'L' ? naLista : !naLista;
}

module.exports = { condicao, liberado, regra, MENSAGEM };
