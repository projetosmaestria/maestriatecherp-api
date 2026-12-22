/*
 * Recusa x instabilidade da chave de acesso (token) da Receita, num lugar só (decisão 6 da segunda entrega,
 * docs/fiscal/credencial_cbs.md). Função pura: recebe o que o /token respondeu e diz se a credencial foi aceita,
 * recusada de verdade ou se a Receita simplesmente não respondeu direito.
 *
 *   RECUSADA      só quando o status e o "error" do corpo JSON batem com RECUSAS_CONFIRMADAS;
 *   SEM_RESPOSTA  5xx, 429, tempo esgotado, rede, página HTML (gateway) e 4xx com corpo que o SAX não conhece (este
 *                 último com a mensagem da Receita e conhecido: false, para entrar em "formatos novos", API TOKEN);
 *   ACEITA        2xx com a chave de acesso.
 *
 * Vale para o Testar credencial, o teste ao gravar, as buscas (cliente.obterToken), o painel e o monitor da CBS: só a
 * RECUSADA marca a credencial como recusada (CREDENCIAL_RECUSADA_EM) e avisa quem configura.
 */

// PROVISÓRIO: códigos padrão do OAuth2 (RFC 6749, 5.2). Confirmar com o relatório real da produção restrita (parte B):
// ClientSecret errado, ClientId inexistente e credencial revogada no portal.
const RECUSAS_CONFIRMADAS = [
	{ status: 400, error: 'invalid_client', provisorio: true },
	{ status: 401, error: 'invalid_client', provisorio: true },
	{ status: 400, error: 'unauthorized_client', provisorio: true },
	{ status: 401, error: 'unauthorized_client', provisorio: true },
	{ status: 400, error: 'invalid_grant', provisorio: true },
	{ status: 401, error: 'invalid_grant', provisorio: true },
];

const MAX_MENSAGEM = 200;
const SEGREDOS = /("?(?:access_token|refresh_token|client_secret|client_id|clientsecret|clientid|senha|password)"?\s*[:=]\s*)"?[^",\s}&]+"?/gi;

/** Texto sem HTML, sem endereço e sem valor de campo secreto, cortado. */
function limpar(texto, n = MAX_MENSAGEM) {
	return String(texto || '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ')
		.replace(/https?:\/\/[^\s"'<>]+/gi, '[endereço omitido]').replace(SEGREDOS, '$1"[omitido]"').replace(/\s+/g, ' ').trim().slice(0, n);
}

const ehHtml = (corpo, tipoConteudo) => /text\/html/i.test(String(tipoConteudo || '')) || /^\s*(<!doctype html|<html|<head|<body)/i.test(String(corpo || ''));

function lerJson(corpo) {
	if (corpo && typeof corpo === 'object') return corpo;
	try { const j = JSON.parse(String(corpo || '').replace(/^\uFEFF/, '')); return j && typeof j === 'object' && !Array.isArray(j) ? j : null; } catch (e) { return null; }
}

/** O item de RECUSAS_CONFIRMADAS para o status e o código (ou null). */
const confirmada = (status, codigo) => RECUSAS_CONFIRMADAS.find((r) => r.status === Number(status) && r.error === codigo) || null;

/** Formato novo da recusa para registrar (sem segredo): { caminho, exemplo }. */
function formatoNovo(status, json, codigo) {
	const campos = json ? Object.keys(json).slice(0, 10) : [];
	const descricao = json ? limpar(json.error_description || json.mensagemErro || json.message || json.mensagem || json.detalhe || json.detail || '', 60) : '';
	const exemplo = json ? JSON.stringify({ campos, ...(codigo ? { error: codigo } : {}), ...(descricao ? { descricao } : {}) }) : 'corpo sem JSON';
	return { caminho: `recusa:${Number(status) || 0}:${codigo || 'sem_codigo'}`.slice(0, 255), exemplo: exemplo.slice(0, 100) };
}

/**
 * Classifica a resposta do /token. entrada: { status (número; 0/nulo = sem resposta), corpo (texto ou objeto), tipoConteudo,
 * rede (true = não conectou), tempo (true = tempo esgotado) }. Devolve { resultado: ACEITA|RECUSADA|SEM_RESPOSTA, mensagem,
 * conhecido (false = 4xx que o SAX não conhece), codigo (o "error" do corpo, se houver), provisorio, formato ({ caminho,
 * exemplo } quando conhecido é false) }.
 */
function classificar({ status, corpo = '', tipoConteudo = '', rede = false, tempo = false } = {}) {
	const s = Number(status) || 0;
	if (tempo) return { resultado: 'SEM_RESPOSTA', mensagem: 'A Receita demorou demais para responder. Tente de novo mais tarde.', conhecido: true, codigo: null };
	if (rede || !s) return { resultado: 'SEM_RESPOSTA', mensagem: 'Não foi possível conectar com a Receita. Tente de novo mais tarde.', conhecido: true, codigo: null };
	if (ehHtml(corpo, tipoConteudo)) {
		return { resultado: 'SEM_RESPOSTA', mensagem: `A Receita respondeu com uma página em vez dos dados (erro ${s}): o acesso está instável. Tente de novo mais tarde.`, conhecido: true, codigo: null };
	}
	const json = lerJson(corpo);
	const codigo = json && typeof json.error === 'string' ? json.error.trim().slice(0, 60) || null : null;
	if (s >= 200 && s < 300) {
		if (json && json.access_token) return { resultado: 'ACEITA', mensagem: 'A Receita aceitou o ClientId e o ClientSecret.', conhecido: true, codigo: null };
		return { resultado: 'SEM_RESPOSTA', mensagem: `A Receita não devolveu a chave de acesso (erro ${s}).`, conhecido: true, codigo: null };
	}
	if (s === 429) return { resultado: 'SEM_RESPOSTA', mensagem: 'A Receita limitou os pedidos da chave de acesso (erro 429). Tente de novo em alguns minutos.', conhecido: true, codigo };
	if (s >= 500) return { resultado: 'SEM_RESPOSTA', mensagem: `A Receita está fora do ar ou instável (erro ${s}). Tente de novo mais tarde.`, conhecido: true, codigo };
	const recusa = confirmada(s, codigo);
	if (recusa) {
		return {
			resultado: 'RECUSADA', mensagem: `A Receita não aceitou o ClientId e o ClientSecret (${codigo}). Gere uma nova credencial no portal e grave aqui.`,
			conhecido: true, codigo, provisorio: !!recusa.provisorio,
		};
	}
	if (s >= 400 && s < 500) {
		const texto = json ? limpar(json.error_description || json.mensagemErro || json.message || json.mensagem || json.detalhe || json.detail || codigo || '') : limpar(corpo);
		return {
			resultado: 'SEM_RESPOSTA', conhecido: false, codigo, formato: formatoNovo(s, json, codigo),
			mensagem: `A Receita respondeu com erro ${s} sem confirmar que a credencial é inválida${texto ? `: ${texto}` : ''}. Tente de novo; se continuar, confira a credencial no portal da Receita.`,
		};
	}
	return { resultado: 'SEM_RESPOSTA', mensagem: `A Receita respondeu de um jeito inesperado (erro ${s}). Tente de novo mais tarde.`, conhecido: true, codigo };
}

module.exports = { classificar, confirmada, limpar, RECUSAS_CONFIRMADAS };
