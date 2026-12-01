const { QueryTypes } = require('sequelize');
const principal = require('../databases/sq_principal');

/*
 * Parâmetros só do SAX Web que valem para todas as empresas (catálogo utils/parametros_catalogo.js com
 * tabela: 'parametros_web'), gravados em principal.parametros_web (chave/valor; scripts_banco/script_parametros_web.sql).
 * Sem linha gravada vale o `padrao` do catálogo. Sem a tabela (base sem o script), a leitura devolve os padrões e
 * existe() responde false, para quem grava avisar que falta aplicar o script.
 */

const TABELA = 'parametros_web';
const ehWeb = (d) => !!d && d.tabela === TABELA;
const semTabela = (erro) => erro && (erro.original || erro).errno === 1146;

/** Valores das chaves pedidas ({ chave: valor }), com o padrão do catálogo quando não há linha ou tabela. */
async function ler(cat) {
	const chaves = Object.keys(cat).filter((k) => ehWeb(cat[k]));
	const valores = Object.fromEntries(chaves.map((k) => [k, cat[k].padrao ?? null]));
	if (!chaves.length) return valores;
	try {
		const linhas = await principal.query(`SELECT CHAVE chave, VALOR valor FROM ${TABELA} WHERE CHAVE IN (:chaves)`, { replacements: { chaves }, type: QueryTypes.SELECT });
		for (const l of linhas) if (l.valor !== null && l.valor !== undefined) valores[l.chave] = l.valor;
	} catch (erro) {
		if (!semTabela(erro)) throw erro;
	}
	return valores;
}

/** A tabela existe nesta base? */
async function existe() {
	try {
		await principal.query(`SELECT 1 FROM ${TABELA} LIMIT 1`, { type: QueryTypes.SELECT });
		return true;
	} catch (erro) {
		if (semTabela(erro)) return false;
		throw erro;
	}
}

/** Grava { chave: valor } (já validados pelo catálogo). */
async function gravar(valores, usuario) {
	for (const [chave, valor] of Object.entries(valores)) {
		await principal.query(`INSERT INTO ${TABELA} (CHAVE, VALOR, ALTERADO_EM, ALTERADO_POR) VALUES (:chave, :valor, NOW(), :usuario)
			ON DUPLICATE KEY UPDATE VALOR = VALUES(VALOR), ALTERADO_EM = VALUES(ALTERADO_EM), ALTERADO_POR = VALUES(ALTERADO_POR)`,
		{ replacements: { chave, valor: valor === null || valor === undefined ? null : String(valor), usuario: Number(usuario) || null } });
	}
}

module.exports = { TABELA, ehWeb, ler, existe, gravar };
