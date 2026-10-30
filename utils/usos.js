const { QueryTypes } = require('sequelize');
const publico = require('../databases/sq_publico');
const bancoEmpresa = require('./banco_empresa');

// Bancos do cliente para montar as consultas de uso (as tabelas sem prefixo ficam no _publico)
const PRINCIPAL = bancoEmpresa.banco('principal');

/**
 * Onde um cadastro é usado, para bloquear a exclusão (409) com a lista dos vínculos.
 * usos: [{ nome: 'produtos', sql: 'SELECT COUNT(*) qtd FROM cad_prod WHERE MARCA = :codigo' }]
 * Devolve só os usos com quantidade, ex.: ['3.709 produtos', '2 regras de ICMS'].
 * Tabela ou coluna que não existe na base do cliente é ignorada (nem todo cliente tem todos os módulos).
 */
async function emUso(usos, replacements) {
	const encontrados = [];
	for (const uso of usos) {
		try {
			const [linha] = await publico.query(uso.sql, { replacements, type: QueryTypes.SELECT });
			const qtd = Number(linha && linha.qtd) || 0;
			if (qtd > 0) encontrados.push(`${qtd.toLocaleString('pt-BR')} ${uso.nome}`);
		} catch (erro) {
			const codigo = erro && erro.original ? erro.original.code : '';
			if (!['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR', 'ER_BAD_DB_ERROR'].includes(codigo)) throw erro;
		}
	}
	return encontrados;
}

/**
 * Chave estrangeira do banco que impediu excluir/alterar (ex.: balancos -> subgrupos.CODIGO):
 * devolve a tabela que ainda referencia o registro, para responder 409 em vez de 500.
 */
function referenciaBloqueada(erro) {
	const original = erro && erro.original;
	if (!original || !['ER_ROW_IS_REFERENCED_2', 'ER_ROW_IS_REFERENCED'].includes(original.code)) return null;
	const tabela = /`([^`]+)`\.`([^`]+)`, CONSTRAINT/.exec(original.sqlMessage || original.message || '');
	return tabela ? tabela[2] : 'outro cadastro';
}

module.exports = { emUso, referenciaBloqueada, PRINCIPAL };
