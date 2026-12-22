const crypto = require('crypto');
const { QueryTypes } = require('sequelize');
const configuracao = require('./configuracao');

/*
 * AnyMarket — notificações em tempo real (webhook), etapa 4 (docs/integracao_anymarket/decisoes.md, "Etapa 4").
 *
 * A AnyMarket avisa por POST que um pedido mudou ({ type: 'ORDER', event: <status>, content: { id } }); o SAX responde
 * na hora (a AnyMarket só espera 1,5 s) e, em seguida, lê o pedido atual (GET orders/{id}) e o processa pela mesma rotina
 * do feed (pedidos.processarPedido). A leitura do feed a cada 5 minutos continua como contingência.
 *
 * Endereço: <API_URL_PUBLICA>[/cnpj/<cnpj>]/integracao/anymarket/webhook/<chave>; a chave (aleatória, por empresa)
 * identifica a empresa e o código do cabeçalho x-sax-webhook-token a autentica. Os dois e o id da regra cadastrada na
 * AnyMarket (/v2/callbacks/rules) ficam cifrados em CREDENCIAIS_WEB, com o token (sem script de banco).
 *
 * Durabilidade: ao receber, o pedido ainda desconhecido ganha uma linha "Aguardando" em pedido_anymarket (sem
 * STATUS_ANYMARKET); se a API cair antes de ler o pedido, a rotina de 5 minutos retoma essas linhas (pedidos.importar).
 * Repetidas e fora de ordem: o pedido é sempre lido de novo na AnyMarket e processado com a trava por pedido de
 * pedidos.js; a fila em memória ignora o mesmo pedido enquanto ele espera a vez.
 */

const CABECALHO = 'x-sax-webhook-token';
const NOME_REGRA = 'MaestriaTech - pedidos';
const EVENTOS = ['PENDING', 'PAID_WAITING_SHIP', 'INVOICED', 'PAID_WAITING_DELIVERY', 'CONCLUDED', 'CANCELED', 'DELIVERY_ISSUE', 'NOT_DELIVERED'];
const TEMPO_CACHE_MS = 5 * 60 * 1000;
const MENSAGEM_RECEBIDA = 'Notificação recebida da AnyMarket: o pedido será lido em seguida';

class ErroWebhook extends Error {
    constructor(mensagem, status = 409) { super(mensagem); this.status = status; }
}

const texto = (v) => String(v ?? '').trim();
const digitos = (v) => texto(v).replace(/\D/g, '');
const banco = () => require('../../../utils/banco_empresa');
const db = () => require('../../../databases/sq_principal');
const pedidos = () => require('./pedidos');

// ------------------------------------------------------------------------------------------------- endereço

/** Endereço público da API (API_URL_PUBLICA), sem barra no fim. */
function basePublica(env = process.env) {
    return texto(env.API_URL_PUBLICA).replace(/\/+$/, '');
}

/** https:// ou, só para o simulador do demo e os testes, http:// na própria máquina. */
function basePermitida(base) {
    return /^https:\/\/[^\s/]+/i.test(base) || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(base);
}

/** O servidor pode receber notificações? { disponivel, motivo }. */
function disponibilidade(env = process.env) {
    const base = basePublica(env);
    if (!base) return { disponivel: false, motivo: 'O endereço público da API não está configurado no servidor (API_URL_PUBLICA). Fale com o suporte da MaestriaTech.' };
    if (!basePermitida(base)) return { disponivel: false, motivo: 'O endereço público da API precisa usar HTTPS para receber as notificações da AnyMarket. Fale com o suporte da MaestriaTech.' };
    return { disponivel: true, motivo: null };
}

/** CNPJ da empresa da requisição (servidor com várias empresas); vazio no banco único. */
function cnpjAtual() {
    try { return digitos(banco().atual().cnpj); } catch (e) { return ''; }
}

/** Endereço que a AnyMarket chama. */
function endereco(chave, cnpj = cnpjAtual(), env = process.env) {
    const base = basePublica(env);
    if (!chave || !base) return '';
    return `${base}${digitos(cnpj) ? `/cnpj/${digitos(cnpj)}` : ''}/integracao/anymarket/webhook/${chave}`;
}

