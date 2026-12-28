const { QueryTypes } = require('sequelize');
const principal = require('../../../databases/sq_principal');
const bancoEmpresa = require('../../../utils/banco_empresa');
const catalogo = require('./catalogo');

/*
 * Cálculo dos indicadores do BI > Planejamento estratégico de um perfil, para uma empresa (filial) e um período.
 *
 *   calcular({ perfil, filial, inicio, fim, chaves? }) -> [{ chave, valor, erro? }]
 *
 * Cada indicador calculado recebe ctx = { filial, inicio, fim, consultar, banco }:
 *   - consultar(sql, parametros): só leitura; :filial, :inicio e :fim já vão em toda consulta;
 *   - banco('principal'|'publico'|'financeiro'|'producao'|'xlog'): nome do banco da empresa da requisição.
 * Indicador pendente (sem cálculo) e indicador sem base no período devolvem valor null. O erro de um indicador vem
 * em `erro` e não interrompe os outros. No máximo 4 consultas de indicadores rodam ao mesmo tempo.
 */

const SIMULTANEOS = 4;
const dataValida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(new Date(`${v}T12:00:00`).getTime());

function contexto({ filial, inicio, fim }) {
	const base = { filial, inicio, fim };
	return {
		...base,
		consultar: (sql, parametros = {}) => principal.query(sql, { replacements: { ...base, ...parametros }, type: QueryTypes.SELECT }),
		banco: (nome) => bancoEmpresa.banco(nome),
	};
}

async function calcularUm(item, ctx) {
	if (typeof item.calculo !== 'function') return { chave: item.chave, valor: null };
	try {
		const bruto = await item.calculo(ctx);
		const valor = bruto === null || bruto === undefined || !Number.isFinite(Number(bruto)) ? null : Math.round(Number(bruto) * 10000) / 10000;
		return { chave: item.chave, valor };
	} catch (erro) {
		return { chave: item.chave, valor: null, erro: String((erro && erro.message) || erro) };
	}
}

async function calcular({ perfil, filial, inicio, fim, chaves } = {}) {
	const empresa = Number(filial);
	if (!Number.isInteger(empresa) || empresa <= 0) throw new Error('Informe a empresa (filial) dos indicadores.');
	if (!dataValida(inicio) || !dataValida(fim) || fim < inicio) throw new Error('Informe o período dos indicadores (início e fim, AAAA-MM-DD).');
	let itens = catalogo.doPerfil(perfil);
	if (Array.isArray(chaves)) itens = itens.filter((i) => chaves.includes(i.chave));
	const ctx = contexto({ filial: empresa, inicio, fim });

	const resultados = new Array(itens.length);
	let proximo = 0;
	const trabalhar = async () => {
		while (proximo < itens.length) {
			const posicao = proximo++;
			resultados[posicao] = await calcularUm(itens[posicao], ctx);
		}
	};
	await Promise.all(Array.from({ length: Math.min(SIMULTANEOS, itens.length) }, trabalhar));
	return resultados;
}

module.exports = { calcular, SIMULTANEOS };
