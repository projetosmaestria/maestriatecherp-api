const fetch = require('node-fetch');
const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;

/*
 * Cliente HTTP da API da Qive (antiga Arquivei), comum às telas Notas Fiscais Qive, Notas Fiscais de Serviço Qive e Conhecimentos de Transporte Qive,
 * como o SAX desktop (_Shared/integracoes/Qive/uIntegracaoQive.pas). Cabeçalhos X-API-ID, X-API-KEY e
 * X-Use-ApiGateway: always.
 *   NF-e : GET  {base}/v1/nfe/{received|emitted|transporter|authorized}?cnpj[]=&created_at[from]=&created_at[to]=&limit=&cursor=
 *          → { status, count, data: [{ access_key, xml (base64) }] }
 *   NFS-e: POST {base}/v1/dfe/nfse  { fields, Filters: { ownerRoles, EmitterCnpj, CreatedAt: { From, To } }, Paginator }
 *          → { total, nfses: [{ id, originalXml (base64), xmlAbrasf (base64) }], paginator }
 *   CT-e : POST {base}/v1/dfe/cte   { fields: [Xml, AccessKey], Filters: { IsTaker, EmitterCnpj, CreatedAt: { From, To } }, limit, Paginator }
 *          → { Total, Ctes: [{ AccessKey, Xml (base64) }], paginator }
 *
 * Configuração por empresa (tela Integrações > Qive, controllers/parametro/integracao_qive.js) na tabela do desktop principal.integracao_qive (EMPRESA_ID, ATIVO, HOMOLOGACAO, API_ID,
 * API_KEY). API_ID e API_KEY nunca saem desta camada (nem no log nem nas respostas).
 *
 * Endereços:
 *   produção https://api.arquivei.com.br · homologação (HOMOLOGACAO = 'S') https://sandbox-api.arquivei.com.br
 *   QIVE_URL_BASE   troca o endereço (testes e simulador)
 *   QIVE_LIBERADO=S libera chamadas a endereço que não seja local (127.0.0.1/localhost). Sem ela nenhuma chamada sai
 *                   da máquina: a API de desenvolvimento nunca consulta a Qive de verdade com as chaves dos clientes.
 */

const URL_PRODUCAO = 'https://api.arquivei.com.br';
const URL_HOMOLOGACAO = 'https://sandbox-api.arquivei.com.br';
const TEMPO_LIMITE_MS = 60000;
const TENTATIVAS_429 = 3;
const CONFIGURAR = 'Confira em Parâmetros e Configurações > Integrações > Qive.';

/** Campos das NFS-e pedidos à Qive: o id, o XML original e o XML no padrão ABRASF (o desktop também pede esses). */
const CAMPOS_NFSE = ['id', 'xmlAbrasf', 'originalXml'];

const texto = (v) => String(v ?? '').trim();
const enderecoLocal = (url) => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i.test(url);
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const base64 = (v) => Buffer.from(texto(v), 'base64').toString('utf8');

function urlBase(config) {
	const troca = texto(process.env.QIVE_URL_BASE).replace(/\/+$/, '');
	if (troca) return troca;
	return config.homologacao ? URL_HOMOLOGACAO : URL_PRODUCAO;
}

function conferirLiberacao(url) {
	if (!enderecoLocal(url) && process.env.QIVE_LIBERADO !== 'S') {
		throw new ErroBaixa(503, 'As consultas à Qive estão desligadas neste servidor (falta liberar a integração no servidor da API: QIVE_LIBERADO=S).');
	}
}

/** Configuração da empresa (com as chaves: uso interno) ou null. */
async function configuracao(empresaId) {
	const [l] = await b.consultar(`SELECT ID, EMPRESA_ID, ATIVO, HOMOLOGACAO, API_ID, API_KEY FROM ${b.PRI()}.integracao_qive WHERE EMPRESA_ID = :e ORDER BY ID LIMIT 1`, { e: Number(empresaId) || 0 });
	if (!l) return null;
	return {
		empresaId: Number(l.EMPRESA_ID), ativo: l.ATIVO === 'S', homologacao: l.HOMOLOGACAO === 'S',
		apiId: texto(l.API_ID), apiKey: texto(l.API_KEY),
	};
}

/** Configuração pronta para consultar (ativa e com as chaves) ou erro 409 explicando o que falta. */
async function configuracaoAtiva(empresaId) {
	const c = await configuracao(empresaId);
	if (!c || !c.ativo) throw new ErroBaixa(409, `A integração Qive não está ativa para esta empresa. ${CONFIGURAR}`);
	if (!c.apiId || !c.apiKey) throw new ErroBaixa(409, `O acesso da API Qive (API ID e API KEY) não foi informado para esta empresa. ${CONFIGURAR}`);
	return c;
}

/** Mensagem da Qive no corpo do erro (sem repetir o corpo inteiro). */
function mensagemDoCorpo(corpo) {
	if (!corpo || typeof corpo !== 'object') return '';
	const s = corpo.status && typeof corpo.status === 'object' ? corpo.status.message : '';
	return texto(s || corpo.message || corpo.error || (corpo.errors && JSON.stringify(corpo.errors))).slice(0, 300);
}

