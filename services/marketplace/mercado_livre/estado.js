const crypto = require('crypto');
const cripto = require('./cripto');

/*
 * Conciliação marketplace — "state" do OAuth do Mercado Livre.
 *
 * A URL de retorno é uma só (fixa, HTTPS, cadastrada na aplicação da Xkey), então o que varia vai no state, que o
 * Mercado Livre devolve sem conferir: a API confere. Formato: <dados em base64url>.<assinatura HMAC-SHA256>
 *
 *   dados = { v: 1, c: CNPJ do login, e: empresa (filial), u: usuário, i: instalação, a: apelido,
 *             r: endereço da tela para voltar, n: aleatório, t: emitido em (s) }
 *
 * - validade de 15 minutos (o código de autorização dura menos que isso);
 * - a assinatura usa uma chave derivada da MARKETPLACE_CHAVE_CRIPTOGRAFIA (nunca a mesma da criptografia);
 * - o PKCE (S256) não precisa ser guardado: o code_verifier é derivado do próprio state assinado (HMAC do "n"),
 *   então só quem emitiu o state consegue trocar o código pelo token.
 */

const VALIDADE_S = 15 * 60;
const VERSAO = 1;

class ErroEstado extends Error {}

const b64u = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const deB64u = (t) => Buffer.from(String(t).replace(/-/g, '+').replace(/_/g, '/'), 'base64');

function assinatura(dados, env) {
    return b64u(crypto.createHmac('sha256', cripto.chaveDerivada('oauth-state', env)).update(dados).digest());
}

/**
 * Cria o state. dados: { cnpj, empresaId, usuarioId, instalacao, apelido, retorno }. agora em ms (testes).
 */
function criar({ cnpj, empresaId, usuarioId, instalacao, apelido = '', retorno = '' }, { agora = Date.now(), env = process.env } = {}) {
    if (!cnpj || !empresaId || !usuarioId || !instalacao) throw new ErroEstado('Dados incompletos para iniciar a conexão.');
    const payload = {
        v: VERSAO,
        c: String(cnpj),
        e: Number(empresaId),
        u: Number(usuarioId),
        i: String(instalacao),
        a: String(apelido || '').slice(0, 60),
        r: String(retorno || '').slice(0, 300),
        n: b64u(crypto.randomBytes(16)),
        t: Math.floor(agora / 1000),
    };
    const dados = b64u(Buffer.from(JSON.stringify(payload), 'utf8'));
    return `${dados}.${assinatura(dados, env)}`;
}

/** Lê o state sem conferir a assinatura (só para saber a instalação e encaminhar o retorno). */
function lerSemConferir(state) {
    const [dados] = String(state || '').split('.');
    try {
        const p = JSON.parse(deB64u(dados).toString('utf8'));
        return p && typeof p === 'object' ? p : null;
    } catch (e) {
        return null;
    }
}

/** Confere assinatura, versão e validade; devolve os dados ou lança ErroEstado. */
function conferir(state, { agora = Date.now(), env = process.env } = {}) {
    const partes = String(state || '').split('.');
    if (partes.length !== 2 || !partes[0] || !partes[1]) throw new ErroEstado('Retorno da autorização inválido.');
    const esperada = Buffer.from(assinatura(partes[0], env));
    const recebida = Buffer.from(partes[1]);
    if (esperada.length !== recebida.length || !crypto.timingSafeEqual(esperada, recebida)) {
        throw new ErroEstado('Retorno da autorização não foi emitido por esta instalação.');
    }
    const p = lerSemConferir(state);
    if (!p || p.v !== VERSAO) throw new ErroEstado('Retorno da autorização em formato desconhecido.');
    const idade = Math.floor(agora / 1000) - Number(p.t);
    if (!(idade >= -60 && idade <= VALIDADE_S)) throw new ErroEstado('A autorização demorou demais: comece a conexão de novo.');
    return {
        cnpj: p.c, empresaId: p.e, usuarioId: p.u, instalacao: p.i, apelido: p.a || '', retorno: p.r || '', nonce: p.n, emitidoEm: p.t,
    };
}

/** code_verifier do PKCE (43 caracteres) derivado do state. */
function verificadorPkce(nonce, env = process.env) {
    return b64u(crypto.createHmac('sha256', cripto.chaveDerivada('oauth-pkce', env)).update(String(nonce)).digest());
}

/** code_challenge S256 do verificador. */
function desafioPkce(verificador) {
    return b64u(crypto.createHash('sha256').update(verificador).digest());
}

module.exports = { criar, conferir, lerSemConferir, verificadorPkce, desafioPkce, ErroEstado, VALIDADE_S };
