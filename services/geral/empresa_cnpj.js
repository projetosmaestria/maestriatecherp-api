const fetch = require('node-fetch');
const servidorTeste = require('./empresa_servidor_teste');

/*
 * Localiza o banco de uma empresa pelo CNPJ (login do SAX Web com várias empresas numa só API).
 *
 * A Xkey (XKEY_EMPRESA_URL, POST { cnpj }) devolve o prefixo do banco, o IP do servidor e o token_api;
 * a API conecta nesse IP com o usuário e a senha do .env (DB_USER/DB_PASSWORD), iguais para todos.
 * EMPRESAS_FIXAS ("cnpj=prefixo@ip;...") atende empresas sem cadastro na Xkey (ou com a Xkey fora do ar);
 * a Xkey tem prioridade, para não esconder o url_node de cliente com servidor próprio.
 */

const URL_PADRAO = 'https://app.maestriatech.com.br/maestriaerp_app/banco';
const CACHE_MS = 10 * 60 * 1000;
const CACHE_NEGATIVO_MS = 60 * 1000;
const cache = new Map();

class ErroEmpresa extends Error {
    constructor(mensagem, status) {
        super(mensagem);
        this.status = status;
    }
}

// Aceita o CNPJ alfanumérico (letras nas 12 primeiras posições, a partir de julho/2026)
const normalizarCnpj = (valor) => String(valor || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

function cnpjValido(cnpj) {
    if (!/^[A-Z0-9]{12}\d{2}$/.test(cnpj) || /^(\d)\1{13}$/.test(cnpj)) return false;
    const digito = (base) => {
        let soma = 0;
        let peso = base.length - 7;
        for (const c of base) {
            soma += (c.charCodeAt(0) - 48) * peso--;
            if (peso < 2) peso = 9;
        }
        const resto = soma % 11;
        return resto < 2 ? 0 : 11 - resto;
    };
    const d1 = digito(cnpj.slice(0, 12));
    const d2 = digito(cnpj.slice(0, 12) + d1);
    return cnpj.endsWith(`${d1}${d2}`);
}

// O prefixo entra no SQL (`${prefixo}_publico.tabela`): só letras, números e _
const prefixoValido = (prefixo) => /^[A-Za-z0-9_]{1,40}$/.test(prefixo || '');

/*
 * Servidor de banco da empresa: o IP que a Xkey devolve, com o usuário e a senha comuns a todos os
 * servidores (DB_USER/DB_PASSWORD, porta DB_PORT ou 3306). Com DB_LOCAL_HOST (desenvolvimento) toda
 * empresa conecta nesse servidor no lugar do IP da Xkey. A empresa padrão (banco único, legado) usa DB_HOST.
 */
function servidorDaEmpresa(empresa) {
    const servidor = {
        port: process.env.DB_PORT || 3306,
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
    };
    if (empresa.padrao) return { ...servidor, host: process.env.DB_HOST || process.env.DB_LOCAL_HOST };
    if (process.env.DB_LOCAL_HOST) return { ...servidor, host: process.env.DB_LOCAL_HOST };
    if (!empresa.ip) {
        throw new ErroEmpresa('O cadastro do banco desta empresa está incompleto. Entre em contato com o suporte.', 503);
    }
    return { ...servidor, host: empresa.ip };
}

function empresasFixas() {
    const mapa = new Map();
    String(process.env.EMPRESAS_FIXAS || '').split(';').forEach((item) => {
        const [cnpj, destino] = item.split('=');
        if (!cnpj || !destino) return;
        const [prefixo, ip] = destino.split('@');
        mapa.set(normalizarCnpj(cnpj), { prefixo: (prefixo || '').trim(), ip: (ip || '').trim(), fixa: true });
    });
    return mapa;
}

// URL da API própria do cliente (url_node), só http(s), sem a barra final
function lerUrlApi(valor) {
    const url = String(valor || '').trim().replace(/\/+$/, '');
    return /^https?:\/\/[^\s/]+/i.test(url) ? url : null;
}

/*
 * Esta API é o servidor próprio de um cliente: URL_NODE_PROPRIA lista (separadas por ";") as URLs com que ela
 * está cadastrada como url_node na Xkey. Aí o url_node dessas URLs não manda o front para outra API: a empresa
 * é atendida aqui, no banco do prefixo e do IP da Xkey (várias empresas do cliente no mesmo servidor).
 */
const urlsProprias = () => String(process.env.URL_NODE_PROPRIA || '').split(';')
    .map(lerUrlApi).filter(Boolean).map((url) => url.toLowerCase());

/*
 * Módulos contratados à parte liberados ao cliente no cadastro da Xkey (habilitação do SAX Web): lista de nomes
 * (["Exemplo"]) ou de objetos ({ nome | chave, status }); status "L" (liberado), "S" ou vazio vale, "B"/"C"/"N" não.
 * Devolve as chaves em minúsculas (utils/modulos_cliente.js chaveModulo) ou null quando a Xkey não informou.
 */
function lerModulos(valor) {
    if (!Array.isArray(valor)) return null;
    const { chaveModulo } = require('../../utils/modulos_cliente');
    const nomes = valor.map((m) => {
        if (m && typeof m === 'object') {
            const status = String(m.status ?? 'L').trim().toUpperCase();
            return ['L', 'S', 'T', 'TRUE', ''].includes(status) ? chaveModulo(m.chave || m.nome) : '';
        }
        return chaveModulo(m);
    }).filter(Boolean);
    return [...new Set(nomes)];
}

// A resposta da Xkey traz unidade, prefixo_banco, ip, token_api, os módulos liberados e, para clientes com servidor
// próprio, url_node (aceita também os dados dentro de "dados"/"data" ou numa lista)
function lerResposta(json) {
    let dados = json && (json.dados || json.data || json.empresa || json);
    if (Array.isArray(dados)) dados = dados[0];
    if (!dados || json.erro === true) return null;
    const prefixo = dados.prefixo_banco || dados.prefixo || dados.PREFIXO_BANCO || dados.banco;
    // "0" (cliente com servidor próprio) vale como sem IP: sem url_node, o cadastro está incompleto
    const ip = String(dados.ip || dados.IP || dados.ip_banco || dados.host || '').trim();
    const urlApi = lerUrlApi(dados.url_node || dados.url_api);
    if (!prefixo) return null;
    const token = dados.token_api || dados.token_api_sax || dados.token || null;
    return {
        prefixo: String(prefixo).trim(),
        ip: ip && !/^0(\.0\.0\.0)?$/.test(ip) ? ip : null,
        nome: dados.unidade || dados.nome || dados.razao_social || dados.fantasia || null,
        tokenApi: token ? String(token).trim() : null,
        urlApi,
        modulos: lerModulos(dados.modulos),
    };
}

function urlBanco() {
    const direta = String(process.env.MAESTRIA_EMPRESA_URL || '').trim();
    if (direta) return direta;
    const legada = String(process.env.XKEY_EMPRESA_URL || '').trim();
    if (legada && !/xkeysti\.com\.br|\/saxweb_app\b/i.test(legada)) return legada;
    return URL_PADRAO;
}

async function consultarXkey(cnpj) {
    const url = urlBanco();
    console.info(`[Empresa] Consultando CNPJ ${cnpj} em ${url}`);
    let resposta;
    try {
        resposta = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ cnpj }),
            timeout: 10000,
        });
    } catch (erro) {
        console.error(`[Empresa] Falha ao consultar ${url} (CNPJ ${cnpj}):`, erro.code || '', erro.message);
        throw new ErroEmpresa('Não foi possível consultar a empresa agora. Tente novamente em instantes.', 503);
    }
    let json = null;
    try { json = await resposta.json(); } catch (e) { /* resposta sem JSON */ }
    if (resposta.status === 404) {
        console.warn(`[Empresa] CNPJ ${cnpj}: HTTP 404 em ${url}${json && json.msg ? ` (${json.msg})` : ''}`);
        return null;
    }
    // 429 (muitas consultas) e outros erros não são "empresa não encontrada"
    if (!resposta.ok || (json && json.erro === true)) {
        console.error(`[Empresa] Erro em ${url} (CNPJ ${cnpj}): HTTP ${resposta.status}${json && json.msg ? ` (${json.msg})` : ''}`);
        const limite = resposta.status === 429;
        throw new ErroEmpresa(limite
            ? 'Muitas consultas em pouco tempo. Aguarde alguns instantes e tente novamente.'
            : 'Não foi possível consultar a empresa agora. Tente novamente em instantes.', 503);
    }
    const dados = lerResposta(json);
    console.info(`[Empresa] CNPJ ${cnpj}: prefixo=${dados && dados.prefixo}, ip=${dados && dados.ip}, urlApi=${dados && dados.urlApi ? dados.urlApi : 'nenhuma'}`);
    return dados;
}

