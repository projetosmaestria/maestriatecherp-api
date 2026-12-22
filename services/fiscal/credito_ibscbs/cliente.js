const { enderecoLocal } = require('../dfe/cliente');
const recusaToken = require('./recusa_token');

/*
 * Cliente da API da Plataforma da CBS (docs.receitafederal.gov.br/apuracao-cbs): token OAuth2 por credencial
 * (ClientId/ClientSecret gerados pelo contribuinte no portal) e as chamadas assíncronas de créditos, débitos, pagamentos,
 * recolhimentos e DARF.
 *
 *   CBS_LIBERADO=S   libera chamadas para fora da máquina. Sem ela só o simulador local responde (demo e testes).
 *   CBS_URL_API      troca o servidor (só o simulador, ex.: http://127.0.0.1:3086). Vazio = api.receitafederal.gov.br.
 *   CBS_CAMINHO_PRODUCAO / CBS_CAMINHO_PRODUCAO_RESTRITA  trocam o caminho de cada ambiente no servidor (padrão
 *                    apuracao-cbs/v2 e prr-apuracao-cbs/v2), para a Receita mudar o endereço da produção definitiva sem
 *                    nova versão (decisão 13 de docs/fiscal/fase3_cbs.md). Só [a-z0-9-] e "/", sem ".." e sem barra no
 *                    início; valor inválido é ignorado (vale o padrão) e registrado no console.
 *
 * ClientSecret, token e URL assinada nunca entram em log, mensagem de erro ou banco.
 */

const SERVIDOR = 'https://api.receitafederal.gov.br';
const CAMINHOS = { PRODUCAO: 'apuracao-cbs/v2', PRODUCAO_RESTRITA: 'prr-apuracao-cbs/v2' };
const VARIAVEIS_CAMINHO = { PRODUCAO: 'CBS_CAMINHO_PRODUCAO', PRODUCAO_RESTRITA: 'CBS_CAMINHO_PRODUCAO_RESTRITA' };
const avisados = new Set();

/** O caminho é aceito? Só letras minúsculas, números, "-" e "/", sem "..", sem "//" e sem barra no início. */
const caminhoValido = (v) => /^[a-z0-9-]+(\/[a-z0-9-]+)*\/?$/.test(v) && !v.includes('..');

/** Caminho da API da CBS no ambiente (PRODUCAO ou PRODUCAO_RESTRITA; outro valor = produção restrita). */
function caminhoApi(ambiente, env = process.env) {
	const chave = CAMINHOS[ambiente] ? ambiente : 'PRODUCAO_RESTRITA';
	const nome = VARIAVEIS_CAMINHO[chave];
	const valor = String(env[nome] ?? '').trim();
	if (!valor) return CAMINHOS[chave];
	if (!caminhoValido(valor)) {
		if (!avisados.has(`${nome}=${valor}`)) {
			avisados.add(`${nome}=${valor}`);
			console.error(`[CBS] ${nome} inválido ("${valor.slice(0, 80)}"): usando o padrão ${CAMINHOS[chave]}.`);
		}
		return CAMINHOS[chave];
	}
	return valor.replace(/\/+$/, '');
}
const TEMPO_MS = 30000;
const TEMPO_DOWNLOAD_MS = 180000;

class ErroReceita extends Error {
	constructor(mensagem, extra = {}) { super(mensagem); this.status = 502; Object.assign(this, extra); }
}

const servidor = (env) => String(env.CBS_URL_API || SERVIDOR).replace(/\/+$/, '');
const liberado = (env = process.env) => enderecoLocal(servidor(env)) || env.CBS_LIBERADO === 'S';

function exigirLiberado(env) {
	if (!liberado(env)) throw new ErroReceita('A busca na Receita está desligada neste servidor. Fale com o suporte da MaestriaTech para liberar (CBS_LIBERADO).', { status: 409, desligado: true });
}

async function chamar(url, opcoes, { buscar = fetch, tempo = TEMPO_MS } = {}) {
	try {
		return await buscar(url, { ...opcoes, redirect: 'error', signal: AbortSignal.timeout(tempo) });
	} catch (e) {
		throw new ErroReceita(e.name === 'TimeoutError' ? 'A Receita demorou demais para responder. Tente de novo mais tarde.' : 'Não foi possível conectar com a Receita. Tente de novo mais tarde.', { rede: true });
	}
}

const corpo = async (r) => { try { return await r.json(); } catch (e) { return {}; } };
// Corpo como texto (o /token pode responder HTML de gateway)
const textoDe = async (r) => { try { return typeof r.text === 'function' ? await r.text() : JSON.stringify(await r.json()); } catch (e) { return ''; } };

function erroDaResposta(r, j) {
	const codigo = String(j.codigoErro || '').slice(0, 60) || null;
	const detalhe = String(j.mensagemErro || '').slice(0, 200);
	const extra = { http: r.status, codigo };
	if (r.status === 429) return new ErroReceita('A Receita recusou: o limite de solicitações do dia acabou. Ele volta à meia-noite.', { ...extra, status: 409 });
	if (r.status === 401 || r.status === 403) return new ErroReceita(`A Receita não autorizou a credencial para este CNPJ${detalhe ? ` (${detalhe})` : ''}. Confira o ClientId e o ClientSecret.`, { ...extra, status: 422 });
	return new ErroReceita(`A Receita respondeu com erro ${r.status}${detalhe ? `: ${detalhe}` : ''}.`, extra);
}

