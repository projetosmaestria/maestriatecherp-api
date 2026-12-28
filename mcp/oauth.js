const express = require('express');
const acesso = require('./acesso');
const clientes = require('./clientes');
const conexoes = require('./conexoes');
const { api, saxweb, recurso, ligado } = require('./enderecos');
const limiteTaxa = require('../utils/limite_taxa');
// Na hora de usar: central.js também usa este arquivo
const central = () => require('./central');

/*
 * Conexão do assistente de IA por OAuth 2.1 (código de autorização com PKCE S256):
 *
 *   1. o /mcp responde 401 apontando /.well-known/oauth-protected-resource/mcp;
 *   2. o assistente lê /.well-known/oauth-authorization-server e, se precisar, se registra;
 *   3. abre a tela de autorização do SAX Web (MCP_URL_SAXWEB/assistente/autorizar), que usa o login de sempre e grava a
 *      autorização por POST /assistentes/autorizacao (controllers/parametro/assistentes.js);
 *   4. troca o código em POST /mcp/oauth/token e depois renova a cada hora.
 *
 * Endereços (MCP_URL_PUBLICA e MCP_URL_SAXWEB, no .env): enderecos.js.
 */
const ESCOPO = 'consultar';

/** `resource` do pedido: o deste servidor, ou nenhum. */
const recursoValido = (valor) => !valor || String(valor).replace(/\/+$/, '') === recurso();

const metadadosRecurso = () => ({ resource: recurso(), resource_name: 'MaestriaTech', authorization_servers: [api()], scopes_supported: [ESCOPO], bearer_methods_supported: ['header'] });

const metadadosServidor = () => ({
	issuer: api(),
	authorization_endpoint: `${saxweb()}/assistente/autorizar`,
	token_endpoint: `${api()}/mcp/oauth/token`,
	registration_endpoint: `${api()}/mcp/oauth/registrar`,
	revocation_endpoint: `${api()}/mcp/oauth/cancelar`,
	response_types_supported: ['code'],
	response_modes_supported: ['query'],
	grant_types_supported: ['authorization_code', 'refresh_token'],
	code_challenge_methods_supported: ['S256'],
	token_endpoint_auth_methods_supported: ['none'],
	revocation_endpoint_auth_methods_supported: ['none'],
	scopes_supported: [ESCOPO],
	client_id_metadata_document_supported: true,
	authorization_response_iss_parameter_supported: true,
});

/** Endereço de retorno com a resposta da autorização. */
function retornar(retorno, dados) {
	const u = new URL(retorno);
	Object.entries({ ...dados, iss: api() }).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, v); });
	return u.toString();
}

/**
 * Pedido de autorização que chegou à tela: { assistente, retorno, ... } ou { erro } (nada volta ao endereço informado,
 * que pode não ser do assistente) ou { recusa: endereço } quando o assistente é conhecido e o pedido está errado.
 *
 * doCliente = esta é a API de um cliente com servidor próprio: o pedido já foi conferido pela central (mcp/central.js), que
 * também monta a volta. Aqui se confere só o que é gravado; o endereço de retorno continua sendo só o do Claude e o do ChatGPT.
 */
function lerPedido(q, { doCliente = false } = {}) {
	const p = Object.fromEntries(['client_id', 'redirect_uri', 'response_type', 'code_challenge', 'code_challenge_method', 'state', 'resource'].map((k) => [k, typeof q[k] === 'string' ? q[k] : '']));
	const assistente = doCliente ? p.client_id && p.client_id.length <= 2000 && clientes.doRetorno(p.redirect_uri) : clientes.identificar(p.client_id, p.redirect_uri);
	if (!assistente) return { erro: 'Este programa não pode se conectar ao MaestriaTech. Só o Claude e o ChatGPT são aceitos.' };
	if (p.state.length > 4000) return { erro: 'Pedido de conexão inválido. Volte ao assistente e tente de novo.' };
	const recusa = (codigo) => (doCliente ? { erro: 'Pedido de conexão inválido. Volte ao assistente e tente de novo.' } : { assistente, recusa: retornar(p.redirect_uri, { error: codigo, state: p.state }) });
	if (p.response_type !== 'code') return recusa('unsupported_response_type');
	if (p.code_challenge_method !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(p.code_challenge)) return recusa('invalid_request');
	if (!doCliente && !recursoValido(p.resource)) return recusa('invalid_target');
	return { assistente, clienteId: p.client_id, retorno: p.redirect_uri, desafio: p.code_challenge, estado: p.state };
}

/* ---------- rotas ---------- */

const porIp = limiteTaxa.criar({ limite: 300, janelaMs: 60000 });
/**
 * Resposta do protocolo. O res.json da API retira das respostas os campos com nome de credencial (utils/credenciais.js), e
 * aqui eles são o que o assistente precisa receber (access_token, refresh_token, token_endpoint). Só para corpos montados
 * campo a campo neste arquivo, nunca com registros do banco.
 */
const responder = (res, status, corpo) => res.status(status).type('application/json').send(JSON.stringify(corpo));
const erroOAuth = (res, status, error, descricao) => res.status(status).json({ error, error_description: descricao });

const rota = (executar) => async (req, res) => {
	res.set('Cache-Control', 'no-store');
	if (!porIp.consumir(req.ip)) {
		res.set('Retry-After', String(porIp.segundosRestantes(req.ip)));
		return erroOAuth(res, 429, 'temporarily_unavailable', 'Muitas tentativas. Aguarde um minuto.');
	}
	try {
		await executar(req, res);
	} catch (e) {
		if (e instanceof acesso.ErroConexao) return erroOAuth(res, 400, 'invalid_grant', e.message);
		console.error('[MCP] Erro na conexão do assistente:', e && e.message ? e.message : e);
		erroOAuth(res, e && e.status === 503 ? 503 : 500, 'server_error', 'Não foi possível concluir agora. Tente de novo.');
	}
};

