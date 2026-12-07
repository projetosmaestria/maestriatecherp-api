const fetch = require('node-fetch');

/*
 * Cliente HTTP do SysNF (https://sysnf.com.br/downloads/postman/SysNF-API.md).
 *
 * Segurança:
 *   SYSNF_LIBERADO=S   libera chamadas a endereço que não seja local (127.0.0.1/localhost). Sem ela, NENHUMA chamada sai da
 *                      máquina: desenvolvimento, testes e o demo nunca falam com o SysNF real (que emite documento fiscal
 *                      de verdade em produção).
 *   Os tokens (X-API-Key e X-Emitente-Token), o certificado e a senha nunca vão para o log, para a mensagem de erro nem
 *   para a resposta da API do SAX Web.
 *
 * Repetição: nenhuma. Nota em situação "pendente" nunca é reenviada às cegas (o SysNF manda consultar antes); quem chama
 * decide. 202 e 504 voltam como sucesso/erro com o corpo do SysNF para o serviço tratar.
 */

const TEMPO_LIMITE_MS = Number(process.env.SYSNF_TEMPO_LIMITE_MS) || 60000;

class ErroSysnf extends Error {
	constructor(mensagem, extra = {}) { super(mensagem); Object.assign(this, extra); }
}

const enderecoLocal = (url) => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i.test(String(url || ''));
const chamadaPermitida = (url, env = process.env) => enderecoLocal(url) || env.SYSNF_LIBERADO === 'S';

/** Texto de erro do SysNF: erro + a primeira correção sugerida; nunca devolve cabeçalho nem token. */
function mensagemDoErro(json, status) {
	if (json && typeof json === 'object') {
		const base = json.erro || json.mensagem || json.message;
		const primeiro = Array.isArray(json.erros) && json.erros[0];
		const detalhe = primeiro && (primeiro.descricao || primeiro.correcao) ? ` ${[primeiro.descricao, primeiro.correcao].filter(Boolean).join(' - ')}` : '';
		if (base) return `${base}${detalhe}`.trim();
	}
	if (status === 401) return 'O SysNF recusou o token informado.';
	return `O SysNF respondeu com erro ${status}.`;
}

/**
 * config: { url, token, tokenEmitente } (parametros.ler). Opções: metodo, caminho (com a query), corpo (objeto),
 * comEmitente (padrão true: envia X-Emitente-Token), idempotencia (Idempotency-Key), binario (PDF/XML), tempoLimiteMs.
 * Devolve { status, dados } (JSON) ou { status, arquivo: { buffer, tipo, origem } }; lança ErroSysnf nos demais casos.
 */
async function requisitar(config, { metodo = 'GET', caminho, corpo, comEmitente = true, idempotencia, binario = false, tempoLimiteMs = TEMPO_LIMITE_MS, env = process.env, http = fetch } = {}) {
	if (!config || !config.url) throw new ErroSysnf('O SysNF não está configurado para esta empresa.', { status: 409, codigo: 'sysnf_nao_configurado' });
	if (!chamadaPermitida(config.url, env)) {
		throw new ErroSysnf('As chamadas ao SysNF real não estão liberadas neste servidor (SYSNF_LIBERADO).', { status: 503, codigo: 'sysnf_nao_liberado' });
	}
	if (!config.token) throw new ErroSysnf('O token da aplicação do SysNF (SYSNF_TOKEN) não está configurado no servidor.', { status: 409, codigo: 'sysnf_sem_token' });
	if (comEmitente && !config.tokenEmitente) throw new ErroSysnf('O token do emitente do SysNF não está cadastrado para esta empresa.', { status: 409, codigo: 'sysnf_sem_token_emitente' });

	const headers = { 'X-API-Key': config.token, Accept: binario ? '*/*' : 'application/json' };
	if (comEmitente) headers['X-Emitente-Token'] = config.tokenEmitente;
	if (idempotencia) headers['Idempotency-Key'] = String(idempotencia);
	let body;
	if (corpo !== undefined && corpo !== null) {
		headers['Content-Type'] = 'application/json';
		body = JSON.stringify(corpo);
	}

	let resposta;
	try {
		resposta = await http(`${config.url}${caminho}`, { method: metodo, headers, body, timeout: tempoLimiteMs });
	} catch (e) {
		const motivo = /timeout|timed out|TEMPO/i.test(`${e.type} ${e.code} ${e.message}`) ? 'tempo esgotado' : (e.code || 'erro de rede');
		throw new ErroSysnf(`Sem resposta do SysNF (${motivo}).`, { rede: true, codigo: 'sysnf_sem_resposta', status: 504 });
	}

	const tipo = String((resposta.headers && resposta.headers.get && resposta.headers.get('content-type')) || '');
	if (binario && resposta.ok && !/json/i.test(tipo)) {
		const origem = resposta.headers.get('x-danfse-origem') || null;
		return { status: resposta.status, arquivo: { buffer: await resposta.buffer(), tipo, origem } };
	}

	const texto = await resposta.text();
	let json = null;
	try { json = texto ? JSON.parse(texto) : null; } catch (e) { json = null; }
	if (!resposta.ok || (json && json.sucesso === false)) {
		throw new ErroSysnf(mensagemDoErro(json, resposta.status), {
			status: resposta.status, codigo: (json && json.codigo) || null, erros: (json && json.erros) || [], campos: (json && json.campos) || [], corpo: json,
		});
	}
	return { status: resposta.status, dados: json || {} };
}

module.exports = { ErroSysnf, requisitar, chamadaPermitida, enderecoLocal, mensagemDoErro };
