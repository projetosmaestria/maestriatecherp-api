const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Parâmetros dos documentos fiscais por empresa que o desktop guarda em tabela própria: principal.param_nfe e
 * principal.param_cte (uma linha por empresa, FILIAL). No SAX Web ficam em Empresas > Parâmetros da empresa > Regras das
 * telas (catálogo em utils/parametros_catalogo.js, itens com `tabela` e `coluna`). Só entram aqui os parâmetros do
 * catálogo: certificado, NSU e numeração continuam nas telas deles.
 */
const PRI = () => bancoEmpresa.banco('principal');
const TABELAS = ['param_nfe', 'param_cte'];
const consultar = (sql, replacements = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT });

const ehDocumento = (d) => Boolean(d && TABELAS.includes(d.tabela));
const chavesDa = (cat, tabela) => Object.keys(cat).filter((k) => cat[k].tabela === tabela);

/** Colunas da tabela nesta base (em maiúsculas); vazio quando a tabela não existe. */
async function colunasDa(tabela) {
	return new Set((await consultar(`SHOW COLUMNS FROM ${PRI()}.${tabela}`).catch(() => [])).map((c) => String(c.Field).toUpperCase()));
}

/** Função filial -> { chave: valor } das empresas informadas (sem linha gravada vale o `padrao` do catálogo). */
async function ler(cat, filiais) {
	const lista = (Array.isArray(filiais) ? filiais : [filiais]).map(Number).filter((f) => Number.isInteger(f) && f > 0);
	const mapa = new Map();
	for (const tabela of TABELAS) {
		if (!chavesDa(cat, tabela).length || !lista.length) continue;
		const existentes = await colunasDa(tabela);
		const chaves = chavesDa(cat, tabela).filter((k) => existentes.has(cat[k].coluna));
		if (!chaves.length) continue;
		// Mais de uma linha da mesma empresa (o desktop não impede): vale a primeira
		const linhas = await consultar(`SELECT FILIAL filial, ${chaves.map((k) => `${cat[k].coluna} \`${k}\``).join(', ')} FROM ${PRI()}.${tabela} WHERE FILIAL IN (:lista)`, { lista });
		const vistas = new Set();
		for (const { filial, ...valores } of linhas) {
			if (vistas.has(Number(filial))) continue;
			vistas.add(Number(filial));
			mapa.set(Number(filial), { ...mapa.get(Number(filial)), ...valores });
		}
	}
	return (filial) => Object.fromEntries(Object.keys(cat).filter((k) => ehDocumento(cat[k])).map((k) => {
		const v = (mapa.get(Number(filial)) || {})[k];
		return [k, v === undefined || v === null ? cat[k].padrao ?? null : v];
	}));
}

/** Parâmetros que esta base não tem. */
async function problemas(cat, valores) {
	const lista = [];
	for (const tabela of TABELAS) {
		const chaves = Object.keys(valores).filter((k) => cat[k].tabela === tabela);
		if (!chaves.length) continue;
		const existentes = await colunasDa(tabela);
		chaves.filter((k) => !existentes.has(cat[k].coluna)).forEach((k) => lista.push(`${cat[k].rotulo}: este parâmetro não existe nesta base`));
	}
	return lista;
}

/** Grava os parâmetros da empresa (cria a linha da empresa na tabela, se não houver). */
async function gravar(cat, valores, filial) {
	for (const tabela of TABELAS) {
		const chaves = Object.keys(valores).filter((k) => cat[k].tabela === tabela);
		if (!chaves.length) continue;
		const [linha] = await consultar(`SELECT FILIAL FROM ${PRI()}.${tabela} WHERE FILIAL = :filial LIMIT 1`, { filial });
		if (!linha) await principal.query(`INSERT INTO ${PRI()}.${tabela} (FILIAL) VALUES (:filial)`, { replacements: { filial } });
		await principal.query(`UPDATE ${PRI()}.${tabela} SET ${chaves.map((k) => `${cat[k].coluna} = :${k}`).join(', ')} WHERE FILIAL = :filial`,
			{ replacements: { filial, ...Object.fromEntries(chaves.map((k) => [k, valores[k]])) } });
	}
}

module.exports = { TABELAS, ehDocumento, ler, problemas, gravar };