function erroHttp(status, corpo) {
	const detalhe = mensagemDoCorpo(corpo);
	if (status === 401 || status === 403) return new ErroBaixa(502, `A Qive recusou o acesso da empresa (API ID ou API KEY inválidos). ${CONFIGURAR}`);
	if (status === 429) return new ErroBaixa(503, 'A Qive pediu para esperar (limite de consultas). Tente de novo em instantes.');
	if (status === 400 || status === 422) return new ErroBaixa(422, `A Qive não aceitou a consulta${detalhe ? `: ${detalhe}` : '.'}`);
	return new ErroBaixa(502, `Não foi possível consultar a Qive agora (HTTP ${status}${detalhe ? `: ${detalhe}` : ''}). Tente de novo em instantes.`);
}

/**
 * Uma chamada à Qive (GET, ou POST com `corpo` em JSON), com tempo limite e espera no 429 (Retry-After até 10 s).
 * Devolve o JSON da resposta.
 */
async function chamar(config, caminho, { corpo } = {}) {
	const url = `${urlBase(config)}${caminho}`;
	conferirLiberacao(url);
	const opcoes = {
		method: corpo ? 'POST' : 'GET', timeout: TEMPO_LIMITE_MS,
		headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-API-ID': config.apiId, 'X-API-KEY': config.apiKey, 'X-Use-ApiGateway': 'always' },
		...(corpo ? { body: JSON.stringify(corpo) } : {}),
	};
	for (let tentativa = 1; ; tentativa += 1) {
		let resposta;
		try {
			resposta = await fetch(url, opcoes);
		} catch (e) {
			throw new ErroBaixa(502, `Não foi possível falar com a Qive (${e.type === 'request-timeout' ? 'tempo esgotado' : 'falha de rede'}). Tente de novo em instantes.`);
		}
		const json = await resposta.json().catch(() => null);
		if (resposta.status === 429 && tentativa < TENTATIVAS_429) {
			await esperar(Math.min(Number(resposta.headers.get('retry-after')) || 2, 10) * 1000);
			continue;
		}
		if (!resposta.ok) throw erroHttp(resposta.status, json);
		if (!json || typeof json !== 'object') throw new ErroBaixa(502, 'A Qive respondeu num formato inesperado. Tente de novo em instantes.');
		return json;
	}
}

/* ---------------------------------------------------------------- NF-e */

/** Corpo da Qive (NF-e) → [{ chave, xml }]; o XML vem em base64. */
function notasDoCorpo(corpo) {
	if (!Number(corpo.count) || !Array.isArray(corpo.data)) return [];
	const status = texto(corpo.status && corpo.status.message).toLowerCase();
	if (status && status !== 'ok') throw new ErroBaixa(502, `A Qive respondeu com erro: ${mensagemDoCorpo(corpo)}`);
	return corpo.data.map((d) => ({ chave: texto(d.access_key), xml: base64(d.xml) }));
}

function consultaQive({ papel, cnpj, de, ate, limite, cursor, chaves }) {
	const p = [];
	if (cnpj) p.push(`cnpj[]=${encodeURIComponent(cnpj)}`);
	(chaves || []).forEach((c) => p.push(`access_key[]=${encodeURIComponent(c)}`));
	if (de) p.push(`created_at[from]=${de}`, `created_at[to]=${ate}`);
	p.push(`limit=${limite}`, `cursor=${cursor}`);
	return `/v1/nfe/${papel}?${p.join('&')}`;
}

/**
 * Todas as NF-e do período, página a página (o desktop também lia até acabar). Para em `maximo` e avisa (truncado).
 * Devolve { notas: [{ chave, xml }], truncado }.
 */
async function buscarNotas(config, { papel, cnpj, de, ate, porPagina, maximo }) {
	const notas = [];
	for (let cursor = 0; ; cursor += porPagina) {
		const pagina = notasDoCorpo(await chamar(config, consultaQive({ papel, cnpj, de, ate, limite: porPagina, cursor })));
		notas.push(...pagina);
		if (pagina.length < porPagina) return { notas, truncado: false };
		if (notas.length >= maximo) return { notas: notas.slice(0, maximo), truncado: true };
	}
}

/** Uma NF-e pela chave (quando a consulta guardada já expirou). Devolve { chave, xml } ou null. */
async function buscarPorChave(config, { papel, chave }) {
	const [nota] = notasDoCorpo(await chamar(config, consultaQive({ papel, chaves: [chave], limite: 1, cursor: 0 })));
	return nota || null;
}

/** Teste de conexão: uma NF-e recebida do último dia, só leitura. Devolve a quantidade que veio (0 ou 1); erro de acesso sobe. */
async function testar(config, hoje) {
	return notasDoCorpo(await chamar(config, consultaQive({ papel: 'received', de: hoje, ate: hoje, limite: 1, cursor: 0 }))).length;
}

/* ---------------------------------------------------------------- NFS-e */