const iguais = (a, b) => {
    const x = Buffer.from(texto(a));
    const y = Buffer.from(texto(b));
    return x.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y);
};

// ------------------------------------------------------------------------------------------------- identificação

const cacheChaves = new Map(); // `${prefixo}:${chave}` → { empresaId, ate }

/** Empresa dona da chave (ou null). As credenciais são decifradas linha a linha: são poucas empresas por banco. */
async function empresaDaChave(chave) {
    const c = texto(chave);
    if (!/^[a-f0-9]{32}$/.test(c)) return null;
    const k = `${banco().prefixo()}:${c}`;
    const guardado = cacheChaves.get(k);
    if (guardado && guardado.ate > Date.now()) return guardado.empresaId;
    const linhas = await db().query(`SELECT EMPRESA_ID, CREDENCIAIS_WEB FROM ${banco().banco('principal')}.integracao_anymarket
        WHERE CREDENCIAIS_WEB IS NOT NULL AND EMPRESA_ID IS NOT NULL`, { type: QueryTypes.SELECT });
    for (const l of linhas) {
        let cred = {};
        try { cred = configuracao.decifrarCredenciais(Number(l.EMPRESA_ID), l.CREDENCIAIS_WEB); } catch (e) { continue; }
        if (cred.webhook_chave && iguais(cred.webhook_chave, c)) {
            cacheChaves.set(k, { empresaId: Number(l.EMPRESA_ID), ate: Date.now() + TEMPO_CACHE_MS });
            return Number(l.EMPRESA_ID);
        }
    }
    return null;
}

/**
 * Confere a chave da URL e o código do cabeçalho. { status: 200 | 401 | 404, conf }.
 * 404 = chave desconhecida (a AnyMarket não tenta de novo); 401 = código errado.
 */
async function identificar(chave, token) {
    const empresaId = await empresaDaChave(chave);
    if (!empresaId) return { status: 404, conf: null };
    const conf = await configuracao.configuracao(empresaId);
    if (!conf || !conf.webhook || !iguais(conf.webhook.chave, chave)) return { status: 404, conf: null };
    if (!iguais(conf.webhook.token, token)) return { status: 401, conf: null };
    return { status: 200, conf };
}

// ------------------------------------------------------------------------------------------------- recebimento

/** Pedido ainda desconhecido: linha "Aguardando" sem STATUS_ANYMARKET, retomada pela rotina se a leitura não acontecer. */
async function registrarNotificacao(conf, anymarketId) {
    await db().query(`INSERT INTO ${banco().banco('principal')}.pedido_anymarket (EMPRESA_ID, ANYMARKET_ID, SITUACAO, TENTATIVAS, MENSAGEM, DATA_CADASTRO, DATA_ATUALIZACAO)
        VALUES (:empresa, :id, 'AGUARDANDO', 0, :mensagem, NOW(), NOW())
        ON DUPLICATE KEY UPDATE ID = ID`, { replacements: { empresa: conf.empresaId, id: Number(anymarketId), mensagem: MENSAGEM_RECEBIDA } });
}

const filas = new Map(); // `${prefixo}:${empresa}` → { promessa, pendentes: Set }

function filaDa(empresaId) {
    const k = `${banco().prefixo()}:${empresaId}`;
    if (!filas.has(k)) filas.set(k, { promessa: Promise.resolve(), pendentes: new Set() });
    return filas.get(k);
}