/*
 * A Xkey vem primeiro: é ela que diz se o cliente tem servidor próprio (url_node). EMPRESAS_FIXAS só vale
 * para CNPJ sem cadastro na Xkey ou com a Xkey fora do ar (uma entrada fixa não esconde o url_node).
 */
async function consultarEmpresa(cnpj) {
    const fixa = empresasFixas().get(cnpj);
    // Desenvolvimento (DB_LOCAL_HOST): o CNPJ listado em EMPRESAS_FIXAS vale sem consultar a Xkey. Cliente com servidor
    // próprio vem de lá com prefixo "0" (banco que não existe no servidor de teste); a entrada fixa aponta o banco de teste
    if (fixa && process.env.DB_LOCAL_HOST) return fixa;
    if (process.env.DB_LOCAL_HOST) return consultarNoServidorDeTeste(cnpj);
    try {
        return (await consultarXkey(cnpj)) || fixa || null;
    } catch (erro) {
        if (fixa) return fixa;
        throw erro;
    }
}

/*
 * Desenvolvimento (DB_LOCAL_HOST): a Xkey dá o nome, o token e os módulos; o prefixo vale se o banco existir no
 * servidor de teste, senão a empresa é procurada pelo CNPJ nas filiais dos bancos de lá
 * (services/geral/empresa_servidor_teste.js). A Xkey fora do ar ou recusando (muitas consultas, empresa sem
 * prefixo/IP) não impede o login no servidor de teste.
 */
