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

/*
 * Módulos contratados à parte (os módulos privados instalados ao lado da API, ver utils/modulos_instalados.js): a licença
 * vem do cadastro da Xkey, na mesma consulta do CNPJ que localiza o banco da empresa (services/geral/empresa_cnpj.js,
 * campo "modulos"), e fica guardada com a empresa (cache de 10 minutos daquela consulta).
 *
 *   await modulos.licenciado('exemplo')      true/false
 *   router.use(modulos.exigir('exemplo'))   403 quando a empresa não tem o módulo
 *
 * Ordem de decisão: <MODULO>_ATIVO (S/N) da empresa no .env (EMPRESA_<PREFIXO>_<MODULO>_ATIVO ou <MODULO>_ATIVO, para o
 * ambiente demo e o desenvolvimento) > módulos da empresa no cadastro da Xkey > desligado. Banco único (MULTI_EMPRESA=N,
 * sem CNPJ) e empresa fora da Xkey (EMPRESAS_FIXAS) só têm a variável.
 */
const verdadeiro = (v) => /^(true|t|s|sim|1)$/i.test(String(v ?? '').trim());

/** Nome do módulo como chave: minúsculas, sem acento, espaços e símbolos viram "_" ("Gestão Rápida" -> "gestao_rapida"). */
const chaveModulo = (nome) => String(nome ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
	.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

function variavel(nome) {
	try {
		return bancoEmpresa.config(`${nome.toUpperCase()}_ATIVO`);
	} catch (erro) {
		return process.env[`${nome.toUpperCase()}_ATIVO`];
	}
}

/** Módulos liberados à empresa da requisição no cadastro da Xkey ([] sem CNPJ ou sem a informação). */
async function modulosDaEmpresa() {
	let empresa = null;
	try { empresa = bancoEmpresa.atual(); } catch (erro) { return []; }
	if (!empresa || !empresa.cnpj) return [];
	try {
		const dados = await require('../services/geral/empresa_cnpj').localizar(empresa.cnpj);
		return Array.isArray(dados && dados.modulos) ? dados.modulos : [];
	} catch (erro) {
		console.error('[Licença] Falha ao consultar os módulos da empresa:', erro && erro.message ? erro.message : erro);
		return [];
	}
}

async function licenciado(modulo) {
	const nome = chaveModulo(modulo);
	if (!nome) return false;
	const forcado = variavel(nome);
	if (forcado !== undefined && String(forcado).trim() !== '') return verdadeiro(forcado);
	return (await modulosDaEmpresa()).includes(nome);
}

/** Middleware: 403 com a mensagem de licença quando a empresa não contratou o módulo. */
function exigir(modulo, rotulo) {
	return async (req, res, next) => {
		try {
			if (await licenciado(modulo)) return next();
			return res.status(403).json({ message: `O módulo ${rotulo || modulo} não está disponível para a licença desta empresa. Fale com a MaestriaTech para contratar.`, licenca: false });
		} catch (erro) { return next(erro); }
	};
}

module.exports = { ativo, liberacao, licenciado, exigir, chaveModulo, MODULOS };
