const crypto = require('crypto');
const { QueryTypes } = require('sequelize');
const fetchPadrao = require('node-fetch');
const logChamadas = require('./log');
const configuracao = require('./configuracao');

/*
 * Wapstore — acesso à loja (decisão 3). A chave da API e a chave secreta são trocadas por um acesso de 30 minutos:
 *   POST {URL}/auth   App-Token: wapstore
 *     CORPO      { "apiKey": "...", "secretKey": "..." }
 *     CABECALHO  apiKey e secretKey no cabeçalho e também em multipart (como o desktop)
 *   Resposta: { token }
 *
 * Um acesso novo pode derrubar o anterior: as empresas da web com a mesma loja e a mesma chave usam o mesmo acesso, com
 * trava por loja (GET_LOCK) e releitura da linha. A empresa processada pelo desktop usa o acesso dele enquanto valer; sem
 * ele, a web autentica só para a própria chamada, sem gravar (o desktop renova sozinho quando recebe 401).
 *
 * Loja que recusa as chaves (4xx): ACESSO_RECUSADO_EM é gravado, o sino avisa uma vez e as rotinas esperam 30 minutos antes
 * de tentar de novo (as ações do usuário tentam na hora). O primeiro acesso aceito limpa a recusa.
 *
 * As chaves e o acesso nunca entram em mensagem de erro, log ou resposta da API.
 */

const APP_TOKEN = 'wapstore';
const VALIDADE_MS = 29 * 60000;
const FOLGA_MS = 60000;
const ESPERA_RECUSA_MS = 30 * 60000;
const TEMPO_LIMITE_MS = 30000;
const PEDIR_CHAVES = 'A loja recusou a chave da API ou a chave secreta: confira as duas no painel da Wapstore e grave de novo na tela da integração';

class ErroAcesso extends Error {
    constructor(mensagem, extra = {}) { super(mensagem); this.configuracao = true; this.acesso = true; Object.assign(this, extra); }
}

const db = () => require('../../../databases/sq_principal');
const bancoEmpresa = () => require('../../../utils/banco_empresa');
const texto = (v) => String(v ?? '').trim();
const dataHora = (ms) => new Date(ms - 3 * 3600000).toISOString().slice(0, 19).replace('T', ' ');
const mesmaLoja = (a, b) => a.urlBase === b.urlBase && a.acesso.apiKey === b.acesso.apiKey;

/** Corpo e cabeçalhos de /auth nos dois formatos (puro). */
function pedidoDeAcesso(conf) {
    const { apiKey, secretKey } = conf.acesso;
    const headers = { Accept: 'application/json', 'App-Token': APP_TOKEN };
    if (conf.formatoAcesso === 'CORPO') return { headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ apiKey, secretKey }) };
    const limite = `----saxweb${crypto.randomBytes(8).toString('hex')}`;
    const parte = (nome, valor) => `--${limite}\r\nContent-Disposition: form-data; name="${nome}"\r\n\r\n${valor}\r\n`;
    return {
        headers: { ...headers, apiKey, secretKey, 'Content-Type': `multipart/form-data; boundary=${limite}` },
        body: `${parte('apiKey', apiKey)}${parte('secretKey', secretKey)}--${limite}--\r\n`,
    };
}

