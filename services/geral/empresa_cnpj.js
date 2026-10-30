const fetch = require('node-fetch');

/*
 * Localiza o banco de uma empresa pelo CNPJ (login do SAX Web com várias empresas numa só API).
 *
 * A Xkey (XKEY_EMPRESA_URL, POST { cnpj }) devolve o prefixo do banco, o IP do servidor e o token_api.
 * Com DB_LOCAL_* no .env toda empresa conecta nesse servidor (desenvolvimento); senão as credenciais de cada
 * servidor vêm de DB_SERVIDOR_<n>_IP, _HOST, _PORT, _USER, _PASSWORD.
 * EMPRESAS_FIXAS ("cnpj=prefixo@ip;...") atende empresas sem cadastro na Xkey, como as de desenvolvimento.
 */

const URL_PADRAO = 'https://app.xkeysti.com.br/v2/saxweb_app/banco';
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

function servidores() {
    const lista = [];
    for (let n = 1; process.env[`DB_SERVIDOR_${n}_IP`] !== undefined; n++) {
        const ip = String(process.env[`DB_SERVIDOR_${n}_IP`]).trim();
        if (!ip) continue;
        lista.push({
            ip,
            host: process.env[`DB_SERVIDOR_${n}_HOST`] || ip,
            port: process.env[`DB_SERVIDOR_${n}_PORT`] || 3306,
            user: process.env[`DB_SERVIDOR_${n}_USER`],
            password: process.env[`DB_SERVIDOR_${n}_PASSWORD`],
        });
    }
    return lista;
}

// Acesso local (DB_LOCAL_*): quando configurado, toda empresa conecta nele, antes de qualquer outro servidor
// (o prefixo continua vindo da Xkey; o IP de produção é ignorado). Para desenvolvimento e homologação.
function servidorLocal() {
    if (!process.env.DB_LOCAL_HOST) return null;
    return {
        host: process.env.DB_LOCAL_HOST,
        port: process.env.DB_LOCAL_PORT || 3306,
        user: process.env.DB_LOCAL_USER,
        password: process.env.DB_LOCAL_PASSWORD,
    };
}

// Credenciais do servidor de banco da empresa (a empresa padrão usa DB_HOST/DB_USER do .env ou o acesso local)
function servidorDaEmpresa(empresa) {
    const local = servidorLocal();
    if (empresa.padrao) {
        return {
            host: process.env.DB_HOST || (local && local.host),
            port: process.env.DB_PORT || (local && local.port),
            user: process.env.DB_USER || (local && local.user),
            password: process.env.DB_PASSWORD !== undefined ? process.env.DB_PASSWORD : (local && local.password),
        };
    }
    if (local) return local;
    const servidor = servidores().find((s) => s.ip === empresa.ip || s.host === empresa.ip);
    if (!servidor) {
        throw new ErroEmpresa(`O servidor de banco ${empresa.ip} da empresa não está configurado na API. Entre em contato com o suporte.`, 503);
    }
    return servidor;
}

function empresasFixas() {
    const mapa = new Map();
    String(process.env.EMPRESAS_FIXAS || '').split(';').forEach((item) => {
        const [cnpj, destino] = item.split('=');
        if (!cnpj || !destino) return;
        const [prefixo, ip] = destino.split('@');
        mapa.set(normalizarCnpj(cnpj), { prefixo: (prefixo || '').trim(), ip: (ip || '').trim() });
    });
    return mapa;
}

// A resposta da Xkey traz unidade, prefixo_banco, ip e token_api (aceita também os dados dentro de "dados"/"data" ou numa lista)
function lerResposta(json) {
    let dados = json && (json.dados || json.data || json.empresa || json);
    if (Array.isArray(dados)) dados = dados[0];
    if (!dados || json.erro === true) return null;
    const prefixo = dados.prefixo_banco || dados.prefixo || dados.PREFIXO_BANCO || dados.banco;
    const ip = dados.ip || dados.IP || dados.ip_banco || dados.host;
    if (!prefixo || !ip) return null;
    const token = dados.token_api || dados.token_api_sax || dados.token || null;
    return {
        prefixo: String(prefixo).trim(),
        ip: String(ip).trim(),
        nome: dados.unidade || dados.nome || dados.razao_social || dados.fantasia || null,
        tokenApi: token ? String(token).trim() : null,
    };
}

async function consultarXkey(cnpj) {
    let resposta;
    try {
        resposta = await fetch(process.env.XKEY_EMPRESA_URL || URL_PADRAO, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ cnpj }),
            timeout: 10000,
        });
    } catch (erro) {
        console.error('[Empresa] Falha ao consultar a Xkey:', erro.message);
        throw new ErroEmpresa('Não foi possível consultar a empresa agora. Tente novamente em instantes.', 503);
    }
    let json = null;
    try { json = await resposta.json(); } catch (e) { /* resposta sem JSON */ }
    if (resposta.status === 404 || (json && json.erro === true)) return null;
    if (!resposta.ok) {
        throw new ErroEmpresa('Não foi possível consultar a empresa agora. Tente novamente em instantes.', 503);
    }
    return lerResposta(json);
}

/**
 * Empresa do CNPJ: { cnpj, prefixo, ip, nome, tokenApi }. Erros com status 422 (CNPJ inválido),
 * 404 (não cadastrado) ou 503 (Xkey fora do ar / servidor de banco não configurado).
 * O tokenApi (token-api-sax da empresa) fica só na API: não vai para o JWT nem para o navegador.
 */
async function localizar(valor) {
    const cnpj = normalizarCnpj(valor);
    if (!cnpjValido(cnpj)) throw new ErroEmpresa('CNPJ inválido.', 422);

    const guardado = cache.get(cnpj);
    if (guardado && guardado.expira > Date.now()) {
        if (guardado.erro) throw guardado.erro;
        return guardado.empresa;
    }

    try {
        const dados = empresasFixas().get(cnpj) || await consultarXkey(cnpj);
        if (!dados) {
            throw new ErroEmpresa('Empresa não encontrada. Confira o CNPJ ou entre em contato com o suporte.', 404);
        }
        if (!prefixoValido(dados.prefixo)) {
            throw new ErroEmpresa('O cadastro do banco desta empresa está incompleto. Entre em contato com o suporte.', 503);
        }
        const empresa = { cnpj, prefixo: dados.prefixo, ip: dados.ip, nome: dados.nome || null, tokenApi: dados.tokenApi || null };
        servidorDaEmpresa(empresa);
        cache.set(cnpj, { empresa, expira: Date.now() + CACHE_MS });
        return empresa;
    } catch (erro) {
        if (erro.status === 404) cache.set(cnpj, { erro, expira: Date.now() + CACHE_NEGATIVO_MS });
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

module.exports = { ErroEmpresa, localizar, tokenApi, cnpjValido, normalizarCnpj, prefixoValido, servidorDaEmpresa, servidores };