/** Lê o pedido atual na AnyMarket e o processa como o feed. */
async function processarUm(empresaId, anymarketId, { http = null } = {}) {
    const conf = await configuracao.configuracao(empresaId);
    if (!conf || !conf.ativo || conf.processadoPor !== 'WEB') return { resultado: 'ignorado' };
    const cliente = http || require('./cliente_http').criarCliente(conf, { origem: 'webhook' });
    try {
        const pedido = await cliente.chamar('GET', `orders/${Number(anymarketId)}`);
        if (!pedido || !Number(pedido.id)) return { resultado: 'ignorado' };
        return await pedidos().processarPedido(conf, pedido, { http: cliente });
    } catch (erro) {
        if (erro && erro.status === 404) await pedidos().descartarNaoEncontrado(conf, anymarketId).catch(() => null);
        // A linha "Aguardando" (ou a do pedido) fica: a rotina de 5 minutos e o feed retomam
        console.error(`[anymarket] notificação do pedido ${anymarketId} (empresa ${empresaId}):`, erro && erro.message);
        return { resultado: 'erro', pendencia: erro && erro.message };
    }
}

/** Põe o pedido na fila da empresa (um de cada vez; o mesmo pedido esperando a vez não entra de novo). */
function enfileirar(empresaId, anymarketId, opcoes = {}) {
    const fila = filaDa(empresaId);
    const id = Number(anymarketId);
    if (fila.pendentes.has(id)) return fila.promessa;
    fila.pendentes.add(id);
    fila.promessa = fila.promessa
        .then(() => { fila.pendentes.delete(id); return processarUm(empresaId, id, opcoes); })
        .catch((erro) => { console.error('[anymarket] fila de notificações:', erro && erro.message); });
    return fila.promessa;
}

/**
 * Trata a notificação já respondida. { resultado: 'na_fila' | 'ignorado', motivo }.
 * Ignora: empresa desligada ou processada pelo desktop, tipo diferente de ORDER e notificação sem id.
 */
async function notificacao(conf, corpo, opcoes = {}) {
    if (!conf || !conf.ativo) return { resultado: 'ignorado', motivo: 'integração desligada' };
    if (conf.processadoPor !== 'WEB') return { resultado: 'ignorado', motivo: 'processada pelo MaestriaTech desktop' };
    const tipo = texto(corpo && corpo.type).toUpperCase();
    if (tipo !== 'ORDER') return { resultado: 'ignorado', motivo: `tipo ${tipo || 'vazio'}` };
    const id = Number(corpo && corpo.content && corpo.content.id);
    if (!Number.isSafeInteger(id) || id <= 0) return { resultado: 'ignorado', motivo: 'sem o id do pedido' };
    await registrarNotificacao(conf, id);
    enfileirar(conf.empresaId, id, opcoes);
    return { resultado: 'na_fila', id };
}

/** Promessa da fila da empresa (testes e demo). */
const aguardar = (empresaId) => filaDa(empresaId).promessa;

// ------------------------------------------------------------------------------------------------- regra na AnyMarket

/** Grava (ou apaga, com '') os dados do webhook junto das credenciais cifradas, sem mexer no token. */
async function gravarSegredos(conf, novos) {
    const l = await configuracao.linha(conf.empresaId);
    if (!l) throw new ErroWebhook('Salve a configuração da integração antes de ativar as notificações.');
    const atuais = l.CREDENCIAIS_WEB ? configuracao.decifrarCredenciais(conf.empresaId, l.CREDENCIAIS_WEB) : {};
    const cifradas = configuracao.cifrarCredenciais(conf.empresaId, { ...atuais, ...novos });
    await db().query(`UPDATE ${banco().banco('principal')}.integracao_anymarket SET CREDENCIAIS_WEB = :c, DATA_ALTERACAO_WEB = NOW() WHERE ID = :id`,
        { replacements: { c: cifradas, id: l.ID } });
    cacheChaves.clear();
}

function corpoDaRegra(conf, url, token) {
    return {
        name: NOME_REGRA,
        notificationEngine: 'PUSH',
        urlNotification: url,
        notifications: [{ notificationType: 'ORDER', eventTypes: EVENTOS, fulfillment: !!conf.importarFulfillment }],
        authentication: { type: 'HEADER', name: CABECALHO, token },
    };
}

