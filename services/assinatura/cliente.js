const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const { colunasExistentes } = require('../../utils/parametros_cliente');

/*
 * Assinatura eletrônica de contratos pelas plataformas configuradas no SAX desktop (Integrações > Assinatura Eletrônica):
 *
 *   XKEY Assinatura (PlugSign)  integracao_assinaturaeletronica (URL, TOKEN, IDENTIFICADOR, SALVA_CONTRATO)
 *                               _Shared/integracoes/XKEYassinaturaeletronica/uIntegracaoXKEYAssinaturaEletronica.pas:
 *                               POST /files/upload (multipart name, file) → data.document_key;
 *                               POST /requests/documents { document_key, email[], subject, message, due_months, chain }
 *                               → data.id, data.signing_key; POST /requests/cancelled { signing_key };
 *                               POST /reminders/email { signing_key, message }. Authorization: Bearer <TOKEN>.
 *
 *   D4Sign                      integracao_assinaturaeletronicad4sign (URL, TOKEN, CHAVE, SALVA_CONTRATO, ALTERA_STATUS,
 *                               STATUS_SOLICITACAO_ASSINATURA e, do SAX Web, STATUS_ASSINATURA_CONCLUIDA).
 *                               Documentação: https://docapi.d4sign.com.br (URL = https://secure.d4sign.com.br ou
 *                               https://sandbox.d4sign.com.br; os caminhos abaixo já levam /api/v1, como no desktop).
 *                               Autenticação: tokenAPI e cryptKey na query string (documentação); vão também nos headers
 *                               de mesmo nome, como o desktop (uIntegracaoD4Sign.pas) sempre mandou.
 *       GET  /api/v1/safes                                → [{ uuid_safe, name-safe }] (cofres; sem escolha nem padrão, o primeiro)
 *       GET  /api/v1/folders/{uuid-safe}/find             → [{ uuid_safe, uuid_folder, name, dt_cadastro }] (pastas)
 *       POST /api/v1/documents/{uuid-safe}/upload         multipart file (+ uuid_folder) → { uuid }
 *       POST /api/v1/documents/{uuid}/webhooks            { url } → retorno (webhook 1.0) deste documento
 *       POST /api/v1/documents/{uuid}/createlist          { signers: [{ email, act: 1, foreign: 0, certificadoicpbr: 0,
 *                                                         assinatura_presencial: 0, embed_methodauth: email }] }
 *                                                         → { message: [{ key_signer, email, status: created }] }
 *       POST /api/v1/documents/{uuid}/sendtosigner        { skip_email: 0, workflow: 0, message }
 *       GET  /api/v1/documents/{uuid}                     → [{ uuidDoc, statusId, statusName }] (fase)
 *       GET  /api/v1/documents/{uuid}/list                → signatários com key_signer, email e signed (para o reenvio)
 *       POST /api/v1/documents/{uuid}/resend              { email, key_signer } (um por signatário que falta assinar)
 *       POST /api/v1/documents/{uuid}/cancel              { comment }
 *       POST /api/v1/documents/{uuid}/download            { type: pdf, language: pt } → { url, name } (link temporário)
 *     Fases (statusId): 1 Processando, 2 Aguardando signatários, 3 Aguardando assinaturas, 4 Finalizado, 5 Arquivado,
 *     6 Cancelado, 7 Editando.
 *     Webhook (POSTBack, form-data/urlencoded ou JSON): uuid, type_post, message [, email]; type_post 1 documento
 *     finalizado, 2 e-mail não entregue ao signatário, 3 documento cancelado, 4 um signatário assinou.
 *
 * SEGURANÇA: as chamadas só saem para endereço local (127.0.0.1/localhost: o simulador do demo,
 * demo/assinatura_simulado.js) — endereço externo só com ASSINATURA_LIBERADA=S no servidor da API (vale também para o
 * link de download devolvido pela plataforma). Os segredos (token, chave) ficam aqui: nunca voltam para a tela nem
 * aparecem nas mensagens de erro (a URL, que leva o token na query, não é repetida).
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });

class ErroAssinatura extends Error {
	constructor(mensagem, status = 502) { super(mensagem); this.status = status; }
}

const enderecoLocal = (url) => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i.test(String(url || ''));
const chamadaPermitida = (url) => enderecoLocal(url) || process.env.ASSINATURA_LIBERADA === 'S';
const semBarra = (u) => String(u || '').trim().replace(/\/+$/, '');
const LIMITE_PDF = 20 * 1024 * 1024;

/** Configuração ativa da empresa (XKEY primeiro, como o botão do desktop; senão D4Sign) ou null. */
async function configuracao(filial) {
	const xkey = await consultar(`SELECT URL url, TOKEN token, IDENTIFICADOR identificador, SALVA_CONTRATO salva FROM ${PRI()}.integracao_assinaturaeletronica
		WHERE ATIVO = 'S' AND EMPRESA_ID IN (:filial, 0) ORDER BY EMPRESA_ID = :filial DESC LIMIT 1`, { filial: Number(filial) || 0 }).catch(() => []);
	if (xkey[0] && semBarra(xkey[0].url)) return { plataforma: 'XKEY', ...xkey[0], url: semBarra(xkey[0].url) };
	const d4 = await consultar(`SELECT URL url, TOKEN token, CHAVE chave, SALVA_CONTRATO salva, ALTERA_STATUS altera_status,
			STATUS_SOLICITACAO_ASSINATURA status, ${await colunasD4Sign()}
		FROM ${PRI()}.integracao_assinaturaeletronicad4sign WHERE ATIVO = 'S' AND EMPRESA_ID IN (:filial, 0) ORDER BY EMPRESA_ID = :filial DESC, ID LIMIT 1`, { filial: Number(filial) || 0 }).catch(() => []);
	if (d4[0] && semBarra(d4[0].url)) return { plataforma: 'D4SIGN', ...d4[0], url: semBarra(d4[0].url) };
	return null;
}

