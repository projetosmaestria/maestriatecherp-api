const fetchPadrao = require('node-fetch');

/*
 * API dos Correios (https://api.correios.com.br), as mesmas chamadas do SAX desktop (uIntegracaoCorreioAPI.pas):
 *   POST /token/v1/autentica/cartaopostagem                             usuário e senha em Basic, cartão no corpo → token
 *   POST /prepostagem/v1/prepostagens                                   pré-postagem → { id, codigoObjeto }
 *   POST /prepostagem/v1/prepostagens/rotulo/assincrono/pdf             pede a etiqueta → { idRecibo }
 *   GET  /prepostagem/v1/prepostagens/rotulo/download/assincrono/<id>   → { dados: PDF em base64 }; PPN-288 = ainda não ficou pronta
 *   GET  /prepostagem/v1/prepostagens/declaracaoconteudo/<id>           → HTML
 *   GET  /preco/v1/nacional/<serviço>?...                               → { pcFinal }
 *   GET  /meucontrato/v1/empresas/<cnpj>/contratos/<contrato>/cartoes/<cartão>/servicos  → { itens: [{ codigo, descricao }] }
 *
 * CORREIOS_LIBERADO=S libera as chamadas aos Correios de verdade; sem ela só endereço local responde (o simulador do
 * demo, demo/correios_simulado.js). CORREIOS_URL troca o endereço. CORREIOS_TEMPO_LIMITE_MS: padrão 30000.
 * Usuário, senha e token nunca entram em mensagem de erro.
 */

const URL_PADRAO = 'https://api.correios.com.br';
const ROTULO = '/prepostagem/v1/prepostagens/rotulo';

class ErroCorreios extends Error {
	constructor(mensagem, extra = {}) { super(mensagem); Object.assign(this, { status: 0, codigo: '', incerto: false }, extra); }
}

const urlBase = (env = process.env) => String(env.CORREIOS_URL || URL_PADRAO).replace(/\/+$/, '');
const enderecoLocal = (url) => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i.test(url);
const liberado = (env = process.env) => enderecoLocal(urlBase(env)) || env.CORREIOS_LIBERADO === 'S';

function mascarar(t, segredos) {
	let r = String(t || '');
	for (const s of segredos.filter((x) => x && String(x).length > 2)) r = r.split(s).join('***');
	return r.length > 500 ? `${r.slice(0, 500)}...` : r;
}