async function chamarAuth(conf, opcoes) {
    const env = opcoes.env || process.env;
    const { chamadaPermitida } = require('./cliente_http');
    if (!conf.urlBase) throw new ErroAcesso('Informe o endereço da API da loja');
    if (!chamadaPermitida(conf.urlBase, env)) throw new ErroAcesso('As chamadas à Wapstore estão desligadas neste servidor da API (liberação feita pelo suporte da MaestriaTech)', { desligado: true });
    const fetch = opcoes.fetch || fetchPadrao;
    const registrarLog = opcoes.registrarLog || logChamadas.registrar;
    const inicio = Date.now();
    const log = (status, erro) => registrarLog({ empresaId: conf.empresaId, metodo: 'POST', caminho: 'auth', status, duracaoMs: Date.now() - inicio, tentativa: 1, origem: 'acesso', erro });
    let r;
    try {
        r = await fetch(`${conf.urlBase}/auth`, { method: 'POST', timeout: TEMPO_LIMITE_MS, ...pedidoDeAcesso(conf) });
    } catch (e) {
        const motivo = e.type === 'request-timeout' ? 'tempo esgotado' : (e.code || (e instanceof TypeError ? 'chave com caractere inválido' : 'falha de rede'));
        log(0, `sem resposta: ${motivo}`);
        throw new ErroAcesso(`Não foi possível conectar à loja (${motivo})`, { rede: true, configuracao: false });
    }
    const corpo = String(await r.text()).replace(/\u0000/g, '');
    let json = null;
    try { json = JSON.parse(corpo); } catch (e) { json = null; }
    const token = texto(json && json.token);
    if (r.ok && token) { log(r.status, null); return token; }
    log(r.status, r.ok ? 'resposta sem o acesso' : `acesso recusado (${r.status})`);
    if (r.status === 429 || r.status >= 500) throw new ErroAcesso(`A Wapstore não respondeu ao pedido de acesso (${r.status}). Tente de novo em alguns minutos`, { status: r.status, configuracao: false });
    if (r.status === 404) throw new ErroAcesso('O endereço da API da loja não foi encontrado (404): confira o endereço na tela da integração', { status: 404 });
    if (r.ok) throw new ErroAcesso('A loja respondeu sem o acesso: confira o endereço da API e as chaves', { status: r.status });
    throw new ErroAcesso(PEDIR_CHAVES, { status: r.status, recusado: true });
}

/** Empresas da web com a mesma loja e a mesma chave (inclui a própria). */
async function daMesmaLoja(conf) {
    const lista = (await configuracao.empresasDaWeb()).filter((c) => mesmaLoja(c, conf));
    return lista.some((c) => c.empresaId === conf.empresaId) ? lista : [conf, ...lista];
}

/** Mescla campos nos segredos gravados da empresa ('' apaga). extra: colunas a gravar junto. */
async function mesclar(empresaId, campos, extra = '') {
    const linha = await configuracao.linha(empresaId);
    if (!linha) throw new ErroAcesso('Grave a configuração da integração antes');
    let atuais = {};
    try { atuais = configuracao.decifrarCredenciais(empresaId, linha.CREDENCIAIS_WEB); } catch (e) { atuais = {}; }
    const cifrado = configuracao.cifrarCredenciais(empresaId, { ...atuais, ...campos });
    await db().query(`UPDATE ${bancoEmpresa().banco('principal')}.integracao_wapstore SET CREDENCIAIS_WEB = :cifrado ${extra}, ${configuracao.MANTER_VALIDADE} WHERE ID = :id`,
        { replacements: { cifrado, id: linha.ID } });
}

async function gravarAcesso(conf, token, ate) {
    for (const c of await daMesmaLoja(conf)) await mesclar(c.empresaId, { access_token: token, access_validade: dataHora(ate) }, ', ACESSO_RECUSADO_EM = NULL');
}

/** Marca a recusa e avisa no sino, só na primeira vez. */
async function gravarRecusa(conf) {
    const T = `${bancoEmpresa().banco('principal')}.integracao_wapstore`;
    for (const c of await daMesmaLoja(conf)) {
        const primeira = !c.acesso.recusadoEm;
        await db().query(`UPDATE ${T} SET ACESSO_RECUSADO_EM = NOW(), ${configuracao.MANTER_VALIDADE} WHERE ID = :id`, { replacements: { id: c.id } });
        if (primeira) {
            await require('./avisos').avisar(c.empresaId, {
                tipo: 'WAPSTORE_ACESSO', titulo: `Wapstore: a loja recusou o acesso (empresa ${c.empresaId})`,
                mensagem: 'A loja recusou a chave da API ou a chave secreta. Enquanto isso, pedidos, estoque, preço e notas não são trocados com a loja. Confira as chaves no painel da Wapstore e grave de novo em Parâmetros > Integrações > Wapstore.',
                registroTabela: 'integracao_wapstore', registroId: String(c.id),
            });
        }
    }
}

