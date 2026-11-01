const { QueryTypes } = require('sequelize');
const fetch = require('node-fetch');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * XKEYchat (WhatsApp oficial da Xkey; plataforma FlwChat, https://flwchat.readme.io/) — envio de texto e consulta de mensagens.
 * Para o usuário o nome é sempre "XKEYchat" (mensagens, telas e logs); o nome técnico interno continua "helena".
 *
 * Configuração por empresa na tabela do SAX desktop ${DB_PREFIX}_principal.integracao_helena (EMPRESA_ID, ATIVO, URL,
 * TOKEN, CANAL, NOME_CONTATO), a do menu Integrações > XKEY Chat > Xkey Chat Oficial do desktop
 * (newsax .../helena/uParametroHelena.pas). Até 01/11/2026 a API lia por engano integracao_xkeychat_v2 (o XKEYchat V2).
 * URL padrão https://api.wts.chat.
 *
 *   await helena.enviarTexto({ empresaId, telefone: '5543999990000', texto, senderId })  // { id, sessionId, status }
 *   await helena.obterMensagem(empresaId, id)                                            // PublicMessageDTO
 */

const URL_PADRAO = 'https://api.wts.chat';
const TEMPO_LIMITE_MS = 15000;

class ErroHelena extends Error {
    constructor(mensagem, status) {
        super(mensagem);
        this.status = status || 0;
    }
}

/** Configuração da empresa (ou null). O token nunca sai desta camada para as telas. */
async function configuracao(empresaId) {
    const [linha] = await db_principal.query(`
        SELECT ID, EMPRESA_ID, ATIVO, CONVERT(URL USING utf8) AS URL, CONVERT(TOKEN USING utf8) AS TOKEN, CONVERT(CANAL USING utf8) AS CANAL
          FROM ${bancoEmpresa.prefixo()}_principal.integracao_helena
         WHERE EMPRESA_ID = :empresaId
         ORDER BY (ATIVO = 'S') DESC, ID DESC
         LIMIT 1
    `, { type: QueryTypes.SELECT, replacements: { empresaId: Number(empresaId) || 0 } });
    if (!linha) return null;
    const url = String(linha.URL || '').trim().replace(/\/+$/, '') || URL_PADRAO;
    const token = String(linha.TOKEN || '').trim();
    // Canal (telefone remetente) escolhido no desktop; '<NENHUM>' = canal padrão da conta
    const canal = String(linha.CANAL || '').trim();
    return { ativo: linha.ATIVO === 'S', url, token, tokenConfigurado: token !== '', canal: canal === '<NENHUM>' ? '' : canal };
}

/** Situação da integração para a tela de parâmetros (sem o token). */
async function situacao(empresaId) {
    const conf = await configuracao(empresaId);
    if (!conf) return { configurado: false, ativo: 'N', url: URL_PADRAO, acesso_configurado: false };
    return { configurado: true, ativo: conf.ativo ? 'S' : 'N', url: conf.url, acesso_configurado: conf.tokenConfigurado };
}

async function confAtiva(empresaId) {
    const conf = await configuracao(empresaId);
    if (!conf) throw new ErroHelena('Integração XKEYchat não cadastrada para a empresa.');
    if (!conf.ativo) throw new ErroHelena('Integração XKEYchat inativa para a empresa.');
    if (!conf.tokenConfigurado) throw new ErroHelena('Integração XKEYchat sem token.');
    return conf;
}

async function chamar(conf, metodo, caminho, corpo) {
    const controle = new AbortController();
    const tempo = setTimeout(() => controle.abort(), TEMPO_LIMITE_MS);
    let resposta;
    try {
        resposta = await fetch(`${conf.url}${caminho}`, {
            method: metodo,
            headers: { Authorization: `Bearer ${conf.token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
            body: corpo ? JSON.stringify(corpo) : undefined,
            signal: controle.signal,
        });
    } catch (erro) {
        throw new ErroHelena(`XKEYchat indisponível: ${erro.name === 'AbortError' ? 'tempo esgotado' : (erro.code || erro.message)}`);
    } finally {
        clearTimeout(tempo);
    }
    const texto = await resposta.text();
    let dados = null;
    try { dados = texto ? JSON.parse(texto) : null; } catch (e) { dados = { texto }; }
    if (!resposta.ok) {
        const detalhe = (dados && (dados.text || dados.message || dados.title || dados.texto)) || '';
        throw new ErroHelena(`XKEYchat respondeu ${resposta.status}${detalhe ? `: ${String(detalhe).slice(0, 300)}` : ''}`, resposta.status);
    }
    return dados || {};
}

/** POST {URL}/chat/v1/send/text — devolve { id, sessionId, status }. */
async function enviarTexto({ empresaId, telefone, texto, senderId, sessionId }) {
    const conf = await confAtiva(empresaId);
    const corpo = { text: texto };
    if (sessionId) corpo.sessionId = sessionId;
    else corpo.to = telefone;
    if (senderId) corpo.senderId = senderId;
    const dados = await chamar(conf, 'POST', '/chat/v1/send/text', corpo);
    return { id: dados.id || null, sessionId: dados.sessionId || null, status: dados.status || null, failedReason: dados.failedReason || null };
}

/** GET {URL}/chat/v1/message/{id} — mensagem como está no XKEYchat (id, sessionId, direction, text...). */
async function obterMensagem(empresaId, id) {
    const conf = await confAtiva(empresaId);
    return chamar(conf, 'GET', `/chat/v1/message/${encodeURIComponent(id)}`);
}

module.exports = { configuracao, situacao, enviarTexto, obterMensagem, ErroHelena, URL_PADRAO };