/**
 * Colunas do SAX Web na integração D4Sign (sem elas, valem 0/nulo): STATUS_ASSINATURA_CONCLUIDA
 * (scripts_banco/script_contratos.sql) e COFRE_PADRAO/PASTA_PADRAO (scripts_banco/script_d4sign_cofre_pasta.sql).
 */
async function colunasD4Sign() {
	const existe = new Set((await colunasExistentes('integracao_assinaturaeletronicad4sign', ['STATUS_ASSINATURA_CONCLUIDA', 'COFRE_PADRAO', 'PASTA_PADRAO']).catch(() => []))
		.map((c) => String(c).toUpperCase()));
	return [
		existe.has('STATUS_ASSINATURA_CONCLUIDA') ? 'STATUS_ASSINATURA_CONCLUIDA status_concluida' : '0 status_concluida',
		existe.has('COFRE_PADRAO') ? 'COFRE_PADRAO cofre_padrao' : 'NULL cofre_padrao',
		existe.has('PASTA_PADRAO') ? 'PASTA_PADRAO pasta_padrao' : 'NULL pasta_padrao',
	].join(', ');
}

/** Configuração da D4Sign montada com os valores da tela (teste antes de gravar), sem ler o banco. */
function configuracaoD4Sign({ url, token, chave }) {
	return { plataforma: 'D4SIGN', url: semBarra(url), token: String(token || '').trim(), chave: String(chave || '').trim() };
}

/** Cofres da conta D4Sign (GET /api/v1/safes): [{ uuid, nome }], em ordem alfabética. */
async function listarCofres(conf) {
	const lista = await chamar(conf, '/api/v1/safes');
	return (Array.isArray(lista) ? lista : [])
		.map((c) => ({ uuid: String(c.uuid_safe || c.uuid || ''), nome: String(c['name-safe'] || c.name_safe || c.name || '').trim() }))
		.filter((c) => c.uuid)
		.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}