async function comTrava(conf, trabalho) {
    const resumo = crypto.createHash('sha1').update(`${conf.urlBase}|${conf.acesso.apiKey}`).digest('hex').slice(0, 20);
    const nome = `${bancoEmpresa().prefixo()}_wap_${resumo}`.slice(-64);
    return db().transaction(async (t) => {
        const [r] = await db().query('SELECT GET_LOCK(:nome, 40) AS ok', { type: QueryTypes.SELECT, replacements: { nome }, transaction: t });
        if (Number(r.ok) !== 1) throw new ErroAcesso('O acesso à loja está sendo renovado por outra rotina. Tente de novo', { ocupado: true, configuracao: false });
        try { return await trabalho(); } finally { await db().query('SELECT RELEASE_LOCK(:nome)', { replacements: { nome }, transaction: t }).catch(() => {}); }
    });
}

/**
 * Token para a próxima chamada (forcar: depois de um 401; insistir: ação do usuário, ignora a espera da recusa).
 * opcoes (testes): { fetch, env, agora, reler, gravar, recusar, comTrava, registrarLog }.
 */
async function obter(conf, { forcar = false, insistir = false, ...opcoes } = {}) {
    const agora = opcoes.agora || Date.now();
    const a = conf.acesso || {};
    const usado = a.token;
    if (conf.erroCredenciais) throw new ErroAcesso(conf.erroCredenciais);
    if (!a.apiKey || !a.secretKey) throw new ErroAcesso('Informe a chave da API e a chave secreta da loja na tela da integração');
    if (!insistir && a.recusadoEm && agora - a.recusadoEm < ESPERA_RECUSA_MS) throw new ErroAcesso(PEDIR_CHAVES, { recusado: true });
    if (!forcar && a.token && a.tokenAte - FOLGA_MS > agora) return a.token;
    if (conf.processadoPor !== 'WEB') {
        if (!forcar && a.tokenDesktop && a.tokenDesktopAte - FOLGA_MS > agora) return a.tokenDesktop;
        a.token = await chamarAuth(conf, opcoes);
        a.tokenAte = agora + VALIDADE_MS;
        return a.token;
    }
    return (opcoes.comTrava || comTrava)(conf, async () => {
        const nova = await (opcoes.reler || (() => configuracao.configuracao(conf.empresaId)))();
        // Outra rotina já renovou enquanto esta esperava a trava
        if (nova && mesmaLoja(nova, conf) && nova.acesso.token && nova.acesso.tokenAte - FOLGA_MS > agora && (!forcar || nova.acesso.token !== usado)) {
            Object.assign(conf.acesso, { token: nova.acesso.token, tokenAte: nova.acesso.tokenAte, recusadoEm: 0 });
            return conf.acesso.token;
        }
        let token;
        try { token = await chamarAuth(conf, opcoes); } catch (erro) {
            if (erro.recusado) { await (opcoes.recusar || gravarRecusa)(conf); conf.acesso.recusadoEm = agora; }
            throw erro;
        }
        await (opcoes.gravar || gravarAcesso)(conf, token, agora + VALIDADE_MS);
        Object.assign(conf.acesso, { token, tokenAte: agora + VALIDADE_MS, recusadoEm: 0 });
        return token;
    });
}

/** Grava as chaves novas da empresa (o acesso antigo e a recusa saem junto). */
const guardarChaves = (conf, campos) => comTrava(conf, () => mesclar(conf.empresaId, { ...campos, access_token: '', access_validade: '' }, ', ACESSO_RECUSADO_EM = NULL'));

module.exports = { obter, guardarChaves, pedidoDeAcesso, ErroAcesso, APP_TOKEN, FOLGA_MS, VALIDADE_MS, ESPERA_RECUSA_MS, PEDIR_CHAVES };