/** Texto do erro: os Correios respondem { msgs: [...] }, { mensagem } ou { causa }. */
function mensagemDe(json, bruto) {
	if (json && Array.isArray(json.msgs) && json.msgs.length) return json.msgs.map((m) => (typeof m === 'string' ? m : (m && (m.texto || m.mensagem)) || '')).filter(Boolean).join(' ');
	const m = json && (json.mensagem || json.message || json.causa || json.txErro);
	return typeof m === 'string' && m ? m : String(bruto || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

async function chamar(metodo, caminho, { corpo, autorizacao, segredos = [], html = false, fetch = fetchPadrao, env = process.env } = {}) {
	if (!liberado(env)) throw new ErroCorreios('As chamadas aos Correios não estão liberadas neste servidor (CORREIOS_LIBERADO).', { status: 503, codigo: 'nao_liberado' });
	const limite = Number(env.CORREIOS_TEMPO_LIMITE_MS) || 30000;
	const controle = new AbortController();
	const relogio = setTimeout(() => controle.abort(), limite);
	let resposta;
	let bruto = '';
	try {
		resposta = await fetch(urlBase(env) + caminho, {
			method: metodo, signal: controle.signal, body: corpo === undefined ? undefined : JSON.stringify(corpo),
			headers: { Accept: html ? 'text/html, */*' : 'application/json', Authorization: autorizacao, ...(corpo === undefined ? {} : { 'Content-Type': 'application/json' }) },
		});
		bruto = await resposta.text();
	} catch (e) {
		const motivo = e && e.name === 'AbortError' ? `sem resposta em ${Math.round(limite / 1000)} segundos` : 'falha na conexão';
		// Conexão que nem começou não criou nada; nos outros casos os Correios podem ter recebido o pedido
		const incerto = !/^(ECONNREFUSED|ENOTFOUND|EAI_AGAIN)$/.test((e && e.code) || '');
		throw new ErroCorreios(`Não foi possível falar com os Correios: ${motivo}.`, { codigo: 'rede', incerto });
	} finally { clearTimeout(relogio); }
	let json = null;
	try { json = bruto ? JSON.parse(bruto) : null; } catch (e) { json = null; }
	if (!resposta.ok) {
		const m = mascarar(mensagemDe(json, bruto), segredos);
		throw new ErroCorreios(m || `Os Correios recusaram a chamada (HTTP ${resposta.status}).`, {
			status: resposta.status, codigo: /PPN-288/.test(bruto) ? 'processando' : 'recusado', incerto: [502, 503, 504].includes(resposta.status),
		});
	}
	if (html) return bruto;
	if (!json || typeof json !== 'object') throw new ErroCorreios('Os Correios responderam num formato inesperado.', { status: resposta.status, codigo: 'formato' });
	return json;
}

async function autenticar({ usuario, senha, cartao }, opcoes) {
	const autorizacao = `Basic ${Buffer.from(`${usuario}:${senha}`).toString('base64')}`;
	try {
		const r = await chamar('POST', '/token/v1/autentica/cartaopostagem', { ...opcoes, corpo: { numero: cartao }, autorizacao, segredos: [usuario, senha] });
		if (!r.token) throw new ErroCorreios('Os Correios não devolveram o acesso.', { codigo: 'formato' });
		return { token: String(r.token), validade: String(r.expiraEm || '').slice(0, 19).replace('T', ' ') };
	} catch (e) {
		if (e.status === 401 || e.status === 403) throw new ErroCorreios('Os Correios recusaram o acesso: confira o usuário, a senha e o cartão de postagem.', { status: e.status, codigo: 'acesso' });
		throw e;
	}
}

const com = (token, opcoes = {}) => ({ ...opcoes, autorizacao: `Bearer ${token}`, segredos: [token] });
const prePostar = (token, corpo, o) => chamar('POST', '/prepostagem/v1/prepostagens', { ...com(token, o), corpo });
const pedirRotulo = (token, id, o) => chamar('POST', `${ROTULO}/assincrono/pdf`, { ...com(token, o), corpo: { idsPrePostagem: [id], tipoRotulo: 'P', formatoRotulo: 'ET' } });
const baixarRotulo = (token, recibo, o) => chamar('GET', `${ROTULO}/download/assincrono/${encodeURIComponent(recibo)}`, com(token, o));
const declaracao = (token, id, o) => chamar('GET', `/prepostagem/v1/prepostagens/declaracaoconteudo/${encodeURIComponent(id)}`, { ...com(token, o), html: true });
const cotar = (token, servico, parametros, o) => chamar('GET', `/preco/v1/nacional/${encodeURIComponent(servico)}?${new URLSearchParams(parametros)}`, com(token, o));

const POR_PAGINA = 50;
/** Serviços do cartão de postagem no contrato, em ordem de descrição. */
async function servicos(token, { cnpj, contrato, cartao }, o) {
	const caminho = `/meucontrato/v1/empresas/${encodeURIComponent(cnpj)}/contratos/${encodeURIComponent(contrato)}/cartoes/${encodeURIComponent(cartao)}/servicos`;
	const lista = new Map();
	for (let pagina = 0; pagina < 10; pagina += 1) {
		const r = await chamar('GET', `${caminho}?page=${pagina}&size=${POR_PAGINA}`, com(token, o));
		const itens = Array.isArray(r.itens) ? r.itens : [];
		for (const i of itens) if (i && i.codigo) lista.set(String(i.codigo).trim(), String(i.descricao || '').trim());
		if (itens.length < POR_PAGINA) break;
	}
	return [...lista].map(([codigo, descricao]) => ({ codigo, descricao })).sort((a, b) => a.descricao.localeCompare(b.descricao, 'pt-BR'));
}

module.exports = { ErroCorreios, liberado, urlBase, autenticar, prePostar, pedirRotulo, baixarRotulo, declaracao, cotar, servicos };