/** Pastas de um cofre (GET /api/v1/folders/{uuid-safe}/find): [{ uuid, nome }], em ordem alfabética. */
async function listarPastas(conf, cofre) {
	if (!UUID.test(String(cofre || ''))) throw new ErroAssinatura('Cofre inválido.', 422);
	const lista = await chamar(conf, `/api/v1/folders/${encodeURIComponent(cofre)}/find`);
	return (Array.isArray(lista) ? lista : [])
		.map((p) => ({ uuid: String(p.uuid_folder || p.uuid || ''), nome: String(p.name || p.nome || '').trim() }))
		.filter((p) => p.uuid)
		.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}

// Identificadores da D4Sign (uuid) e o que o desktop grava: só letras, números e hífen
const UUID = /^[A-Za-z0-9-]{8,50}$/;

/** O que a tela pode saber da configuração (sem segredos). */
function publica(conf) {
	if (!conf) return { ativa: false, plataforma: null };
	return {
		ativa: true, plataforma: conf.plataforma, nome: conf.plataforma === 'XKEY' ? 'MaestriaTech Assinatura' : 'D4Sign',
		liberada: chamadaPermitida(conf.url), simulador: enderecoLocal(conf.url), baixa_assinado: conf.plataforma === 'D4SIGN',
		// D4Sign: cofre e pasta escolhidos no envio (lista em GET /pedidos_venda/:id/assinatura/cofres), começando pelos padrões
		escolhe_cofre: conf.plataforma === 'D4SIGN', cofre_padrao: conf.cofre_padrao || null, pasta_padrao: conf.pasta_padrao || null,
	};
}

/**
 * Status do contrato que a integração D4Sign troca (ALTERA_STATUS = S), como o desktop (uRequestD4Sign.pas GravaLogStatus):
 * momento SOLICITACAO → STATUS_SOLICITACAO_ASSINATURA (o desktop troca ao enviar); ASSINADO → STATUS_ASSINATURA_CONCLUIDA
 * (só SAX Web). 0 = não troca.
 */
function statusAutomatico(conf, momento) {
	if (!conf || conf.plataforma !== 'D4SIGN' || conf.altera_status !== 'S') return 0;
	return Number(momento === 'ASSINADO' ? conf.status_concluida : conf.status) || 0;
}

async function chamar(conf, caminho, { metodo = 'GET', json, form, extras = {} } = {}) {
	let url = `${conf.url}${caminho}`;
	if (!chamadaPermitida(url)) {
		throw new ErroAssinatura('As chamadas à assinatura eletrônica estão desligadas neste servidor (falta liberar no servidor da API: ASSINATURA_LIBERADA=S).', 409);
	}
	const headers = { Accept: 'application/json', ...extras };
	if (conf.plataforma === 'XKEY') headers.Authorization = `Bearer ${conf.token}`;
	else {
		const q = new URLSearchParams({ tokenAPI: conf.token || '' });
		if (conf.chave) q.set('cryptKey', conf.chave);
		url += `${url.includes('?') ? '&' : '?'}${q}`;
		headers.tokenAPI = conf.token || '';
		if (conf.chave) headers.cryptKey = conf.chave;
	}
	let body;
	if (json) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
	if (form) body = form;
	let resposta;
	try {
		resposta = await fetch(url, { method: metodo, headers, body, signal: AbortSignal.timeout(30000) });
	} catch (e) {
		throw new ErroAssinatura(`Não foi possível falar com a plataforma de assinatura (${e.name === 'TimeoutError' ? 'tempo esgotado' : 'sem conexão'}).`);
	}
	const texto = await resposta.text();
	let dados = null;
	try { dados = texto ? JSON.parse(texto) : null; } catch (e) { dados = { mensagem: texto.slice(0, 300) }; }
	if (!resposta.ok) {
		const msg = (dados && (dados.message || dados.mensagem || dados.error)) || `erro ${resposta.status}`;
		throw new ErroAssinatura(`A plataforma de assinatura recusou: ${String(typeof msg === 'string' ? msg : JSON.stringify(msg)).slice(0, 300)}`);
	}
	return dados || {};
}

