const crypto = require('crypto');
const { QueryTypes } = require('sequelize');
const fetch = require('node-fetch');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * XKEYchat (WhatsApp oficial da Xkey; plataforma FlwChat, https://flwchat.readme.io/) — cliente HTTP.
 * Para o usuário o nome é sempre "XKEYchat" (mensagens, telas, logs e erros).
 *
 * Configuração por empresa na tabela do SAX desktop ${DB_PREFIX}_principal.integracao_helena (o nome da tabela e das
 * colunas é do desktop e fica só nesta camada): EMPRESA_ID, ATIVO, URL, TOKEN, CANAL (telefone do canal; '<NENHUM>' =
 * canal padrão da conta), NOME_CONTATO (modelo do nome do contato com as variáveis do desktop) e INTEGRACAO_AUTOMATICA.
 * Desktop: newsax/Forms And Units/_Shared/integracoes/helena/uIntegracaoHelena.pas. URL padrão https://api.painel.xkeysti.com.br (a mesma das bases que usam o XKEYchat).
 *
 * Segurança (não há conta de teste do XKEYchat):
 *   XKEYCHAT_LIBERADO=S  libera chamadas a endereço que não seja local (127.0.0.1/localhost). Sem ela nenhuma chamada sai
 *                        da máquina — a API de desenvolvimento e o demo usam o simulador (demo/xkeychat_simulado.js).
 *
 * Regras de chamada:
 *   - Authorization: Bearer <token> (o desktop manda o token sem "Bearer"; a web manda com, e funciona — base tele);
 *   - limitador por conta (URL + token): 1.000 chamadas a cada 5 minutos e 200 a cada 5 segundos, como a documentação;
 *     se a vez demorar mais que ESPERA_MAXIMA_MS, devolve ErroXkeychat 429 (a fila reagenda sem contar tentativa);
 *   - 429 do XKEYchat: a conta fica parada até o Retry-After (segundos; sem cabeçalho, 60 s) e o erro sobe com
 *     status 429 e esperaSegundos;
 *   - nunca lança erro com o token na mensagem.
 */

const URL_PADRAO = 'https://api.painel.xkeysti.com.br';
const TEMPO_LIMITE_MS = 30000;
const ESPERA_MAXIMA_MS = Number(process.env.XKEYCHAT_ESPERA_MAXIMA_MS) || 8000;
const LIMITES = [
    { janela: 5 * 60 * 1000, maximo: Number(process.env.XKEYCHAT_LIMITE_5MIN) || 1000 },
    { janela: 5 * 1000, maximo: Number(process.env.XKEYCHAT_LIMITE_5S) || 200 },
];

class ErroXkeychat extends Error {
    constructor(mensagem, status = 0, extra = {}) {
        super(mensagem);
        this.status = status;
        Object.assign(this, extra);
    }
}

const P = () => bancoEmpresa.prefixo();
const texto = (v) => String(v ?? '').trim();
const enderecoLocal = (url) => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i.test(String(url || ''));
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

/** Chamada a este endereço é permitida neste servidor? (fora da máquina só com XKEYCHAT_LIBERADO=S) */
function chamadaPermitida(url) {
    return enderecoLocal(url) || process.env.XKEYCHAT_LIBERADO === 'S';
}

function conferirLiberacao(url) {
    if (!chamadaPermitida(url)) {
        throw new ErroXkeychat('As chamadas ao MaestriaTech Chat estão desligadas neste servidor (falta liberar no servidor da API: XKEYCHAT_LIBERADO=S).', 0, { desligado: true });
    }
}

// ------------------------------------------------------------------------------------------------ telefone

/**
 * Telefone no formato do XKEYchat: 55 + DDD + número, só dígitos. Como o desktop, tira o 0 logo depois do DDD.
 * Devolve '' quando não é um celular/telefone brasileiro válido (vazio, zeros, dígitos repetidos, DDD 00).
 */
function telefone(valor) {
    let d = String(valor || '').replace(/\D/g, '').replace(/^0+/, '');
    if (!d) return '';
    if (d.length === 12 || d.length === 13) {
        if (!d.startsWith('55')) return '';
        d = d.slice(2);
    }
    if (d.length === 11 && d[2] === '0') d = d.slice(0, 2) + d.slice(3);
    if (d.length !== 10 && d.length !== 11) return '';
    if (/^(\d)\1+$/.test(d) || /^00/.test(d) || /^\d\d0+$/.test(d)) return '';
    if (d.length === 11 && d[2] !== '9') return '';
    return `55${d}`;
}

// ------------------------------------------------------------------------------------------- configuração

async function linha(empresaId) {
    const [l] = await db_principal.query(`
        SELECT ID, EMPRESA_ID, ATIVO, CONVERT(URL USING utf8) AS URL, CONVERT(TOKEN USING utf8) AS TOKEN, CONVERT(CANAL USING utf8) AS CANAL,
               CONVERT(NOME_CONTATO USING utf8) AS NOME_CONTATO, INTEGRACAO_AUTOMATICA
          FROM ${P()}_principal.integracao_helena
         WHERE EMPRESA_ID = :empresaId
         ORDER BY (ATIVO = 'S') DESC, ID DESC
         LIMIT 1
    `, { type: QueryTypes.SELECT, replacements: { empresaId: Number(empresaId) || 0 } });
    return l || null;
}

/** Configuração da empresa (ou null). O token nunca sai desta camada para as telas. */
async function configuracao(empresaId) {
    const l = await linha(empresaId);
    if (!l) return null;
    const url = texto(l.URL).replace(/\/+$/, '') || URL_PADRAO;
    const token = texto(l.TOKEN).replace(/^Bearer\s+/i, '');
    const canal = texto(l.CANAL);
    return {
        id: l.ID, empresaId: Number(l.EMPRESA_ID), ativo: l.ATIVO === 'S', url, token, tokenConfigurado: token !== '',
        canal: canal === '<NENHUM>' ? '' : canal, nomeContato: texto(l.NOME_CONTATO), automatica: l.INTEGRACAO_AUTOMATICA === 'S',
    };
}

/** Situação da integração para as telas (sem o token). */
async function situacao(empresaId) {
    const conf = await configuracao(empresaId);
    if (!conf) return { configurado: false, ativo: 'N', url: URL_PADRAO, acesso_configurado: false, liberado: chamadaPermitida(URL_PADRAO) };
    return { configurado: true, ativo: conf.ativo ? 'S' : 'N', url: conf.url, acesso_configurado: conf.tokenConfigurado, canal: conf.canal, liberado: chamadaPermitida(conf.url) };
}

/** A empresa tem o XKEYchat ligado e com token? (é o que liga o envio por WhatsApp nas telas) */
async function ativo(empresaId) {
    const conf = await configuracao(empresaId);
    return !!(conf && conf.ativo && conf.tokenConfigurado);
}

async function confAtiva(empresaId) {
    const conf = await configuracao(empresaId);
    if (!conf) throw new ErroXkeychat('O MaestriaTech Chat não está configurado para a empresa.', 0, { configuracao: true });
    if (!conf.ativo) throw new ErroXkeychat('O MaestriaTech Chat está inativo para a empresa.', 0, { configuracao: true });
    if (!conf.tokenConfigurado) throw new ErroXkeychat('O MaestriaTech Chat da empresa está sem o token de acesso.', 0, { configuracao: true });
    return conf;
}

// --------------------------------------------------------------------------------------------- limitador

/** Conta do XKEYchat (sem segredo): empresas com a mesma URL e o mesmo token dividem o limite. */
const chaveConta = (conf) => crypto.createHash('sha1').update(`${conf.url}|${conf.token}`).digest('hex').slice(0, 16);
const contas = new Map(); // conta -> { chamadas: [ms], paradoAte: ms }

function estadoConta(conta) {
    if (!contas.has(conta)) contas.set(conta, { chamadas: [], paradoAte: 0 });
    return contas.get(conta);
}

/** Quanto falta (ms) para a conta poder chamar de novo; 0 = pode agora. */
function espera(conta, agora = Date.now()) {
    const e = estadoConta(conta);
    const maiorJanela = Math.max(...LIMITES.map((l) => l.janela));
    e.chamadas = e.chamadas.filter((t) => agora - t < maiorJanela);
    let ms = Math.max(0, e.paradoAte - agora);
    for (const l of LIMITES) {
        const dentro = e.chamadas.filter((t) => agora - t < l.janela);
        if (dentro.length >= l.maximo) ms = Math.max(ms, dentro[dentro.length - l.maximo] + l.janela - agora);
    }
    return ms;
}

/** Espera a vez da conta (até ESPERA_MAXIMA_MS) e registra a chamada; senão ErroXkeychat 429. */
async function aguardarVez(conta) {
    let ms = espera(conta);
    if (ms > ESPERA_MAXIMA_MS) {
        throw new ErroXkeychat('Limite de envios do MaestriaTech Chat atingido; a mensagem segue na fila.', 429, { esperaSegundos: Math.ceil(ms / 1000), limitador: true });
    }
    if (ms > 0) await esperar(ms);
    ms = espera(conta);
    if (ms > 0) return aguardarVez(conta);
    estadoConta(conta).chamadas.push(Date.now());
}

function pararConta(conta, segundos) {
    const e = estadoConta(conta);
    e.paradoAte = Math.max(e.paradoAte, Date.now() + segundos * 1000);
}

/** Retry-After em segundos (número ou data HTTP); padrão 60. */
function retryAfter(valor) {
    const s = texto(valor);
    if (/^\d+$/.test(s)) return Math.min(Math.max(Number(s), 1), 3600);
    const d = Date.parse(s);
    if (!isNaN(d)) return Math.min(Math.max(Math.ceil((d - Date.now()) / 1000), 1), 3600);
    return 60;
}

// ----------------------------------------------------------------------------------------------- chamadas

function mensagemDeErro(dados) {
    if (!dados) return '';
    const d = typeof dados === 'object' ? dados : {};
    return texto(d.text || d.message || d.title || d.failedReason || d.failureReason || d.error_description || d.texto || (typeof dados === 'string' ? dados : ''));
}

/**
 * Chamada à API do XKEYchat. opcoes: { corpo, binario, tipoConteudo, urlCompleta, semAutorizacao }.
 * Devolve o JSON (ou {}); erro → ErroXkeychat com status (0 = rede/tempo).
 */
async function chamar(conf, metodo, caminho, opcoes = {}) {
    const url = opcoes.urlCompleta || `${conf.url}${caminho}`;
    conferirLiberacao(url);
    const conta = chaveConta(conf);
    await aguardarVez(conta);
    const headers = { Accept: 'application/json' };
    if (!opcoes.semAutorizacao) headers.Authorization = `Bearer ${conf.token}`;
    let body;
    if (opcoes.binario) {
        body = opcoes.binario;
        headers['Content-Type'] = opcoes.tipoConteudo || 'application/octet-stream';
    } else if (opcoes.corpo !== undefined) {
        body = JSON.stringify(opcoes.corpo);
        headers['Content-Type'] = 'application/json';
    }
    const controle = new AbortController();
    const tempo = setTimeout(() => controle.abort(), opcoes.tempoMs || TEMPO_LIMITE_MS);
    let resposta;
    try {
        resposta = await fetch(url, { method: metodo, headers, body, signal: controle.signal });
    } catch (erro) {
        throw new ErroXkeychat(`MaestriaTech Chat indisponível: ${erro.name === 'AbortError' ? 'tempo esgotado' : (erro.code || 'falha de rede')}`, 0, { rede: true });
    } finally {
        clearTimeout(tempo);
    }
    const bruto = await resposta.text();
    let dados = null;
    try { dados = bruto ? JSON.parse(bruto) : null; } catch (e) { dados = { texto: bruto.slice(0, 500) }; }
    if (resposta.status === 429) {
        const segundos = retryAfter(resposta.headers.get('retry-after'));
        pararConta(conta, segundos);
        throw new ErroXkeychat(`O MaestriaTech Chat pediu para esperar ${segundos} s (limite de requisições).`, 429, { esperaSegundos: segundos });
    }
    if (!resposta.ok) {
        const detalhe = mensagemDeErro(dados).replace(conf.token, '***');
        throw new ErroXkeychat(`O MaestriaTech Chat respondeu ${resposta.status}${detalhe ? `: ${detalhe.slice(0, 300)}` : ''}`, resposta.status);
    }
    return dados || {};
}

/** Lista de uma resposta (array, ou items/data/content). */
function lista(dados) {
    if (Array.isArray(dados)) return dados;
    if (dados && typeof dados === 'object') return dados.items || dados.data || dados.content || dados.results || [];
    return [];
}

/** GET paginado (pageNumber/pageSize) até a página vir vazia ou incompleta; no máximo 20 páginas. */
async function todasAsPaginas(conf, caminho) {
    const saida = [];
    for (let pagina = 1; pagina <= 20; pagina++) {
        const sep = caminho.includes('?') ? '&' : '?';
        const dados = await chamar(conf, 'GET', `${caminho}${sep}pageSize=100&pageNumber=${pagina}`);
        const itens = lista(dados);
        saida.push(...itens);
        const total = Number(dados && (dados.totalItems || dados.totalCount || dados.total));
        if (!itens.length || itens.length < 100 || (total && saida.length >= total) || Array.isArray(dados)) break;
    }
    return saida;
}

// ------------------------------------------------------------------------------------------ mensagens

/**
 * POST /chat/v1/message/send — envio sem espera (a situação chega pelo webhook ou por situacaoMensagem).
 * payload: { to, from?, body: { text | templateId+parameters | fileId }, botId?, user?, department?, options? }.
 * O desktop manda botId (e funciona); a documentação traz botKey: os dois vão juntos.
 */
async function enviarMensagem(conf, payload) {
    const corpo = { ...payload };
    if (corpo.botId && !corpo.botKey) corpo.botKey = corpo.botId;
    const dados = await chamar(conf, 'POST', '/chat/v1/message/send', { corpo });
    return {
        id: dados.id || null, sessionId: dados.sessionId || null, status: dados.status || null, criadaEm: dados.createdAt || null,
        falha: dados.failureReason || dados.failedReason || null,
    };
}

/** POST {URL}/chat/v1/send/text — texto avulso (aprovação de faturamento pelo app). Devolve { id, sessionId, status }. */
async function enviarTexto({ empresaId, telefone: tel, texto: msg, senderId, sessionId }) {
    const conf = await confAtiva(empresaId);
    const corpo = { text: msg };
    if (sessionId) corpo.sessionId = sessionId;
    else corpo.to = tel;
    if (senderId) corpo.senderId = senderId;
    const dados = await chamar(conf, 'POST', '/chat/v1/send/text', { corpo });
    return { id: dados.id || null, sessionId: dados.sessionId || null, status: dados.status || null, failedReason: dados.failedReason || dados.failureReason || null };
}

/** GET {URL}/chat/v1/message/{id} — mensagem como está no XKEYchat. */
async function obterMensagem(empresaId, id) {
    const conf = await confAtiva(empresaId);
    return chamar(conf, 'GET', `/chat/v1/message/${encodeURIComponent(id)}`);
}

/** GET /chat/v1/message/{id}/status — { status, failureReason }. */
async function situacaoMensagem(conf, id) {
    const dados = await chamar(conf, 'GET', `/chat/v1/message/${encodeURIComponent(id)}/status`);
    return { status: dados.status || null, falha: dados.failureReason || dados.failedReason || null };
}

// ---------------------------------------------------------------------------------------- atendimentos

const TOLERANCIA_ATENDIMENTO_MS = 5 * 60 * 1000;
const dataMs = (v) => { const ms = Date.parse(texto(v)); return Number.isFinite(ms) ? ms : 0; };

/** GET /chat/v1/message/{id} com a conta já resolvida: { sessaoId, criadaEm }. */
async function dadosDaMensagem(conf, id) {
    const dados = await chamar(conf, 'GET', `/chat/v1/message/${encodeURIComponent(id)}`);
    return { sessaoId: texto(dados.sessionId) || null, criadaEm: dados.createdAt || null };
}

/** GET /chat/v2/session/{id} — atendimento (conversa) como está no XKEYchat. */
const sessao = (conf, id) => chamar(conf, 'GET', `/chat/v2/session/${encodeURIComponent(id)}`);

/**
 * Motivo para NÃO concluir o atendimento (ou '' para concluir). Regras aprovadas em 10/12/2026 (chamado 52430):
 * só o atendimento aberto pelo próprio envio (começou no máximo 5 minutos antes da primeira mensagem) e em que o
 * cliente ainda não escreveu (sem mensagem recebida depois do início). Já concluído: nada a fazer.
 */
function motivoParaManter(s, primeiraMensagemEm) {
    if (texto(s.status).toUpperCase() === 'COMPLETED') return 'concluido';
    const inicio = dataMs(s.startAt) || dataMs(s.createdAt);
    const primeira = dataMs(primeiraMensagemEm);
    if (inicio && primeira && inicio < primeira - TOLERANCIA_ATENDIMENTO_MS) return 'o atendimento já estava aberto antes do envio';
    const doCliente = dataMs(s.lastMessageIn);
    if (doCliente && (!inicio || doCliente >= inicio)) return 'o cliente já escreveu no atendimento';
    return '';
}

/**
 * Conclui o atendimento aberto pela cobrança (PUT /chat/v1/session/{id}/complete), sem pesquisa de satisfação; a
 * resposta do cliente abre um atendimento novo. Devolve { finalizado, motivo }. Erros de chamada sobem (ErroXkeychat).
 */
async function finalizarAtendimento(conf, sessaoId, { primeiraMensagemEm = null } = {}) {
    const s = await sessao(conf, sessaoId);
    const motivo = motivoParaManter(s || {}, primeiraMensagemEm);
    if (motivo === 'concluido') return { finalizado: true, motivo: 'já estava concluído' };
    if (motivo) return { finalizado: false, motivo };
    await chamar(conf, 'PUT', `/chat/v1/session/${encodeURIComponent(sessaoId)}/complete`, {
        corpo: { reactivateOnNewMessage: false, stopBotInExecution: true, csatSurveyRule: 'NEVER' },
    });
    return { finalizado: true, motivo: '' };
}

// ------------------------------------------------------------------------------------------- arquivos

/**
 * Envio de arquivo em 3 passos (como o desktop): GET /core/v2/file?type=UNDEFINED&Name=<nome> → { urlUpload, tempFileId };
 * PUT do conteúdo na urlUpload (sem o token; o Content-Type precisa ser o do arquivo); POST /core/v2/file { tempFileId } → { id }.
 */
async function enviarArquivo(conf, conteudo, nome, tipo = 'application/pdf') {
    const dados = await chamar(conf, 'GET', `/core/v2/file?type=UNDEFINED&Name=${encodeURIComponent(nome)}`);
    const urlUpload = dados.urlUpload || dados.uploadUrl;
    const temporario = dados.tempFileId || dados.id;
    if (!urlUpload || !temporario) throw new ErroXkeychat('O MaestriaTech Chat não devolveu o endereço para enviar o arquivo.', 502);
    await chamar(conf, 'PUT', '', { urlCompleta: urlUpload, binario: conteudo, tipoConteudo: tipo, semAutorizacao: true, tempoMs: 60000 });
    const salvo = await chamar(conf, 'POST', '/core/v2/file', { corpo: { tempFileId: temporario } });
    if (!salvo.id) throw new ErroXkeychat('O MaestriaTech Chat não confirmou o arquivo enviado.', 502);
    return salvo.id;
}

// ------------------------------------------------------------------------------------------- contatos

/** GET /core/v1/contact/phonenumber/{telefone} — contato ou null (404). */
async function contatoPorTelefone(conf, tel) {
    try {
        const dados = await chamar(conf, 'GET', `/core/v1/contact/phonenumber/${encodeURIComponent(tel)}`);
        return dados && dados.id ? dados : null;
    } catch (erro) {
        if (erro.status === 404) return null;
        throw erro;
    }
}

/** POST /core/v1/contact — cria e devolve o id. */
async function criarContato(conf, { nome, telefone: tel, carteira }) {
    const corpo = { name: nome, phoneNumber: tel };
    if (carteira) corpo.portfolioIds = [carteira];
    const dados = await chamar(conf, 'POST', '/core/v1/contact', { corpo });
    return dados.id || null;
}

/** PUT /core/v2/contact/{id} — atualiza nome, telefone e (com carteira) a carteira. */
async function atualizarContato(conf, id, { nome, telefone: tel, carteira }) {
    const corpo = { name: nome, phoneNumber: tel, fields: ['Name', 'PhoneNumber'] };
    if (carteira) { corpo.portfolioIds = [carteira]; corpo.fields.unshift('Portfolio'); }
    await chamar(conf, 'PUT', `/core/v2/contact/${encodeURIComponent(id)}`, { corpo });
    return id;
}

// ----------------------------------------------------------------------------- cadastros do XKEYchat

const simples = (itens, nomeCampo = 'name') => itens.map((i) => ({ id: texto(i.id), nome: texto(i[nomeCampo] || i.name || i.title || i.description || i.id) }))
    .filter((i) => i.id);

async function canais(conf) {
    const dados = await chamar(conf, 'GET', '/chat/v1/channel?ChannelType=Whatsapp');
    return lista(dados).map((c) => ({
        id: texto(c.id), nome: texto(c.name || c.title || c.identity || c.id),
        telefone: telefone(c.identity || c.phoneNumber || c.number || '') || texto(c.identity || c.phoneNumber || ''),
        ativo: c.active !== false && texto(c.status).toUpperCase() !== 'INACTIVE',
        // Tipo do canal (CLOUDAPI_WHATSAPP = oficial; ZAPI_WHATSAPP / EVOLUTIONAPI_WHATSAPP = modelo de mensagem), como o desktop
        tipo: texto(c.type || c.channelType).toUpperCase(),
    })).filter((c) => c.id);
}

/** Variáveis do texto do modelo: {{nome}} (XKEYchat) ou [nome] (como o desktop lia, ExtractTextBetweenBrackets). */
function parametrosDoTexto(valor) {
    const vistos = [];
    const t = texto(valor);
    for (const m of t.matchAll(/\{\{\s*([\w.]+)\s*\}\}|\[([^\[\]\r\n]{1,60})\]/g)) {
        const id = texto(m[1] || m[2]);
        if (id && !vistos.includes(id)) vistos.push(id);
    }
    return vistos;
}

async function templates(conf) {
    const itens = await todasAsPaginas(conf, '/chat/v1/template');
    return itens.map((t) => ({
        id: texto(t.id), nome: texto(t.name || t.id), texto: texto(t.text || t.body), situacao: texto(t.status), canal: texto(t.channelId || t.ChannelId),
        tipo_arquivo: texto(t.fileType), parametros: parametrosDoTexto(t.text || t.body),
        // O desktop só lista os modelos ativos (active); sem o campo, vale como ativo
        ativo: t.active !== false,
    })).filter((t) => t.id);
}

const equipes = async (conf) => simples(lista(await chamar(conf, 'GET', '/core/v2/department')));
const atendentes = async (conf) => lista(await chamar(conf, 'GET', '/core/v1/agent'))
    .map((u) => ({ id: texto(u.id || u.userId), nome: texto(u.name || u.email || u.id), email: texto(u.email) })).filter((u) => u.id);
const chatbots = async (conf) => simples(lista(await chamar(conf, 'GET', '/chat/v1/chatbot')));
const carteiras = async (conf) => simples(lista(await chamar(conf, 'GET', '/core/v1/portfolio')));

/** Testa o acesso (lista os canais). Devolve { ok, canais } ou { ok: false, erro }. */
async function testarConexao(conf) {
    try {
        const c = await canais(conf);
        return { ok: true, canais: c.length };
    } catch (erro) {
        return { ok: false, erro: erro.message, status: erro.status || 0 };
    }
}

/** Só para os testes: zera o limitador. */
const _zerarLimitador = () => contas.clear();

module.exports = {
    URL_PADRAO, ErroXkeychat, chamadaPermitida, telefone, configuracao, situacao, ativo, confAtiva, chaveConta,
    enviarMensagem, enviarTexto, obterMensagem, situacaoMensagem, enviarArquivo, dadosDaMensagem, sessao, finalizarAtendimento, motivoParaManter,
    contatoPorTelefone, criarContato, atualizarContato, canais, templates, parametrosDoTexto, equipes, atendentes, chatbots, carteiras, testarConexao,
    _interno: { espera, aguardarVez, pararConta, retryAfter, lista, LIMITES, _zerarLimitador, chamar },
};
