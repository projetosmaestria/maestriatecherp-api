const bancoEmpresa = require('../../../utils/banco_empresa');
const b = require('../dfe/banco');

/*
 * Contratação da Apuração assistida da CBS por raiz de CNPJ (docs/fiscal/fase3_cbs.md, decisões 1 a 3). Toda chamada que
 * sai para a Receita (buscas manuais e automáticas de créditos, débitos, pagamentos e recolhimentos, DARF, teste e
 * validação da credencial) confere aqui, depois da chave geral do servidor (CBS_LIBERADO, cliente.js).
 *
 * Ordem de decisão para a raiz:
 *   1. APURACAO_CBS_ATIVO (S/N) da empresa no .env (EMPRESA_<PREFIXO>_APURACAO_CBS_ATIVO, depois APURACAO_CBS_ATIVO),
 *      para o demo, o desenvolvimento e casos combinados com a Xkey;
 *   2. o módulo "Apuração CBS" (chave apuracao_cbs) na lista "modulos" da consulta do CNPJ na Xkey
 *      (services/geral/empresa_cnpj.js localizar, com o cache de 10 min de lá): primeiro o CNPJ do login, quando a raiz
 *      dele é a mesma, depois os CNPJs das filiais dessa raiz em principal.empresas. CNPJ que a Xkey não conhece (404,
 *      inválido, de outro servidor) conta como sem contrato, sem erro;
 *   3. banco único (MULTI_EMPRESA=N) e empresa fora da Xkey: só a variável (sem ela, sem contrato).
 * Xkey fora do ar (503) sem nenhum CNPJ contratado: "não foi possível conferir" (503), e a busca não sai.
 * O resultado de cada raiz fica 5 minutos em memória por empresa (a falha, 1 minuto).
 *
 * O que já foi pedido à Receita continua sendo conferido (situação e download das solicitações pendentes, DARF já pedido):
 * só as solicitações novas exigem o contrato, para não perder o que a Receita já preparou ou o que já foi pago.
 */

const MODULO = 'apuracao_cbs';
const VARIAVEL = 'APURACAO_CBS_ATIVO';
const CACHE_MS = 5 * 60 * 1000;
const CACHE_FALHA_MS = 60 * 1000;
const cache = new Map();

class ErroLicenca extends Error {
	constructor(status, mensagem, extra = {}) { super(mensagem); this.status = status; Object.assign(this, extra); }
}

const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');
const raizDe = (cnpj) => soDigitos(cnpj).slice(0, 8);
const verdadeiro = (v) => /^(true|t|s|sim|1)$/i.test(String(v ?? '').trim());

/** Raiz como 00.000.000. */
function formatarRaiz(raiz) {
	const d = soDigitos(raiz);
	return d.length === 8 ? `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5)}` : String(raiz || '');
}

const mensagem = (raiz) => `A Apuração assistida da CBS não está contratada para o CNPJ ${formatarRaiz(raiz)}. Fale com a MaestriaTech para contratar.`;
const MENSAGEM_FALHA = 'Não foi possível conferir agora com a MaestriaTech a contratação da Apuração assistida da CBS. Tente de novo em instantes.';

function empresaAtual() {
	try { return bancoEmpresa.atual(); } catch (e) { return null; }
}

function prefixoAtual() {
	try { return bancoEmpresa.prefixo(); } catch (e) { return null; }
}

/** S/N da variável (da empresa, depois a geral); null quando nenhuma foi informada. */
function variavel(env = process.env) {
	const prefixo = prefixoAtual();
	const nomes = [...(prefixo ? [`EMPRESA_${String(prefixo).toUpperCase()}_${VARIAVEL}`] : []), VARIAVEL];
	for (const nome of nomes) {
		const v = env[nome];
		if (v !== undefined && v !== null && String(v).trim() !== '') return verdadeiro(v);
	}
	return null;
}

/** CNPJs a conferir na Xkey: o do login (mesma raiz) primeiro, depois os das filiais da raiz. */
async function cnpjsDaRaiz(raiz, empresa) {
	const lista = [];
	if (empresa && empresa.cnpj && raizDe(empresa.cnpj) === raiz) lista.push(String(empresa.cnpj));
	const linhas = await b.consultar(`SELECT CNPJ cnpj FROM ${bancoEmpresa.banco('principal')}.empresas ORDER BY FILIAL`);
	for (const l of linhas || []) {
		const cnpj = soDigitos(l.cnpj);
		if (cnpj.length === 14 && raizDe(cnpj) === raiz && !lista.includes(cnpj)) lista.push(cnpj);
	}
	return lista;
}