function arquivo(pdfBase64, nome) {
	const form = new FormData();
	form.append('file', new Blob([Buffer.from(pdfBase64, 'base64')], { type: 'application/pdf' }), nome);
	return form;
}

const doc = (caminho, uuid) => `/api/v1/documents/${encodeURIComponent(uuid)}${caminho}`;
const primeiro = (d) => (Array.isArray(d) ? d[0] : d) || {};

/** Signatários devolvidos pela D4Sign (createlist ou list): a lista pode vir em message, list ou na raiz. */
function signatariosD4(d) {
	const base = primeiro(d);
	const lista = [d && d.message, base.message, base.list, d && d.list, d].find((x) => Array.isArray(x) || (x && typeof x === 'object' && x.key_signer));
	return (Array.isArray(lista) ? lista : lista ? [lista] : []).filter((s) => s && s.key_signer)
		.map((s) => ({ chave: String(s.key_signer), email: String(s.email || ''), assinado: String(s.signed || '0') === '1' }));
}

/**
 * Envia o PDF para assinatura. signatarios: [{ nome, email, celular }]. retorno: URL do retorno (webhook) deste envio
 * ou null (sem endereço público para a plataforma chamar). D4Sign: cofre e pasta (uuid) escolhidos no envio; sem eles,
 * os padrões da empresa e, sem padrão, o primeiro cofre da conta. Devolve { documento, chave, url, cofre, pasta, webhook }.
 */
async function enviar(conf, { pdfBase64, nome, signatarios, assunto, mensagem, retorno, cofre: cofreEscolhido, pasta: pastaEscolhida }) {
	const escolha = { cofre: cofreEscolhido, pasta: pastaEscolhida };
	if (conf.plataforma === 'XKEY') {
		// A XKEY Assinatura não tem cadastro de retorno pela API: só o simulador recebe o endereço (header x-retorno)
		const extras = retorno && enderecoLocal(conf.url) ? { 'x-retorno': retorno } : {};
		const form = arquivo(pdfBase64, nome);
		form.append('name', nome);
		const up = await chamar(conf, '/files/upload', { metodo: 'POST', form, extras });
		const documento = up && up.data && up.data.document_key;
		if (!documento) throw new ErroAssinatura('A plataforma não devolveu o documento enviado.');
		const req = await chamar(conf, '/requests/documents', {
			metodo: 'POST', extras,
			json: { document_key: documento, email: signatarios.map((s) => s.email || s.celular).filter(Boolean), subject: assunto, message: mensagem, due_months: 12, chain: 1, width_page: 1000 },
		});
		const d = (req && req.data) || {};
		return { documento, chave: d.signing_key || '', url: `https://app.plugsign.com.br/view/${documento}`, pedido: d.id || null, webhook: !!extras['x-retorno'] };
	}
	// Cofre e pasta: os escolhidos no envio, senão os padrões da empresa (Integrações > D4Sign), senão o primeiro cofre
	let cofre = UUID.test(String(escolha.cofre || '')) ? escolha.cofre : (UUID.test(String(conf.cofre_padrao || '')) ? conf.cofre_padrao : null);
	let pasta = UUID.test(String(escolha.pasta || '')) ? escolha.pasta : null;
	if (!pasta && cofre && cofre === conf.cofre_padrao && UUID.test(String(conf.pasta_padrao || ''))) pasta = conf.pasta_padrao;
	if (!cofre) {
		const cofres = await chamar(conf, '/api/v1/safes');
		cofre = primeiro(cofres).uuid_safe || primeiro(cofres).uuid || null;
	}
	if (!cofre) throw new ErroAssinatura('Nenhum cofre encontrado na conta D4Sign.');
	const form = arquivo(pdfBase64, nome);
	if (pasta) form.append('uuid_folder', pasta);
	const up = await chamar(conf, `/api/v1/documents/${encodeURIComponent(cofre)}/upload`, { metodo: 'POST', form });
	const documento = up && up.uuid;
	if (!documento) throw new ErroAssinatura('A D4Sign não devolveu o documento enviado.');
	// Webhook do documento antes de enviar aos signatários (não impede o envio: sem ele, vale "Atualizar situação")
	let webhook = false;
	if (retorno) webhook = await chamar(conf, doc('/webhooks', documento), { metodo: 'POST', json: { url: retorno } }).then(() => true).catch(() => false);
	const lista = await chamar(conf, doc('/createlist', documento), {
		metodo: 'POST',
		json: { signers: signatarios.map((s) => ({ email: s.email, act: '1', foreign: '0', certificadoicpbr: '0', assinatura_presencial: '0', embed_methodauth: 'email' })) },
	});
	const chaves = signatariosD4(lista);
	if (!chaves.length) throw new ErroAssinatura('A D4Sign não cadastrou os signatários do documento.');
	await chamar(conf, doc('/sendtosigner', documento), { metodo: 'POST', json: { skip_email: '0', workflow: '0', message: mensagem } });
	return { documento, chave: chaves[0].chave, chaves, url: null, cofre, pasta, webhook };
}

