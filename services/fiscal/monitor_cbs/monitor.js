const contexto = require('../../../utils/contexto_requisicao');
const bancoEmpresa = require('../../../utils/banco_empresa');
const empresasXkey = require('../../geral/empresa_cnpj');
const regras = require('./regras');
const leitura = require('./leitura');

/*
 * Monitor interno da CBS (docs/fiscal/monitor_cbs.md): lê, empresa a empresa, a saúde técnica da integração com a
 * Apuração Assistida da CBS e monta a resposta de GET /monitor_cbs.
 *
 * - Lista: { cnpj, nome, servidor_proprio } (a do Acesso restrito da Xkey, ou a das rotinas no e-mail diário). Com
 *   MULTI_EMPRESA=N (banco único, demo) a lista é só a empresa padrão (cnpj nulo).
 * - Servidor próprio (servidor_proprio da Xkey ou url_node na consulta do CNPJ): NAO_MONITORADA, sem tentar ler.
 * - Prefixo e IP de cada empresa pela consulta de sempre (empresa_cnpj.localizar, com o cache de 10 min dela). As
 *   consultas que vão à Xkey ficam numa fila, uma a cada 1,2 s (o limite por IP é dividido com o login de todas as
 *   empresas, como no Atualizar banco); 429 ou Xkey fora do ar: ERRO só daquela empresa.
 * - Até 4 empresas lidas por vez, 10 s por empresa (erro ou tempo: ERRO "Não foi possível ler").
 * - Resultado de cada empresa guardado 10 min em memória (cache por CNPJ, vale para qualquer lista); atualizar ignora.
 * - A requisição espera a leitura até `esperarMs` (25 s na rota); o que não terminou continua em segundo plano e a
 *   resposta vem com em_andamento: true e o progresso (a tela pergunta de novo em seguida).
 */

let CONCORRENCIA = 4;
let LIMITE_MS = 10 * 1000;
let CACHE_MS = 10 * 60 * 1000;
let ESPACO_XKEY_MS = 1200;
const PADRAO = '(empresa padrão)';

const cache = new Map(); // chave -> { em: Date.now(), dados }
const lendo = new Map(); // chave -> Promise
const fila = [];
let ativas = 0;
let filaXkey = Promise.resolve();

const esperar = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
const chaveDe = (item) => item.cnpj || PADRAO;
const agoraIso = () => require('../painel_cbs/consulta').agoraLocal().completo;

class ErroTempo extends Error {}

/** Executa com limite de tempo (a consulta que passar do limite segue no banco, mas o resultado é descartado). */
function comLimite(promessa, ms) {
	let timer;
	return Promise.race([
		promessa.finally(() => clearTimeout(timer)),
		new Promise((_, falha) => { timer = setTimeout(() => falha(new ErroTempo(`passou de ${Math.round(ms / 1000)} s`)), ms); }),
	]);
}

/** Prefixo e IP pela Xkey, uma consulta por vez e espaçadas (a que veio do cache não espera). */
function localizar(cnpj) {
	const vez = filaXkey.then(async () => {
		const inicio = Date.now();
		try {
			return await empresasXkey.localizar(cnpj);
		} finally {
			if (Date.now() - inicio > 30) await esperar(ESPACO_XKEY_MS);
		}
	});
	filaXkey = vez.catch(() => {});
	return vez;
}

const base = (item) => ({ cnpj: item.cnpj || null, nome: item.nome || item.cnpj || '', prefixo: null, servidor_proprio: !!item.servidor_proprio });
const vazio = { script: null, liberado: null, raizes: [], formatos_novos: [], semaforo: null };

function situacao(dados, s, motivos) {
	return { ...dados, situacao: s, situacao_rotulo: regras.SITUACOES[s], motivos };
}

/** Lê uma empresa da lista (nunca lança). */
async function lerEmpresa(item) {
	const dados = { ...base(item), ...vazio };
	if (dados.servidor_proprio) return situacao(dados, 'NAO_MONITORADA', ['Servidor próprio: não monitorada']);
	let empresa;
	if (!item.cnpj) {
		empresa = bancoEmpresa.empresaPadrao();
	} else {
		try {
			empresa = await localizar(item.cnpj);
		} catch (e) {
			return situacao(dados, 'ERRO', [`Não foi possível ler: ${e.status ? e.message : 'falha ao consultar a empresa na MaestriaTech'}`]);
		}
		if (empresa.urlApi) return situacao({ ...dados, servidor_proprio: true, prefixo: empresa.prefixo }, 'NAO_MONITORADA', ['Servidor próprio: não monitorada']);
	}
	dados.prefixo = empresa.prefixo || null;
	if (!item.nome && empresa.nome) dados.nome = empresa.nome;
	try {
		const agora = require('../painel_cbs/consulta').agoraLocal();
		const lido = await comLimite(new Promise((ok, falha) => {
			contexto.executar({ empresa }, () => leitura.ler({ agora, localizar }).then(ok, falha));
		}), LIMITE_MS);
		const completo = { ...dados, ...lido, liberado: require('../credito_ibscbs/cliente').liberado() };
		const r = regras.classificar(completo, agora.data);
		return { ...completo, ...r };
	} catch (e) {
		if (!(e instanceof ErroTempo)) console.error(`[Monitor CBS] ${item.cnpj || PADRAO}:`, e.message);
		return situacao(dados, 'ERRO', [`Não foi possível ler: ${e instanceof ErroTempo ? `o banco não respondeu (${e.message})` : 'erro ao ler o banco'}`]);
	}
}