async function consultarNoServidorDeTeste(cnpj) {
    let dados = null;
    try {
        dados = await consultarXkey(cnpj);
    } catch (erro) {
        console.warn(`[Empresa] MaestriaTech não respondeu o CNPJ ${cnpj} (${erro.message}); procurando no servidor de teste`);
    }
    const prefixo = await servidorTeste.localizarPrefixo(cnpj, dados && dados.prefixo);
    if (!prefixo) {
        if (!dados) return null;
        throw new ErroEmpresa(`O banco "${dados.prefixo}" desta empresa não existe no servidor de teste (${process.env.DB_LOCAL_HOST}) e o CNPJ não está nas filiais de nenhum banco dele.`, 404);
    }
    if (dados && prefixo === dados.prefixo) return dados;
    console.info(`[Empresa] Servidor de teste: CNPJ ${cnpj} no banco ${prefixo} (MaestriaTech: ${dados ? dados.prefixo : 'sem cadastro'})`);
    return { ...(dados || {}), prefixo, ip: null, urlApi: null };
}

/**
 * Empresa do CNPJ: { cnpj, prefixo, ip, nome, tokenApi, urlApi, modulos }. Erros com status 422 (CNPJ inválido),
 * 404 (não cadastrado) ou 503 (Xkey fora do ar / servidor de banco não configurado).
 * O tokenApi (token-api-sax da empresa) fica só na API: não vai para o JWT nem para o navegador.
 * { atualizar: true } consulta a Xkey de novo, sem o cache (login: o url_node pode ter acabado de mudar);
 * com a Xkey fora do ar, vale o que estava guardado.
 */