const tokens = new Map();

// Carregado só na hora (o painel usa o banco; os testes do cliente chamam sem a raiz e não chegam a ele)
const painelCredencial = () => require('../painel_cbs/credencial');

/*
 * Validade da credencial (ClientId/ClientSecret, não a do token), quando a resposta do /token trouxer. A documentação da
 * Receita ainda não informa nenhum campo para isso (a conferir na produção restrita, docs/fiscal/credencial_cbs.md):
 * aceita o client_secret_expires_at do OAuth2 (segundos desde 1970; 0 = não vence) e devolve 'AAAA-MM-DD' ou null.
 */
function validadeDaCredencial(j) {
	const segundos = Number((j || {}).client_secret_expires_at);
	if (!Number.isFinite(segundos) || segundos <= 0) return null;
	const d = new Date(segundos * 1000);
	return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

/**
 * Pede o token. credencial: { id, segredo, ambiente, chave, base } — chave separa o token por empresa e credencial (sem
 * ela o token não fica guardado); base liga a recusa ao painel (sem ela, o painel não é tocado). forcar: pede à Receita
 * mesmo com um token guardado (Testar credencial). Devolve { valor, validade }.
 */
async function obterToken(credencial, { env = process.env, buscar, agora = Date.now(), forcar = false } = {}) {
	exigirLiberado(env);
	const guardado = credencial.chave && tokens.get(credencial.chave);
	if (!forcar && guardado && guardado.ate > agora) return { valor: guardado.valor, validade: guardado.validade };
	const r = await chamar(`${servidor(env)}/token`, {
		method: 'POST',
		headers: { Authorization: `Basic ${Buffer.from(`${credencial.id}:${credencial.segredo}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
		body: 'grant_type=client_credentials',
	}, { buscar });
	const texto = await textoDe(r);
	// Recusa x instabilidade num lugar só (recusa_token.js): só a recusa confirmada marca a credencial como recusada
	const c = recusaToken.classificar({ status: r.status, corpo: texto, tipoConteudo: r.headers && r.headers.get ? r.headers.get('content-type') : '' });
	if (c.resultado === 'RECUSADA') {
		const erro = new ErroReceita(c.mensagem, { status: 422, http: r.status, codigo: c.codigo, credencial: true });
		// Painel da CBS: grava a recusa e avisa quem configura (uma vez, até a credencial voltar a funcionar)
		await painelCredencial().aoObterToken(credencial, erro);
		throw erro;
	}
	if (c.resultado !== 'ACEITA') {
		// 4xx que o SAX não conhece: vai para "formatos novos" (API TOKEN) e conta como sem resposta. Nunca lança.
		if (c.conhecido === false) await require('../painel_cbs/formato_novo').conferirToken(c.formato);
		throw new ErroReceita(c.mensagem, { http: r.status, codigo: c.codigo || null });
	}
	const j = JSON.parse(texto);
	const validade = validadeDaCredencial(j);
	if (credencial.chave) tokens.set(credencial.chave, { valor: j.access_token, validade, ate: agora + Math.max((Number(j.expires_in) || 3600) - 120, 60) * 1000 });
	await painelCredencial().aoObterToken(credencial);
	return { valor: j.access_token, validade };
}

/** O token (guardado até perto de vencer). */
const token = async (credencial, opcoes = {}) => (await obterToken(credencial, opcoes)).valor;

async function requisitar(credencial, metodo, caminho, dados, opcoes = {}) {
	const env = opcoes.env || process.env;
	const t = await token(credencial, opcoes);
	const r = await chamar(`${servidor(env)}/${caminhoApi(credencial.ambiente, env)}/${caminho}`, {
		method: metodo, headers: { Authorization: `Bearer ${t}`, Accept: 'application/json', ...(dados ? { 'Content-Type': 'application/json' } : {}) }, body: dados ? JSON.stringify(dados) : undefined,
	}, opcoes);
	if (r.status === 401) tokens.delete(credencial.chave);
	return { r, j: await corpo(r) };
}

/** Pede o arquivo de uma API assíncrona (creditos, debitos, pagamentos, recolhimentos, pcont, rad). Devolve { tiquete, segundos }. */
async function solicitar(credencial, api, base, opcoes, dados = { urlRetorno: '' }) {
	const { r, j } = await requisitar(credencial, 'POST', `${api}/${base}`, dados, opcoes);
	if (!r.ok || !j.tiqueteSolicitacao) throw erroDaResposta(r, j);
	return { tiquete: String(j.tiqueteSolicitacao).slice(0, 100), segundos: Number(j.tEASegundos) > 0 ? Number(j.tEASegundos) : null };
}

/** Pede o arquivo de créditos. Devolve { tiquete, segundos }. */
const solicitarCreditos = (credencial, base, opcoes) => solicitar(credencial, 'creditos', base, opcoes);
/** Pede o arquivo de débitos (services/fiscal/debito_cbs). Devolve { tiquete, segundos }. */
const solicitarDebitos = (credencial, base, opcoes) => solicitar(credencial, 'debitos', base, opcoes);
/** Pede o arquivo dos pagamentos que quitam a CBS da empresa (services/fiscal/pagamento_cbs). Devolve { tiquete, segundos }. */
const solicitarPagamentos = (credencial, base, opcoes) => solicitar(credencial, 'pagamentos', base, opcoes);
/** Pede o arquivo do que a empresa recolheu como compradora (services/fiscal/pagamento_cbs). Devolve { tiquete, segundos }. */
const solicitarRecolhimentos = (credencial, base, opcoes) => solicitar(credencial, 'recolhimentos', base, opcoes);
/**
 * Pede um DARF (services/fiscal/darf_cbs): api 'pcont' (saldo do período, como contribuinte) ou 'rad' (notas do
 * fornecedor, como adquirente), com o corpo já montado. Não gasta a cota do dia. Devolve { tiquete, segundos }.
 */
function solicitarDarf(credencial, api, base, corpo, opcoes) {
	if (!['pcont', 'rad'].includes(api)) throw new ErroReceita('Tipo de DARF inválido.', { status: 422 });
	return solicitar(credencial, api, base, opcoes, corpo);
}

/** Situação do tíquete: { situacao, codigo, mensagem }. */
async function situacao(credencial, tiquete, opcoes) {
	const { r, j } = await requisitar(credencial, 'GET', `situacao/${encodeURIComponent(tiquete)}`, null, opcoes);
	const conhecida = ['PENDENTE', 'EM_PROCESSAMENTO', 'CONCLUIDA', 'ERRO', 'EXPIRADA'].includes(j.situacao);
	// Situação que o SAX não conhece: a busca segue como falha e o painel da CBS registra o caso
	if (!conhecida && r.ok) await require('../painel_cbs/formato_novo').conferirSituacao(j.situacao);
	if (!conhecida || r.status === 401) throw erroDaResposta(r, j);
	return { situacao: j.situacao, codigo: String(j.codigoErro || '').slice(0, 60) || null, mensagem: String(j.mensagemErro || '').slice(0, 400) || null };
}

/** Baixa o arquivo do tíquete (texto JSON). */
async function baixar(credencial, tiquete, opcoes = {}) {
	const env = opcoes.env || process.env;
	const { r, j } = await requisitar(credencial, 'GET', `download/${encodeURIComponent(tiquete)}`, null, opcoes);
	if (!r.ok || !j.urlAssinada) throw Object.assign(erroDaResposta(r, j), r.status === 404 ? { indisponivel: true } : {});
	const url = String(j.urlAssinada);
	if (!/^https:\/\//i.test(url) && !(enderecoLocal(servidor(env)) && enderecoLocal(url))) throw new ErroReceita('A Receita devolveu um endereço de arquivo inválido.');
	// A URL já é assinada: vai sem o token
	const arquivo = await chamar(url, { method: 'GET' }, { buscar: opcoes.buscar, tempo: TEMPO_DOWNLOAD_MS });
	if (!arquivo.ok) throw new ErroReceita(`Não foi possível baixar o arquivo da Receita (erro ${arquivo.status}).`, { http: arquivo.status });
	const texto = await arquivo.text();
	// Validação da integração (services/fiscal/credencial_cbs): guarda a resposta bruta do passo deste tíquete. Nunca lança.
	await require('../credencial_cbs/validacao').aoBaixar(tiquete, texto);
	return texto;
}

const MAX_PDF = 5 * 1024 * 1024;

/** Baixa o PDF do DARF pelo link da Receita (sem o token). Devolve o Buffer ou lança ErroReceita. */
async function baixarPdf(link, opcoes = {}) {
	const env = opcoes.env || process.env;
	const url = String(link || '');
	if (!/^https:\/\//i.test(url) && !(enderecoLocal(servidor(env)) && enderecoLocal(url))) throw new ErroReceita('A Receita devolveu um endereço de PDF inválido.');
	const r = await chamar(url, { method: 'GET' }, { buscar: opcoes.buscar, tempo: TEMPO_DOWNLOAD_MS });
	if (!r.ok) throw new ErroReceita(`Não foi possível baixar o PDF do DARF (erro ${r.status}).`, { http: r.status });
	const pdf = Buffer.from(await r.arrayBuffer());
	if (pdf.length > MAX_PDF || pdf.slice(0, 4).toString() !== '%PDF') throw new ErroReceita('O arquivo do DARF não é um PDF.');
	return pdf;
}

module.exports = { caminho: caminhoApi, caminhoValido, baixarPdf, token, obterToken, validadeDaCredencial, solicitarCreditos, solicitarDebitos, solicitarPagamentos, solicitarRecolhimentos, solicitarDarf, situacao, baixar, liberado, esquecer: (chave) => tokens.delete(chave), ErroReceita };
