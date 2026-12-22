const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Tipos de nota de débito e de crédito que a base da empresa aceita em transacoes (Reforma Tributária, chamado 52439).
 * A base pode não ter as colunas, ou ter TIPO_NOTA_DEBITO só com PAGAMENTO_ANTECIPADO (script_nota_debito_antecipado.sql);
 * os demais tipos e TIPO_NOTA_CREDITO vêm do script_notas_debito_credito_reforma.sql. Lido do information_schema e guardado
 * por 5 minutos por banco.
 */

const CACHE_MS = 5 * 60 * 1000;
const cache = new Map();

/** Valores de um COLUMN_TYPE enum('A','B'). */
const valoresDoEnum = (tipo) => [...String(tipo || '').matchAll(/'((?:[^']|'')*)'/g)].map((m) => m[1]);

/** { debito: [valores] | null, credito: [valores] | null }; null = a base não tem a coluna. */
async function tiposDaBase() {
	const banco = `${bancoEmpresa.prefixo()}_principal`;
	const guardado = cache.get(banco);
	if (guardado && Date.now() - guardado.em < CACHE_MS) return guardado.tipos;
	const linhas = await principal.query(`SELECT COLUMN_NAME coluna, COLUMN_TYPE tipo FROM information_schema.COLUMNS
		WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'transacoes' AND COLUMN_NAME IN ('TIPO_NOTA_DEBITO', 'TIPO_NOTA_CREDITO')`,
	{ replacements: { banco }, type: QueryTypes.SELECT });
	const de = (coluna) => {
		const linha = linhas.find((l) => l.coluna === coluna);
		return linha ? valoresDoEnum(linha.tipo) : null;
	};
	const tipos = { debito: de('TIPO_NOTA_DEBITO'), credito: de('TIPO_NOTA_CREDITO') };
	cache.set(banco, { tipos, em: Date.now() });
	return tipos;
}

module.exports = { tiposDaBase, valoresDoEnum, limparCache: () => cache.clear() };
