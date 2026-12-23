const { QueryTypes } = require('sequelize');
const fetchPadrao = require('node-fetch');
const logChamadas = require('./log');
const configuracao = require('./configuracao');

/*
 * Tray — acesso à loja (decisões 3 e 4). A Tray usa um código de autorização (code) gerado no painel da loja:
 *   POST {URL}/auth  (formulário: consumer_key, consumer_secret, code)      → acesso (~3 h) e renovação (~30 dias)
 *   GET  {URL}/auth?refresh_token=...                                       → acesso e renovação novos (a renovação anterior deixa de valer)
 * Resposta: access_token, refresh_token, date_expiration_access_token, date_expiration_refresh_token (horário de Brasília).
 *
 * Só a empresa processada pela web renova: renovar com a empresa no desktop derrubaria o acesso dele. A renovação acontece
 * quando faltam menos de 10 minutos, com trava por empresa (GET_LOCK) e releitura da linha: duas rotinas ao mesmo tempo
 * não gastam a mesma renovação. O primeiro acesso da web pode vir da renovação ainda válida do desktop (só lida).
 *
 * Os tokens nunca entram em mensagem de erro, log ou resposta da API.
 */

const FOLGA_MS = 10 * 60000;
const TEMPO_LIMITE_MS = 30000;
const PEDIR_CODIGO = 'O acesso à loja venceu ou não foi autorizado: gere um novo código de autorização no painel da Tray e informe em "Autorizar acesso" na tela da integração';

class ErroAcesso extends Error {
    constructor(mensagem, extra = {}) { super(mensagem); this.configuracao = true; this.acesso = true; Object.assign(this, extra); }
}

const db = () => require('../../../databases/sq_principal');
const bancoEmpresa = () => require('../../../utils/banco_empresa');

const texto = (v) => String(v ?? '').trim();

/** Confere a resposta de /auth (puro). Devolve as credenciais ou lança ErroAcesso (sem o conteúdo da resposta). */
function lerResposta(json) {
    const r = json && typeof json === 'object' ? json : {};
    const cred = {
        access_token: texto(r.access_token), refresh_token: texto(r.refresh_token),
        access_validade: texto(r.date_expiration_access_token), refresh_validade: texto(r.date_expiration_refresh_token),
    };
    if (!cred.access_token || !cred.refresh_token || !configuracao.instante(cred.access_validade)) throw new ErroAcesso('A loja respondeu sem o acesso. Gere um novo código de autorização');
    return cred;
}

async function chamarAuth(conf, { code = null, renovacao = null }, opcoes) {
    const env = opcoes.env || process.env;
    const { chamadaPermitida } = require('./cliente_http');
    if (!conf.urlBase) throw new ErroAcesso('Informe o endereço da API da loja');
    if (!chamadaPermitida(conf.urlBase, env)) throw new ErroAcesso('As chamadas à Tray estão desligadas neste servidor da API (liberação feita pelo suporte da MaestriaTech)', { desligado: true });
    const fetch = opcoes.fetch || fetchPadrao;
    const registrarLog = opcoes.registrarLog || logChamadas.registrar;
    const inicio = Date.now();
    const metodo = code ? 'POST' : 'GET';
    const log = (status, erro) => registrarLog({ empresaId: conf.empresaId, metodo, caminho: 'auth', status, duracaoMs: Date.now() - inicio, tentativa: 1, origem: code ? 'autorizar' : 'renovar acesso', erro });
    let r;
    try {
        if (code) {
            const app = configuracao.aplicativo(env);
            if (!app) throw new ErroAcesso('A chave do aplicativo da MaestriaTech na Tray não está configurada no servidor da API (TRAY_CONSUMER_KEY e TRAY_CONSUMER_SECRET). Fale com o suporte da MaestriaTech', { semAplicativo: true });
            r = await fetch(`${conf.urlBase}/auth`, {
                method: 'POST', timeout: TEMPO_LIMITE_MS, headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
                body: new URLSearchParams({ consumer_key: app.chave, consumer_secret: app.segredo, code }).toString(),
            });
        } else {
            r = await fetch(`${conf.urlBase}/auth?refresh_token=${encodeURIComponent(renovacao)}`, { method: 'GET', timeout: TEMPO_LIMITE_MS, headers: { Accept: 'application/json' } });
        }
    } catch (e) {
        if (e instanceof ErroAcesso) throw e;
        // A mensagem do node-fetch leva a URL com a renovação: não é repassada
        const motivo = e.type === 'request-timeout' ? 'tempo esgotado' : (e.code || 'falha de rede');
        log(0, `sem resposta: ${motivo}`);
        const erro = new ErroAcesso(`Não foi possível conectar à loja (${motivo})`, { rede: true });
        erro.configuracao = false;
        throw erro;
    }
    const corpo = await r.text();
    if (!r.ok) {
        log(r.status, `acesso recusado (${r.status})`);
        if (r.status === 429 || r.status >= 500) {
            const erro = new ErroAcesso(`A Tray não respondeu ao pedido de acesso (${r.status}). Tente de novo em alguns minutos`, { status: r.status });
            erro.configuracao = false;
            throw erro;
        }
        throw new ErroAcesso(code ? 'A loja recusou o código de autorização: ele vale poucos minutos e só uma vez. Gere outro no painel da Tray' : PEDIR_CODIGO, { status: r.status, vencido: !code });
    }
    log(r.status, null);
    let json = null;
    try { json = JSON.parse(corpo); } catch (e) { json = null; }
    return lerResposta(json);
}

