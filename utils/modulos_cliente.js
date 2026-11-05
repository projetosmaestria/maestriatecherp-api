const { QueryTypes } = require('sequelize');
const principal = require('../databases/sq_principal');
const bancoEmpresa = require('./banco_empresa');

/*
 * Módulos contratados pelo cliente, como o SAX desktop lê em ModuloBool (Funcoes.pas): a última liberação gravada
 * em principal.empresas_liberacao (colunas venda, compra, financeiro, contabil, ppcp, pedagogico, crm_bi, projeto,
 * imobiliaria, editora e shopping, com 'true'/'false'). Sem a tabela ou sem liberação, o módulo vale como desligado.
 *
 *   await modulos.ativo('shopping')     true/false
 *
 * Fica em cache por banco durante 10 minutos (a liberação muda no máximo uma vez por dia).
 */

const MODULOS = ['venda', 'compra', 'financeiro', 'contabil', 'ppcp', 'pedagogico', 'crm_bi', 'projeto', 'imobiliaria', 'editora', 'shopping'];
const VALIDADE_MS = 10 * 60 * 1000;
const cache = new Map();

async function liberacao() {
	const chave = bancoEmpresa.chave();
	const guardado = cache.get(chave);
	if (guardado && Date.now() - guardado.em < VALIDADE_MS) return guardado.valor;

	let valor = {};
	try {
		const [linha] = await principal.query(`SELECT ${MODULOS.join(', ')} FROM empresas_liberacao ORDER BY verificacao_data DESC LIMIT 1`, { type: QueryTypes.SELECT });
		if (linha) valor = Object.fromEntries(MODULOS.map((m) => [m, /^t/i.test(String(linha[m] ?? '').trim())]));
	} catch (erro) {
		const codigo = erro && (erro.original || erro).code;
		if (!['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR'].includes(codigo)) throw erro;
	}
	cache.set(chave, { em: Date.now(), valor });
	return valor;
}

async function ativo(modulo) {
	return !!(await liberacao())[String(modulo).toLowerCase()];
}

module.exports = { ativo, liberacao, MODULOS };