async function localizar(valor, { atualizar = false } = {}) {
    const cnpj = normalizarCnpj(valor);
    if (!cnpjValido(cnpj)) throw new ErroEmpresa('CNPJ inválido.', 422);

    const guardado = cache.get(cnpj);
    if (!atualizar && guardado && guardado.expira > Date.now()) {
        if (guardado.erro) throw guardado.erro;
        return guardado.empresa;
    }

    try {
        const dados = await consultarEmpresa(cnpj);
        if (!dados) {
            throw new ErroEmpresa('Empresa não encontrada. Confira o CNPJ ou entre em contato com o suporte.', 404);
        }
        if (!prefixoValido(dados.prefixo)) {
            throw new ErroEmpresa('O cadastro do banco desta empresa está incompleto. Entre em contato com o suporte.', 503);
        }
        // Servidor próprio do cliente (URL_NODE_PROPRIA): só atende as empresas cujo url_node é esta API
        // (ou as de EMPRESAS_FIXAS deste servidor); as demais ficam de fora, mesmo existindo na Xkey
        const proprias = urlsProprias();
        if (proprias.length && !dados.fixa && !(dados.urlApi && proprias.includes(dados.urlApi.toLowerCase()))) {
            throw new ErroEmpresa('Esta empresa não é atendida por este servidor.', 403);
        }
        // Desenvolvimento (DB_LOCAL_HOST): o url_node é ignorado e a empresa é atendida por esta API, no servidor
        // de teste, em vez de mandar o front local para a API de produção do cliente
        const urlApi = process.env.DB_LOCAL_HOST || proprias.length ? null : (dados.urlApi || null);
        // modulos: os contratados à parte (licença, utils/modulos_cliente.js); guardados com a empresa, como o resto
        const empresa = { cnpj, prefixo: dados.prefixo, ip: dados.ip, nome: dados.nome || null, tokenApi: dados.tokenApi || null, urlApi, modulos: dados.modulos || null };
        // Cliente com API própria (url_node): o front conecta nela; esta API não usa o banco dele.
        // No servidor próprio, o IP da Xkey é obrigatório (é o servidor de banco das empresas do cliente)
        if (!empresa.urlApi) servidorDaEmpresa(empresa);
        // Sem IP (servidor próprio ainda com IP 0 na Xkey) fica pouco no cache: a correção do cadastro vale logo.
        // No servidor de teste (DB_LOCAL_HOST) o IP da Xkey não é usado
        cache.set(cnpj, { empresa, expira: Date.now() + (empresa.ip || process.env.DB_LOCAL_HOST ? CACHE_MS : CACHE_NEGATIVO_MS) });
        return empresa;
    } catch (erro) {
        if (erro.status === 404 || erro.status === 403) cache.set(cnpj, { erro, expira: Date.now() + CACHE_NEGATIVO_MS });
        // Xkey fora do ar: quem já estava em uso continua com os últimos dados, em vez de parar
        if (erro.status === 503 && guardado && guardado.empresa) {
            guardado.expira = Date.now() + CACHE_NEGATIVO_MS;
            return guardado.empresa;
        }
        throw erro;
    }
}

/** token-api-sax da empresa cadastrado na Xkey (null se não houver) */
async function tokenApi(cnpj) {
    return (await localizar(cnpj)).tokenApi || null;
}

module.exports = { ErroEmpresa, localizar, tokenApi, cnpjValido, normalizarCnpj, prefixoValido, servidorDaEmpresa, lerResposta };