/**
 * Lembrete aos signatários. D4Sign: um /resend por signatário que ainda não assinou (key_signer e e-mail lidos em
 * /list; sem a lista, o primeiro guardado no envio). Devolve quantos lembretes saíram.
 */
async function reenviar(conf, { documento, chave, email, mensagem }) {
	if (conf.plataforma === 'XKEY') {
		await chamar(conf, '/reminders/email', { metodo: 'POST', json: { signing_key: chave, message: mensagem } });
		return { enviados: 1 };
	}
	let pendentes = [];
	try { pendentes = signatariosD4(await chamar(conf, doc('/list', documento))).filter((s) => !s.assinado && s.email); } catch (e) { pendentes = []; }
	if (!pendentes.length && chave && email) pendentes = [{ chave, email }];
	if (!pendentes.length) throw new ErroAssinatura('Nenhum signatário pendente para reenviar.', 409);
	for (const s of pendentes) await chamar(conf, doc('/resend', documento), { metodo: 'POST', json: { email: s.email, key_signer: s.chave } });
	return { enviados: pendentes.length };
}

async function cancelar(conf, { documento, chave }) {
	if (conf.plataforma === 'XKEY') return chamar(conf, '/requests/cancelled', { metodo: 'POST', json: { signing_key: chave } });
	return chamar(conf, doc('/cancel', documento), { metodo: 'POST', json: { comment: 'Cancelado pelo MaestriaTech' } });
}

/** Situação na plataforma (só D4Sign tem consulta; XKEY depende do retorno). Devolve ENVIADO|ASSINADO|CANCELADO ou null. */
async function consultarSituacao(conf, { documento }) {
	if (conf.plataforma !== 'D4SIGN') return null;
	const item = primeiro(await chamar(conf, doc('', documento)));
	return situacaoD4Sign(item.statusId || item.status_id);
}

// D4Sign: 1 processando, 2 aguardando signatários, 3 aguardando assinaturas, 4 finalizado, 5 arquivado, 6 cancelado, 7 editando
function situacaoD4Sign(id) {
	return { 4: 'ASSINADO', 5: 'ASSINADO', 6: 'CANCELADO' }[Number(id)] || (id ? 'ENVIADO' : null);
}

