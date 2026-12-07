const { QueryTypes } = require('sequelize');
const db_financeiro = require('../../databases/sq_financeiro');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Saldo conciliado das contas movimento: créditos − débitos dos lançamentos conciliados (mv_conta, CONCILIADO = 'S'),
 * pela data da conciliação. É a fonte única da listagem de Contas movimento e do Dashboard Financeiro (mesma regra do
 * Fluxo de caixa e do Fluxo de caixa realizado).
 *
 *   saldo_anterior  conciliados antes da data inicial (sem data inicial: 0, e o período vai do primeiro lançamento)
 *   entradas        créditos conciliados da data inicial até a final (inclusive; sem data final: até hoje)
 *   saidas          débitos conciliados no mesmo período
 *   saldo           saldo_anterior + entradas − saidas = saldo conciliado no fim do dia final
 */

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const dataValida = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');

function hoje() {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * @param {number[]} contas códigos das contas
 * @param {{ inicio?: string, fim?: string }} periodo datas AAAA-MM-DD
 * @returns {Promise<Object<number, { saldo_anterior: number, entradas: number, saidas: number, saldo: number }>>}
 */
async function movimentoConciliado(contas, { inicio, fim } = {}) {
	const lista = [...new Set((contas || []).map(Number).filter((c) => Number.isInteger(c) && c > 0))];
	const resultado = Object.fromEntries(lista.map((c) => [c, { saldo_anterior: 0, entradas: 0, saidas: 0, saldo: 0 }]));
	if (!lista.length) return resultado;

	const ini = dataValida(inicio);
	const ate = dataValida(fim) || hoje();
	const antes = ini ? 'mv.DATA_CONCILIACAO < :ini' : '0';
	const noPeriodo = ini ? 'mv.DATA_CONCILIACAO >= :ini' : '1';
	const linhas = await db_financeiro.query(`SELECT mv.CONTA conta,
			SUM(IF(${antes}, IF(mv.CREDITO_DEBITO = 'C', ROUND(mv.VALOR, 2), -ROUND(mv.VALOR, 2)), 0)) anterior,
			SUM(IF(${noPeriodo} AND mv.CREDITO_DEBITO = 'C', ROUND(mv.VALOR, 2), 0)) entradas,
			SUM(IF(${noPeriodo} AND mv.CREDITO_DEBITO = 'D', ROUND(mv.VALOR, 2), 0)) saidas
		FROM ${bancoEmpresa.banco('financeiro')}.mv_conta mv
		WHERE mv.CODIGO <> 0 AND mv.CONCILIADO = 'S' AND mv.DATA_CONCILIACAO > '1900-01-01' AND mv.DATA_CONCILIACAO <= :ate
		  AND mv.CONTA IN (:contas)
		GROUP BY mv.CONTA`, { replacements: { ini, ate, contas: lista }, type: QueryTypes.SELECT });

	for (const l of linhas) {
		const anterior = r2(l.anterior);
		const entradas = r2(l.entradas);
		const saidas = r2(l.saidas);
		resultado[Number(l.conta)] = { saldo_anterior: anterior, entradas, saidas, saldo: r2(anterior + entradas - saidas) };
	}
	return resultado;
}

module.exports = { movimentoConciliado };