/**
 * Situação da raiz: { contratada, origem (VARIAVEL, XKEY ou SEM_XKEY), falha }. Nunca lança por causa da Xkey.
 * opcoes: { env, localizar } (localizar: a consulta do CNPJ na Xkey; padrão empresa_cnpj.localizar).
 */
async function conferir(raiz, { env = process.env, localizar = null } = {}) {
	const base = raizDe(raiz);
	const forcado = variavel(env);
	if (forcado !== null) return { contratada: forcado, origem: 'VARIAVEL', falha: false };
	if (env.MULTI_EMPRESA === 'N' || base.length !== 8) return { contratada: false, origem: 'SEM_XKEY', falha: false };
	const empresa = empresaAtual();
	const chave = `${empresa ? `${empresa.ip}|${empresa.prefixo}` : prefixoAtual()}|${base}`;
	const guardado = cache.get(chave);
	if (guardado && guardado.ate > Date.now()) return guardado.valor;

	const buscar = localizar || ((cnpj) => require('../../geral/empresa_cnpj').localizar(cnpj));
	let falha = false;
	let valor = null;
	for (const cnpj of await cnpjsDaRaiz(base, empresa)) {
		try {
			const dados = await buscar(cnpj);
			if (dados && Array.isArray(dados.modulos) && dados.modulos.includes(MODULO)) { valor = { contratada: true, origem: 'XKEY', falha: false }; break; }
		} catch (e) {
			// 404/422/403: a Xkey não conhece este CNPJ (ou ele é de outro servidor). O resto é falha de conferência
			if (![403, 404, 422].includes(e && e.status)) {
				falha = true;
				console.error(`[Licença CBS] Falha ao conferir o CNPJ ${cnpj} na MaestriaTech:`, e && e.message ? e.message : e);
			}
		}
	}
	valor = valor || { contratada: false, origem: 'XKEY', falha };
	cache.set(chave, { valor, ate: Date.now() + (valor.falha ? CACHE_FALHA_MS : CACHE_MS) });
	return valor;
}

/** A raiz está contratada? (false também quando não foi possível conferir) */
const contratada = async (raiz, opcoes = {}) => (await conferir(raiz, opcoes)).contratada;

/**
 * Lança o erro de quem chama (Erro: classe com (status, mensagem, extra), ex.: ErroCredito) quando a raiz não está
 * contratada: 403 { licenca: false } com a mensagem para falar com a Xkey, ou 503 quando a Xkey não respondeu.
 */
async function exigir(raiz, { env = process.env, Erro = ErroLicenca, localizar = null } = {}) {
	const r = await conferir(raiz, { env, localizar });
	if (r.contratada) return true;
	if (r.falha) throw new Erro(503, MENSAGEM_FALHA, { licenca_indisponivel: true });
	throw new Erro(403, mensagem(raiz), { licenca: false });
}

/**
 * Para a tela (GET /painel_cbs/licenca): { contratada (alguma raiz da empresa contratada), raizes: [{ raiz, contratada }],
 * mensagem (null quando contratada) }. As raízes são as das filiais cadastradas em principal.empresas.
 */
async function situacao({ env = process.env, localizar = null } = {}) {
	const linhas = await b.consultar(`SELECT CNPJ cnpj FROM ${bancoEmpresa.banco('principal')}.empresas ORDER BY FILIAL`);
	const bases = [...new Set((linhas || []).map((l) => raizDe(l.cnpj)).filter((r) => r.length === 8))];
	const raizes = [];
	let falha = false;
	for (const raiz of bases) {
		const r = await conferir(raiz, { env, localizar });
		falha = falha || r.falha;
		raizes.push({ raiz, contratada: r.contratada });
	}
	const algum = raizes.some((r) => r.contratada);
	return {
		contratada: algum, raizes,
		mensagem: algum ? null : (falha ? MENSAGEM_FALHA : 'A Apuração assistida da CBS não está contratada para esta empresa. Os dados já importados continuam disponíveis; para buscar na Receita, fale com a MaestriaTech.'),
	};
}

module.exports = { conferir, contratada, exigir, situacao, variavel, formatarRaiz, mensagem, ErroLicenca, MODULO, VARIAVEL, MENSAGEM_FALHA, _limpar: () => cache.clear() };