/** Corpo do POST de NFS-e, como o desktop (getListaJSONNFSe): papel, CNPJ do emitente, período de entrada e paginador. */
function consultaNfse({ papel, cnpj, de, ate, paginador }) {
	const filtros = { ownerRoles: [papel] };
	if (cnpj) filtros.EmitterCnpj = [cnpj];
	filtros.CreatedAt = { From: de, To: `${ate} 23:59:59` };
	const corpo = { fields: CAMPOS_NFSE, Filters: filtros };
	if (paginador) corpo.Paginator = paginador;
	return corpo;
}

/** Corpo da Qive (NFS-e) → { notas: [{ id, xml, xmlAbrasf }], paginador }; os XMLs vêm em base64. */
function nfseDoCorpo(corpo) {
	const paginador = texto(corpo.paginator);
	if (!Number(corpo.total) || !Array.isArray(corpo.nfses)) return { notas: [], paginador };
	return {
		notas: corpo.nfses.map((d) => ({ id: texto(d.id), xml: base64(d.originalXml), xmlAbrasf: d.xmlAbrasf ? base64(d.xmlAbrasf) : '' })),
		paginador,
	};
}

/**
 * Todas as NFS-e do período, seguindo o paginador da Qive até ele acabar (como o desktop). Para em `maximo` e avisa
 * (truncado); um paginador repetido também encerra, para nunca ficar em laço. Devolve { notas, truncado }.
 */
async function buscarNfse(config, { papel, cnpj, de, ate, maximo }) {
	const notas = [];
	const vistos = new Set();
	let paginador = '';
	for (;;) {
		const pagina = nfseDoCorpo(await chamar(config, '/v1/dfe/nfse', { corpo: consultaNfse({ papel, cnpj, de, ate, paginador }) }));
		notas.push(...pagina.notas);
		if (notas.length >= maximo) return { notas: notas.slice(0, maximo), truncado: notas.length > maximo || Boolean(pagina.paginador) };
		if (!pagina.notas.length || !pagina.paginador || vistos.has(pagina.paginador)) return { notas, truncado: false };
		vistos.add(pagina.paginador);
		paginador = pagina.paginador;
	}
}

/* ---------------------------------------------------------------- CT-e */

/** Campos e tamanho da página do CT-e, como o desktop (getListaJSONCTe). */
const CAMPOS_CTE = ['Xml', 'AccessKey'];
const POR_PAGINA_CTE = 500;

/** Corpo do POST de CT-e, como o desktop: tomador ou não, CNPJ do emitente, período de entrada, limite e paginador. */
function consultaCte({ tomador, cnpj, de, ate, paginador }) {
	const filtros = { IsTaker: Boolean(tomador) };
	if (cnpj) filtros.EmitterCnpj = [cnpj];
	filtros.CreatedAt = { From: de, To: `${ate} 23:59:59` };
	const corpo = { fields: CAMPOS_CTE, Filters: filtros, limit: POR_PAGINA_CTE };
	if (paginador) corpo.Paginator = paginador;
	return corpo;
}

/** Corpo da Qive (CT-e) → { conhecimentos: [{ chave, xml }], paginador }; o XML vem em base64. Aceita Total/total e Ctes/ctes. */
function cteDoCorpo(corpo) {
	const paginador = texto(corpo.paginator ?? corpo.Paginator);
	const lista = corpo.Ctes ?? corpo.ctes;
	if (!Number(corpo.Total ?? corpo.total) || !Array.isArray(lista)) return { conhecimentos: [], paginador };
	return { conhecimentos: lista.map((d) => ({ chave: texto(d.AccessKey ?? d.accessKey).replace(/\D/g, ''), xml: base64(d.Xml ?? d.xml) })), paginador };
}

/**
 * Todos os CT-e do período, seguindo o paginador até acabar (o desktop também lia até acabar). Para em `maximo` e
 * avisa (truncado); um paginador repetido encerra, para nunca ficar em laço. Devolve { conhecimentos, truncado }.
 */
async function buscarCte(config, { tomador, cnpj, de, ate, maximo }) {
	const conhecimentos = [];
	const vistos = new Set();
	let paginador = '';
	for (;;) {
		const pagina = cteDoCorpo(await chamar(config, '/v1/dfe/cte', { corpo: consultaCte({ tomador, cnpj, de, ate, paginador }) }));
		conhecimentos.push(...pagina.conhecimentos);
		if (conhecimentos.length >= maximo) return { conhecimentos: conhecimentos.slice(0, maximo), truncado: conhecimentos.length > maximo || Boolean(pagina.paginador) };
		if (!pagina.conhecimentos.length || !pagina.paginador || vistos.has(pagina.paginador)) return { conhecimentos, truncado: false };
		vistos.add(pagina.paginador);
		paginador = pagina.paginador;
	}
}

module.exports = {
	configuracao, configuracaoAtiva, urlBase, chamar, testar, CONFIGURAR,
	buscarNotas, buscarPorChave, consultaQive, notasDoCorpo,
	buscarNfse, consultaNfse, nfseDoCorpo,
	buscarCte, consultaCte, cteDoCorpo,
	URL_PRODUCAO, URL_HOMOLOGACAO, CAMPOS_NFSE, CAMPOS_CTE, POR_PAGINA_CTE,
};