/** Troca o código ou renova: { conexao, renovacao } ou ErroConexao. remoto = na API do cliente, chamada pela central. */
async function trocar(b, { remoto = false } = {}) {
	const t = (campo) => (typeof b[campo] === 'string' ? b[campo] : '');
	const clienteId = t('client_id');
	let c;
	let n;
	if (t('grant_type') === 'authorization_code') {
		c = acesso.lerCodigo(t('code'));
		n = await conexoes.naEmpresa(c.cnpj, () => conexoes.trocarCodigo({ id: c.id, clienteId, retorno: t('redirect_uri'), verificador: t('code_verifier') }), { remoto });
	} else {
		c = acesso.lerRenovacao(t('refresh_token'));
		n = await conexoes.naEmpresa(c.cnpj, () => conexoes.renovar({ id: c.id, n: c.n, clienteId }), { remoto });
	}
	return { validade: acesso.VALIDADE_CONEXAO, conexao: acesso.emitirConexao(c), renovacao: acesso.emitirRenovacao(c, n) };
}

/** Empresa com servidor próprio: { destino, corpo } para a API do cliente fazer a troca; null quando é daqui. */
async function trocaNoCliente(b) {
	const { grant_type: tipo, code, redirect_uri, client_id, code_verifier } = b;
	const campos = { grant_type: tipo, client_id };
	if (tipo === 'authorization_code') {
		const destino = await central().destino(acesso.cnpjDoCodigo(code));
		return destino && { destino, corpo: { ...campos, code, redirect_uri, code_verifier } };
	}
	const remota = acesso.lerRemota('renovacao', b.refresh_token);
	if (!remota) return null;
	const destino = await central().destino(remota.cnpj);
	if (!destino) throw new acesso.ErroConexao(conexoes.MSG.SERVIDOR_PROPRIO);
	return { destino, corpo: { ...campos, refresh_token: remota.token } };
}

const responderTroca = (res, t) => responder(res, 200, { access_token: t.conexao, token_type: 'Bearer', expires_in: t.validade, refresh_token: t.renovacao, scope: ESCOPO });
const TROCAS = ['authorization_code', 'refresh_token'];

const token = rota(async (req, res) => {
	const b = req.body || {};
	if (!recursoValido(typeof b.resource === 'string' ? b.resource : '')) return erroOAuth(res, 400, 'invalid_target', 'Recurso desconhecido.');
	if (!TROCAS.includes(b.grant_type)) return erroOAuth(res, 400, 'unsupported_grant_type', 'Tipo de troca não aceito.');
	const noCliente = await trocaNoCliente(b);
	responderTroca(res, noCliente ? await central().trocar(noCliente.destino, noCliente.corpo) : await trocar(b));
});

const registrar = rota(async (req, res) => {
	const retornos = req.body && req.body.redirect_uris;
	if (!Array.isArray(retornos) || !retornos.length || retornos.length > 5 || !retornos.every((r) => typeof r === 'string' && clientes.doRetorno(r))) {
		return erroOAuth(res, 400, 'invalid_redirect_uri', 'Só o Claude e o ChatGPT podem se conectar ao MaestriaTech.');
	}
	responder(res, 201, {
		client_id: acesso.emitirCliente(retornos), client_id_issued_at: Math.floor(Date.now() / 1000), client_name: clientes.doRetorno(retornos[0]).nome, redirect_uris: retornos,
		grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none',
	});
});

async function desconectar(valor, { remoto = false } = {}) {
	let c = null;
	for (const ler of [acesso.lerRenovacao, acesso.lerConexao]) if (!c) try { c = ler(valor); } catch (e) { /* de outro tipo, vencido ou inválido */ }
	if (c) await conexoes.naEmpresa(c.cnpj, () => conexoes.cancelar(c.id, { motivo: 'PELO_ASSISTENTE' }), { remoto });
}

/** O assistente foi desconectado do lado dele. Token desconhecido também responde 200 (RFC 7009). */
const cancelar = rota(async (req, res) => {
	const valor = String((req.body && req.body.token) || '');
	let remota = null;
	for (const qual of ['renovacao', 'conexao']) if (!remota) try { remota = acesso.lerRemota(qual, valor); } catch (e) { /* vencido ou inválido */ }
	if (remota) {
		const destino = await central().destino(remota.cnpj);
		if (destino) await central().cancelar(destino, remota.token);
	} else await desconectar(valor);
	res.status(200).json({});
});

function montar(app) {
	const r = express.Router();
	const publicar = (dados) => (req, res) => responder(res.set('Cache-Control', 'public, max-age=300'), 200, dados());
	r.get(['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp'], publicar(metadadosRecurso));
	r.get('/.well-known/oauth-authorization-server', publicar(metadadosServidor));
	r.post('/mcp/oauth/token', token);
	r.post('/mcp/oauth/registrar', registrar);
	r.post('/mcp/oauth/cancelar', cancelar);
	central().montar(r, rota);
	app.use(r);
}

module.exports = { ligado, api, saxweb, recurso, lerPedido, retornar, montar, rota, trocar, TROCAS, responderTroca, erroOAuth, desconectar, metadadosRecurso, metadadosServidor };