async function gravar(conf, cred, transaction) {
    const linha = await configuracao.linha(conf.empresaId, transaction);
    if (!linha) throw new ErroAcesso('Grave a configuração da integração antes de autorizar o acesso');
    let atuais = {};
    try { atuais = configuracao.decifrarCredenciais(conf.empresaId, linha.CREDENCIAIS_WEB); } catch (e) { atuais = {}; }
    const cifrado = configuracao.cifrarCredenciais(conf.empresaId, { ...atuais, ...cred });
    await db().query(`UPDATE ${bancoEmpresa().banco('principal')}.integracao_tray SET CREDENCIAIS_WEB = :cifrado WHERE ID = :id`, { replacements: { cifrado, id: linha.ID }, transaction });
}

/** Põe as credenciais novas na configuração já lida (a mesma chamada segue com elas). */
function aplicar(conf, cred) {
    conf.acesso = {
        origem: 'WEB', token: cred.access_token, tokenAte: configuracao.instante(cred.access_validade),
        renovacao: cred.refresh_token, renovacaoAte: configuracao.instante(cred.refresh_validade),
    };
    conf.erroCredenciais = null;
    return conf.acesso.token;
}

async function comTrava(conf, trabalho) {
    const nome = `${bancoEmpresa().prefixo()}_tray_acesso_${conf.empresaId}`;
    return db().transaction(async (t) => {
        const [r] = await db().query('SELECT GET_LOCK(:nome, 40) AS ok', { type: QueryTypes.SELECT, replacements: { nome }, transaction: t });
        if (Number(r.ok) !== 1) throw new ErroAcesso('O acesso à loja está sendo renovado por outra rotina. Tente de novo', { ocupado: true });
        try { return await trabalho(t); } finally { await db().query('SELECT RELEASE_LOCK(:nome)', { replacements: { nome }, transaction: t }).catch(() => {}); }
    });
}

/** Troca o código de autorização pelo acesso e grava. opcoes (testes): { fetch, env, gravar, registrarLog }. */
async function autorizar(conf, code, opcoes = {}) {
    if (conf.processadoPor !== 'WEB') throw new ErroAcesso('Escolha "MaestriaTech" em "Quem processa" e grave antes de autorizar: autorizar pela web derruba o acesso do MaestriaTech desktop');
    if (!/^[\w.-]{8,200}$/.test(texto(code))) throw new ErroAcesso(texto(code) ? 'Código de autorização inválido: copie o código inteiro no painel da Tray' : 'Informe o código de autorização da loja');
    if (!opcoes.gravar && !configuracao.cifraDisponivel(opcoes.env)) throw new ErroAcesso('A chave de criptografia das integrações não está configurada no servidor da API (TRAY_CHAVE_CRIPTOGRAFIA). Fale com o suporte da MaestriaTech');
    const cred = await chamarAuth(conf, { code: texto(code) }, opcoes);
    await (opcoes.gravar || gravar)(conf, cred);
    aplicar(conf, cred);
    return { renova_ate: cred.refresh_validade };
}

/**
 * Token para a próxima chamada, renovando quando faltam menos de 10 minutos (ou forcar, depois de um 401).
 * opcoes (testes): { fetch, env, agora, reler, gravar, comTrava, registrarLog }.
 */
async function obter(conf, { forcar = false, ...opcoes } = {}) {
    const agora = opcoes.agora || Date.now();
    const a = conf.acesso || {};
    const usado = a.token;
    if (conf.erroCredenciais) throw new ErroAcesso(conf.erroCredenciais);
    if (!a.token && !a.renovacao) throw new ErroAcesso(PEDIR_CODIGO, { vencido: true });
    const folga = conf.processadoPor === 'WEB' ? FOLGA_MS : 0;
    if (!forcar && a.token && a.tokenAte - folga > agora) return a.token;
    if (conf.processadoPor !== 'WEB') throw new ErroAcesso('O acesso do MaestriaTech desktop venceu e só ele pode renovar enquanto processa a integração desta empresa', { vencido: true });
    return (opcoes.comTrava || comTrava)(conf, async (t) => {
        const nova = await (opcoes.reler || (async () => configuracao.montar(await configuracao.linha(conf.empresaId, t))))();
        if (nova) { conf.acesso = nova.acesso; conf.erroCredenciais = nova.erroCredenciais; }
        const b = conf.acesso;
        // Outra rotina já renovou enquanto esta esperava a trava
        if (b.token && b.tokenAte - folga > agora && (!forcar || b.token !== usado)) return b.token;
        if (!b.renovacao || (b.renovacaoAte && b.renovacaoAte <= agora)) throw new ErroAcesso(PEDIR_CODIGO, { vencido: true });
        const cred = await chamarAuth(conf, { renovacao: b.renovacao }, opcoes);
        await (opcoes.gravar || gravar)(conf, cred, t);
        return aplicar(conf, cred);
    });
}

/** Grava outros segredos da integração (FTP, ou o acesso esvaziado) sem perder uma renovação feita ao mesmo tempo. */
const guardar = (conf, campos) => comTrava(conf, (t) => gravar(conf, campos, t));

module.exports = { autorizar, guardar, obter, lerResposta, ErroAcesso, FOLGA_MS, PEDIR_CODIGO };
