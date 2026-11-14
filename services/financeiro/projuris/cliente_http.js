const crypto = require('crypto');
const { QueryTypes } = require('sequelize');
const fetch = require('node-fetch');
const db_principal = require('../../../databases/sq_principal');
const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * ProJuris (sistema jurídico) — cliente HTTP da API ProJuris ADV, como o SAX desktop
 * (newsax/Forms And Units/_Shared/integracoes/projuris/uIntegracaoProJuris.pas).
 *
 * Configuração por empresa na tabela do desktop ${DB_PREFIX}_principal.integracao_projuris (uma linha por empresa):
 * CLIENT_ID, CLIENT_SECRET, USERNAME e PASSWORD (segredos: nunca saem desta camada, nem no log) e o token de acesso
 * (ACCESS_TOKEN / VALIDADE_ACCESS_TOKEN), que é o mesmo do desktop: quem renovar primeiro grava e o outro reaproveita.
 *
 * Endereços (o cliente só tem o ambiente de produção do ProJuris):
 *   PROJURIS_URL_API   (padrão https://api.projurisadv.com.br)               base das chamadas (/adv-service/...)
 *   PROJURIS_URL_AUTH  (padrão https://apigw.projurisadv.com.br/auth/token)  autenticação (grant_type=password)
 *   PROJURIS_LIBERADO=S  libera chamadas a endereço que não seja local (127.0.0.1/localhost). Sem ela, nenhuma chamada
 *                        sai da máquina: a API de desenvolvimento e o demo (simulador em demo/projuris_simulado.js)
 *                        nunca chamam o ProJuris de verdade.
 *
 * Regras de chamada:
 *   - token renovado 5 minutos antes de vencer (como o desktop); 401 → renova e repete uma vez;
 *   - 429 → espera o Retry-After (segundos; até 60) e repete, até 5 vezes; 5xx/rede em consulta (GET) → repete 2 vezes;
 *     gravação (POST de baixa/estorno) não é repetida em erro de rede (poderia baixar duas vezes);
 *   - limitador por conta do ProJuris: no máximo LIMITE_POR_MINUTO chamadas por minuto (o ProJuris aceita ~480);
 *   - paginação: ?pagina=N&quan-registros=200 até vir uma página vazia ou menor que 200.
 */

const URL_API_PADRAO = 'https://api.projurisadv.com.br';
const URL_AUTH_PADRAO = 'https://apigw.projurisadv.com.br/auth/token';
const TEMPO_LIMITE_MS = 60000;
const LIMITE_POR_MINUTO = Number(process.env.PROJURIS_LIMITE_POR_MINUTO) || 400;
const TENTATIVAS_429 = 5;
const POR_PAGINA = 200;

class ErroProJuris extends Error {
    constructor(mensagem, status = 0, corpo = null) {
        super(mensagem);
        this.status = status;
        this.corpo = corpo;
    }
}

const P = () => bancoEmpresa.prefixo();
const texto = (v) => String(v ?? '').trim();
const urlApi = () => texto(process.env.PROJURIS_URL_API).replace(/\/+$/, '') || URL_API_PADRAO;
const urlAuth = () => texto(process.env.PROJURIS_URL_AUTH) || URL_AUTH_PADRAO;
const enderecoLocal = (url) => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i.test(url);

/** Chamada a este endereço é permitida neste servidor? (produção só com PROJURIS_LIBERADO=S) */
function chamadaPermitida(url) {
    return enderecoLocal(url) || process.env.PROJURIS_LIBERADO === 'S';
}

function conferirLiberacao(url) {
    if (!chamadaPermitida(url)) {
        throw new ErroProJuris('As chamadas ao ProJuris estão desligadas neste servidor (falta liberar a integração no servidor da API: PROJURIS_LIBERADO=S).', 0);
    }
}

// ------------------------------------------------------------------------------------------- configuração

/** Linha da empresa (com segredos — uso interno) ou null. */
async function linhaDaEmpresa(empresaId, transaction) {
    const [linha] = await db_principal.query(`
        SELECT * FROM ${P()}_principal.integracao_projuris WHERE EMPRESA_ID = :empresaId ORDER BY ID LIMIT 1
    `, { type: QueryTypes.SELECT, replacements: { empresaId: Number(empresaId) || 0 }, transaction });
    return linha || null;
}

/** Chave (sem segredo) que identifica a conta do ProJuris: empresas com o mesmo acesso usam a mesma conta. */
const chaveConta = (l) => crypto.createHash('sha1').update(`${texto(l.CLIENT_ID)}|${texto(l.USERNAME)}`).digest('hex').slice(0, 16);

function montarConfiguracao(l) {
    if (!l) return null;
    return {
        id: l.ID,
        empresaId: Number(l.EMPRESA_ID),
        ativo: l.INTEGRACAO_ATIVA === 'S',
        automatica: l.INTEGRACAO_AUTOMATICA === 'S',
        clientId: texto(l.CLIENT_ID),
        clientSecret: texto(l.CLIENT_SECRET),
        usuario: texto(l.USERNAME),
        senha: texto(l.PASSWORD),
        conta: chaveConta(l),
        ultimaAtualizacaoCliente: l.DATA_ULTIMA_ATUALIZACAO_CLIENTE || null,
    };
}

/** Configuração pronta para chamar o ProJuris (ou null). */
async function configuracao(empresaId) {
    return montarConfiguracao(await linhaDaEmpresa(empresaId));
}

/** Empresas com a integração ligada (uma configuração por empresa). */
async function empresasAtivas() {
    const linhas = await db_principal.query(`
        SELECT * FROM ${P()}_principal.integracao_projuris WHERE INTEGRACAO_ATIVA = 'S' ORDER BY EMPRESA_ID, ID
    `, { type: QueryTypes.SELECT });
    const vistas = new Set();
    return linhas.filter((l) => (vistas.has(l.EMPRESA_ID) ? false : vistas.add(l.EMPRESA_ID))).map(montarConfiguracao);
}

const acessoCompleto = (conf) => !!(conf && conf.clientId && conf.clientSecret && conf.usuario && conf.senha);

// ------------------------------------------------------------------------------------------- limitador e token

const janelas = new Map(); // conta → instantes das últimas chamadas (60 s)
async function aguardarVez(conta) {
    for (;;) {
        const agora = Date.now();
        const lista = (janelas.get(conta) || []).filter((t) => agora - t < 60000);
        if (lista.length < LIMITE_POR_MINUTO) {
            lista.push(agora);
            janelas.set(conta, lista);
            return;
        }
        janelas.set(conta, lista);
        await esperar(Math.max(50, lista[0] + 60000 - agora));
    }
}

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const renovando = new Map(); // `${prefixo}:${empresa}` → promessa da renovação em andamento

async function tokenGravado(conf) {
    const [l] = await db_principal.query(`
        SELECT ACCESS_TOKEN AS token, VALIDADE_ACCESS_TOKEN > NOW() AS valido
          FROM ${P()}_principal.integracao_projuris WHERE ID = :id
    `, { type: QueryTypes.SELECT, replacements: { id: conf.id } });
    return l && Number(l.valido) === 1 && texto(l.token) ? texto(l.token) : '';
}

async function autenticar(conf) {
    if (!acessoCompleto(conf)) throw new ErroProJuris('O acesso ao ProJuris não foi configurado (client ID, client secret, usuário e senha).', 0);
    const url = urlAuth();
    conferirLiberacao(url);
    const corpo = new URLSearchParams({
        grant_type: 'password', client_id: conf.clientId, client_secret: conf.clientSecret, username: conf.usuario, password: conf.senha,
    });
    let resposta;
    try {
        resposta = await fetch(url, {
            method: 'POST', body: corpo.toString(), timeout: TEMPO_LIMITE_MS,
            headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        });
    } catch (erro) {
        throw new ErroProJuris(`não foi possível conectar à autenticação do ProJuris (${erro.code || erro.message})`, 0);
    }
    const dados = await lerCorpo(resposta);
    if (!resposta.ok || !dados || !dados.access_token) {
        const detalhe = dados && (dados.error_description || dados.error || dados.message);
        throw new ErroProJuris(`o ProJuris recusou o acesso (${resposta.status}${detalhe ? `: ${String(detalhe).slice(0, 200)}` : ''}). Confira client ID, client secret, usuário e senha`, resposta.status);
    }
    // Validade gravada 5 minutos antes do fim (como o desktop), no relógio do banco
    const segundos = Math.max(60, (Number(dados.expires_in) || 3600) - 300);
    await db_principal.query(`
        UPDATE ${P()}_principal.integracao_projuris
           SET ACCESS_TOKEN = :token, VALIDADE_ACCESS_TOKEN = DATE_ADD(NOW(), INTERVAL :segundos SECOND)
         WHERE ID = :id
    `, { type: QueryTypes.UPDATE, replacements: { token: dados.access_token, segundos, id: conf.id } });
    return dados.access_token;
}

/** Token válido (do banco ou renovado). `forcar` ignora o gravado (depois de um 401). */
async function token(conf, { forcar = false } = {}) {
    if (!forcar && conf._token) return conf._token;
    if (!forcar) {
        const gravado = await tokenGravado(conf);
        if (gravado) { conf._token = gravado; return gravado; }
    }
    const chave = `${P()}:${conf.id}`;
    if (!renovando.has(chave)) {
        renovando.set(chave, autenticar(conf).finally(() => renovando.delete(chave)));
    }
    conf._token = await renovando.get(chave);
    return conf._token;
}

// ------------------------------------------------------------------------------------------- chamadas

async function lerCorpo(resposta) {
    const bruto = await resposta.text();
    if (!bruto) return null;
    try { return JSON.parse(bruto); } catch (e) { return { texto: bruto.slice(0, 500) }; }
}

function mensagemDeErro(status, dados) {
    const detalhe = dados && (dados.mensagem || dados.message || dados.descricao || dados.erro || dados.error || dados.texto
        || (Array.isArray(dados.mensagens) && dados.mensagens.map((m) => m.mensagem || m.codigo || m).join('; ')));
    const d = detalhe ? `: ${String(typeof detalhe === 'string' ? detalhe : JSON.stringify(detalhe)).slice(0, 300)}` : '';
    if (status === 401 || status === 403) return `o ProJuris recusou o acesso (${status})${d}`;
    if (status === 404) return `não encontrado no ProJuris (404)${d}`;
    return `o ProJuris respondeu ${status}${d}`;
}

/**
 * Chamada à API do ProJuris. caminho: '/adv-service/...'. Devolve o corpo (JSON) ou lança ErroProJuris.
 * opcoes: { metodo, query, corpo, repetirEmFalha (padrão: só GET) }
 */
async function chamar(conf, caminho, { metodo = 'GET', query = {}, corpo, repetirEmFalha } = {}) {
    if (!conf) throw new ErroProJuris('Integração com o ProJuris não configurada nesta empresa.');
    const base = urlApi();
    const params = new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== ''));
    const url = `${base}${caminho}${params.toString() ? `?${params}` : ''}`;
    conferirLiberacao(url);
    const repetir = repetirEmFalha ?? metodo === 'GET';
    let renovou = false;
    let tentativas429 = 0;
    let falhas = 0;
    for (;;) {
        const acesso = await token(conf);
        await aguardarVez(conf.conta || String(conf.id));
        let resposta;
        try {
            resposta = await fetch(url, {
                method: metodo, timeout: TEMPO_LIMITE_MS,
                headers: { Authorization: `Bearer ${acesso}`, Accept: 'application/json', 'Content-Type': 'application/json; charset=utf-8' },
                body: corpo === undefined ? undefined : JSON.stringify(corpo),
            });
        } catch (erro) {
            if (repetir && ++falhas <= 2) { await esperar(1000 * falhas); continue; }
            throw new ErroProJuris(`ProJuris indisponível (${erro.type === 'request-timeout' ? 'tempo esgotado' : (erro.code || erro.message)})`, 0);
        }
        if (resposta.status === 401 && !renovou) {
            renovou = true;
            await token(conf, { forcar: true });
            continue;
        }
        if (resposta.status === 429 && tentativas429 < TENTATIVAS_429) {
            tentativas429 += 1;
            const segundos = Math.min(60, Math.max(1, Number(resposta.headers.get('retry-after')) || 1));
            await esperar(segundos * 1000);
            continue;
        }
        const dados = await lerCorpo(resposta);
        if (resposta.ok) return dados;
        if (resposta.status >= 500 && repetir && ++falhas <= 2) { await esperar(1000 * falhas); continue; }
        throw new ErroProJuris(mensagemDeErro(resposta.status, dados), resposta.status, dados);
    }
}

/**
 * Todas as páginas de uma consulta paginada (POST com filtro ou GET). Devolve a lista juntando `chave` de cada página.
 * Para no fim ou em `maximo` itens.
 */
async function paginar(conf, caminho, { metodo = 'POST', corpo = {}, chave, query = {}, maximo = Infinity, aoReceber } = {}) {
    const itens = [];
    for (let pagina = 0; ; pagina += 1) {
        const dados = await chamar(conf, caminho, {
            metodo, corpo: metodo === 'GET' ? undefined : corpo, repetirEmFalha: true,
            query: { ...query, pagina, 'quan-registros': POR_PAGINA },
        });
        const lista = (dados && Array.isArray(dados[chave])) ? dados[chave] : [];
        if (aoReceber) await aoReceber(lista, pagina);
        else itens.push(...lista);
        if (lista.length < POR_PAGINA || itens.length >= maximo) break;
    }
    return itens;
}

module.exports = {
    ErroProJuris, URL_API_PADRAO, URL_AUTH_PADRAO, POR_PAGINA,
    urlApi, urlAuth, chamadaPermitida, linhaDaEmpresa, configuracao, empresasAtivas, acessoCompleto, montarConfiguracao,
    token, chamar, paginar,
    _interno: { janelas, renovando },
};