/** Fila de leitura: no máximo CONCORRENCIA empresas ao mesmo tempo. */
function proxima() {
	while (ativas < CONCORRENCIA && fila.length) {
		const { item, ok } = fila.shift();
		ativas += 1;
		lerEmpresa(item).then((r) => {
			cache.set(chaveDe(item), { em: Date.now(), lido_em: agoraIso(), dados: r });
			ok(r);
		}).finally(() => {
			lendo.delete(chaveDe(item));
			ativas -= 1;
			proxima();
		});
	}
}

function agendar(item) {
	const k = chaveDe(item);
	if (lendo.has(k)) return lendo.get(k);
	const p = new Promise((ok) => { fila.push({ item, ok }); });
	lendo.set(k, p);
	proxima();
	return p;
}

const fresco = (k) => {
	const c = cache.get(k);
	return c && Date.now() - c.em < CACHE_MS ? c : null;
};

/** Lista da empresa padrão (MULTI_EMPRESA=N): o nome e o CNPJ da primeira empresa do banco. */
async function listaPadrao() {
	try {
		const b = require('../dfe/banco');
		const [l] = await new Promise((ok, falha) => {
			contexto.executar({ empresa: bancoEmpresa.empresaPadrao() }, () => b.consultar(`SELECT TRIM(NOME_REDUZ) nome, TRIM(RAZAO_SOCIAL) razao, CNPJ cnpj FROM \`${process.env.DB_PREFIX}_principal\`.empresas ORDER BY FILIAL LIMIT 1`).then(ok, falha));
		});
		return [{ cnpj: null, nome: (l && (l.nome || l.razao)) || process.env.DB_PREFIX, cnpj_exibicao: l ? String(l.cnpj || '').replace(/\D/g, '') : '', servidor_proprio: false }];
	} catch (e) {
		return [{ cnpj: null, nome: process.env.DB_PREFIX, servidor_proprio: false }];
	}
}

/**
 * Monta o monitor da lista. { atualizar, esperarMs, texto, situacao }. Devolve o formato de GET /monitor_cbs.
 * Instabilidade, formatos e resumo valem para a lista inteira (os filtros só escolhem as empresas devolvidas).
 */
async function montar(lista, { atualizar = false, esperarMs = 25000, texto = '', situacao: filtro = '', contratada = '' } = {}) {
	const itens = bancoEmpresa.multiEmpresa() ? lista : await listaPadrao();
	const pendentes = [];
	let doCache = 0;
	for (const item of itens) {
		const k = chaveDe(item);
		if (atualizar && !lendo.has(k)) cache.delete(k);
		if (fresco(k) && !lendo.has(k)) { doCache += 1; continue; }
		pendentes.push(agendar(item));
	}
	if (pendentes.length) {
		const todas = Promise.all(pendentes);
		if (Number.isFinite(esperarMs)) {
			let timer;
			await Promise.race([todas, new Promise((ok) => { timer = setTimeout(ok, esperarMs); })]);
			clearTimeout(timer);
		} else await todas;
	}
	const lidas = [];
	const datas = [];
	for (const item of itens) {
		const c = fresco(chaveDe(item)) || (lendo.has(chaveDe(item)) ? null : cache.get(chaveDe(item)));
		if (!c) continue;
		// CNPJ e nome da lista (o da Xkey), com o CNPJ do banco no modo de empresa única
		lidas.push({ ...c.dados, cnpj: item.cnpj || item.cnpj_exibicao || null, nome: c.dados.nome || item.nome || '' });
		datas.push(c.lido_em);
	}
	const todas = regras.ordenar(lidas);
	const em = itens.length - lidas.length;
	return {
		gerado_em: datas.length ? datas.sort()[0] : agoraIso(),
		em_cache: itens.length > 0 && doCache === itens.length,
		em_andamento: em > 0,
		progresso: { lidas: lidas.length, total: itens.length },
		resumo: regras.resumo(todas),
		instabilidade: regras.instabilidade(todas),
		formatos_novos: regras.formatosAgregados(todas),
		empresas: regras.filtrar(todas, { texto, situacao: filtro, contratada }),
	};
}

function _configurar(o = {}) {
	if (o.concorrencia !== undefined) CONCORRENCIA = o.concorrencia;
	if (o.limiteMs !== undefined) LIMITE_MS = o.limiteMs;
	if (o.cacheMs !== undefined) CACHE_MS = o.cacheMs;
	if (o.espacoXkeyMs !== undefined) ESPACO_XKEY_MS = o.espacoXkeyMs;
	if (o.limpar) { cache.clear(); lendo.clear(); fila.length = 0; ativas = 0; filaXkey = Promise.resolve(); }
}

module.exports = { montar, lerEmpresa, comLimite, _configurar, _estado: () => ({ cache, lendo, fila, ativas }) };