/** PDF assinado (D4Sign): pede o link temporário em /download e baixa o arquivo. Devolve { nome, pdf (Buffer) }. */
async function baixarAssinado(conf, { documento }) {
	if (conf.plataforma !== 'D4SIGN') throw new ErroAssinatura('O contrato assinado só pode ser baixado pela plataforma de assinatura.', 409);
	const d = primeiro(await chamar(conf, doc('/download', documento), { metodo: 'POST', json: { type: 'pdf', language: 'pt' } }));
	const link = String(d.url || '');
	if (!/^https?:\/\//i.test(link)) throw new ErroAssinatura('A D4Sign não devolveu o link do documento assinado.');
	if (!chamadaPermitida(link)) throw new ErroAssinatura('As chamadas à assinatura eletrônica estão desligadas neste servidor (falta liberar no servidor da API: ASSINATURA_LIBERADA=S).', 409);
	let resposta;
	try {
		resposta = await fetch(link, { signal: AbortSignal.timeout(60000) });
	} catch (e) {
		throw new ErroAssinatura('Não foi possível baixar o documento assinado.');
	}
	if (!resposta.ok) throw new ErroAssinatura(`A D4Sign recusou o download do documento assinado (erro ${resposta.status}).`);
	const pdf = Buffer.from(await resposta.arrayBuffer());
	if (pdf.length > LIMITE_PDF) throw new ErroAssinatura('O documento assinado passa de 20 MB.');
	if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-') throw new ErroAssinatura('A D4Sign não devolveu um PDF.');
	const nome = String(d.name || 'contrato-assinado').replace(/[^\w.\- ]+/g, '_').slice(0, 120);
	return { nome: /\.pdf$/i.test(nome) ? nome : `${nome}.pdf`, pdf };
}

// Webhook da D4Sign (type_post): 1 finalizado, 2 e-mail não entregue, 3 cancelado, 4 um signatário assinou
const EVENTOS_D4 = {
	1: { situacao: 'ASSINADO', evento: 'finalizado' },
	2: { situacao: null, evento: 'email_nao_entregue' },
	3: { situacao: 'CANCELADO', evento: 'cancelado' },
	4: { situacao: null, evento: 'signatario_assinou' },
};

/**
 * Retorno (webhook): normaliza o corpo das duas plataformas em { plataforma, documento, situacao, evento, email }.
 * situacao null = evento sem mudança de situação (D4Sign 2 e 4) ou desconhecido.
 */
function normalizarRetorno(corpo = {}) {
	const c = corpo && typeof corpo === 'object' ? corpo : {};
	const texto = (v) => (v === undefined || v === null ? '' : String(Array.isArray(v) ? v[0] : v).trim());
	if (texto(c.type_post)) {
		const e = EVENTOS_D4[Number(texto(c.type_post))] || { situacao: null, evento: 'desconhecido' };
		const signer = c.signer && typeof c.signer === 'object' ? c.signer : {};
		return { plataforma: 'D4SIGN', documento: texto(c.uuid) || null, ...e, email: texto(c.email || signer.email).slice(0, 200) };
	}
	const documento = texto(c.document_key || c.documento || (c.data && c.data.document_key)) || null;
	const bruto = texto(c.status || c.situacao || (c.data && c.data.status)).toLowerCase();
	const mapa = { signed: 'ASSINADO', assinado: 'ASSINADO', finished: 'ASSINADO', refused: 'RECUSADO', rejected: 'RECUSADO', recusado: 'RECUSADO',
		cancelled: 'CANCELADO', canceled: 'CANCELADO', cancelado: 'CANCELADO' };
	return { plataforma: 'XKEY', documento, situacao: mapa[bruto] || null, evento: bruto || 'desconhecido', email: '' };
}

module.exports = {
	configuracao, configuracaoD4Sign, listarCofres, listarPastas, publica, statusAutomatico, enviar, reenviar, cancelar, consultarSituacao, baixarAssinado, normalizarRetorno,
	situacaoD4Sign, chamadaPermitida, enderecoLocal, ErroAssinatura,
};