/** Cadastra (ou atualiza) a regra na AnyMarket. { ativo, url, regra }. */
async function ativar(conf, { http = null, cnpj = cnpjAtual(), env = process.env } = {}) {
    const disp = disponibilidade(env);
    if (!disp.disponivel) throw new ErroWebhook(disp.motivo);
    if (!conf || !conf.ativo || conf.processadoPor !== 'WEB') {
        throw new ErroWebhook('Para receber as notificações, a integração precisa estar ligada e processada pelo MaestriaTech (salve a configuração antes).');
    }
    if (!configuracao.acessoCompleto(conf)) throw new ErroWebhook('Informe o token da AnyMarket e salve a configuração antes de ativar as notificações.');
    const chave = conf.webhook.chave || crypto.randomBytes(16).toString('hex');
    const token = conf.webhook.token || crypto.randomBytes(24).toString('hex');
    let regra = texto(conf.webhook.regra);
    const url = endereco(chave, cnpj, env);
    if (url.length > 255) throw new ErroWebhook('O endereço das notificações passou de 255 caracteres (limite da AnyMarket). Fale com o suporte da MaestriaTech.');
    const corpo = corpoDaRegra(conf, url, token);
    const cliente = http || require('./cliente_http').criarCliente(conf, { origem: 'webhook' });
    if (regra) {
        try {
            await cliente.chamar('PUT', `callbacks/rules/${encodeURIComponent(regra)}`, { corpo });
        } catch (erro) {
            if (erro && erro.status === 404) regra = ''; else throw erro;
        }
    }
    if (!regra) {
        const r = await cliente.chamar('POST', 'callbacks/rules', { corpo });
        regra = texto(r && r.id);
        if (!regra) throw new ErroWebhook('A AnyMarket não devolveu o código da regra de notificação. Tente de novo.', 502);
    }
    await gravarSegredos(conf, { webhook_chave: chave, webhook_token: token, webhook_regra: regra });
    return { ativo: true, url, regra };
}

/** Apaga a regra na AnyMarket (a que já não existe lá não impede) e os dados do webhook. { ativo: false }. */
async function desativar(conf, { http = null } = {}) {
    const regra = texto(conf && conf.webhook && conf.webhook.regra);
    if (regra) {
        const cliente = http || require('./cliente_http').criarCliente(conf, { origem: 'webhook' });
        try {
            await cliente.chamar('DELETE', `callbacks/rules/${encodeURIComponent(regra)}`);
        } catch (erro) {
            if (!(erro && erro.status === 404)) throw erro;
        }
    }
    await gravarSegredos(conf, { webhook_chave: '', webhook_token: '', webhook_regra: '' });
    return { ativo: false };
}

/**
 * Situação para a tela: { disponivel, motivo, ativo, url, na_anymarket (true | false | null), erro }.
 * Com a regra gravada, confere se ela ainda existe na AnyMarket (GET callbacks/rules/{id}).
 */
async function situacao(conf, { http = null, cnpj = cnpjAtual(), env = process.env, consultar = true } = {}) {
    const disp = disponibilidade(env);
    const w = (conf && conf.webhook) || {};
    const r = { disponivel: disp.disponivel, motivo: disp.motivo, ativo: !!w.regra, url: w.chave ? endereco(w.chave, cnpj, env) : '', na_anymarket: null, erro: null };
    if (!w.regra || !consultar || !configuracao.acessoCompleto(conf)) return r;
    try {
        const cliente = http || require('./cliente_http').criarCliente(conf, { origem: 'webhook' });
        await cliente.chamar('GET', `callbacks/rules/${encodeURIComponent(w.regra)}`);
        r.na_anymarket = true;
    } catch (erro) {
        if (erro && erro.status === 404) r.na_anymarket = false; else r.erro = erro && erro.message;
    }
    return r;
}

module.exports = {
    CABECALHO, NOME_REGRA, EVENTOS, MENSAGEM_RECEBIDA, ErroWebhook,
    basePublica, basePermitida, disponibilidade, endereco, empresaDaChave, identificar, registrarNotificacao, enfileirar, processarUm,
    notificacao, aguardar, gravarSegredos, corpoDaRegra, ativar, desativar, situacao,
    _interno: { cacheChaves, filas },
};
