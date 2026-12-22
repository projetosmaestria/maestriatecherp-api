const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Índice dos produtos indexados (SAX desktop: Configurações > Índice financeiro, Indice.pas): principal.parametros.INDICE,
 * um só para todas as empresas. Multiplica custos e preços dos produtos marcados como indexados (cad_prod.INDEXADO).
 * Não é o índice de correção de títulos de Financeiro > Índice financeiro.
 */

const CASAS = 3; // o desktop grava com três casas
const MAXIMO = 9999.999; // PARAMETROS.INDICE é decimal(11,7)

class ErroIndice extends Error {}

const consultar = (sql, replacements = {}, transaction = undefined) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });

async function valorAtual(transaction) {
	const [linha] = await consultar(`SELECT INDICE indice FROM parametros LIMIT 1${transaction ? ' FOR UPDATE' : ''}`, {}, transaction);
	return linha ? Number(linha.indice) || 0 : null;
}

/** Índice atual (0 = nunca informado: vale 1, sem correção) e quantos produtos são indexados. */
async function ler() {
	const [indice, [produtos]] = await Promise.all([
		valorAtual(),
		consultar(`SELECT COUNT(*) total FROM ${bancoEmpresa.banco('publico')}.cad_prod WHERE INDEXADO = 'S'`),
	]);
	return { indice: indice || 0, produtos_indexados: Number(produtos.total) || 0 };
}

function validar(valor) {
	const indice = typeof valor === 'number' || typeof valor === 'string' ? Number(valor) : NaN;
	if (!Number.isFinite(indice) || Number(indice.toFixed(CASAS)) <= 0) throw new ErroIndice('O valor do índice deve ser maior que zero.');
	if (indice > MAXIMO) throw new ErroIndice('O valor do índice vai até 9.999,999.');
	return Number(indice.toFixed(CASAS));
}

/** Grava o índice. Devolve { antes, depois }. */
async function gravar(valor) {
	const indice = validar(valor);
	return principal.transaction(async (transaction) => {
		const antes = await valorAtual(transaction);
		if (antes === null) throw new ErroIndice('Os parâmetros do sistema ainda não foram gravados nesta base.');
		await principal.query('UPDATE parametros SET INDICE = :indice', { replacements: { indice }, transaction });
		return { antes, depois: indice };
	});
}

module.exports = { ErroIndice, ler, validar, gravar };
