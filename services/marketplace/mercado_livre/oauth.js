const http = require('./http');
const config = require('./config');
const estado = require('./estado');

/*
 * Conciliação marketplace — OAuth do Mercado Livre (authorization code + PKCE S256 + refresh token).
 *
 *   const { url, state } = oauth.urlAutorizacao({ cnpj, empresaId, usuarioId, apelido, retorno })
 *   const token = await oauth.trocarCodigo(code, dadosDoState)     // { acesso, renovacao, expiraEm, escopos, usuarioExternoId }
 *   const novo  = await oauth.renovar(refreshToken)                 // o refresh token é de uso único: grave o novo
 *   oauth.precisaRenovar(expiraEm)                                  // faltam menos de 10 minutos?
 *
 * Fatos da documentação (docs/conciliacao_marketplace/02_api_mercado_pago_livre.md, seção 4): access token de
 * 6 horas; refresh token de uso único (só o último vale); a URL de retorno é fixa e idêntica à cadastrada; o
 * state não é conferido pelo Mercado Livre; quem autoriza precisa ser o administrador da conta.
 */

const MARGEM_RENOVACAO_MS = 10 * 60 * 1000;

class ErroOAuth extends Error {
    constructor(mensagem, { status = 400, codigo = '', reautorizar = false } = {}) {
        super(mensagem);
        this.status = status;
        this.codigo = codigo;
        this.reautorizar = reautorizar;
    }
}

function exigirConfiguracao(env) {
    const faltam = config.pendencias(env);
    if (faltam.length) {
        throw new ErroOAuth(`A conexão com o Mercado Livre ainda não está configurada no servidor da API (falta: ${faltam.join(', ')}). Avise o suporte da Xkey.`, { status: 503 });
    }
    return config.ler(env);
}

/** URL para o navegador do usuário autorizar a conta. */
function urlAutorizacao({ cnpj, empresaId, usuarioId, apelido = '', retorno = '' }, { agora = Date.now(), env = process.env } = {}) {
    const c = exigirConfiguracao(env);
    const state = estado.criar({ cnpj, empresaId, usuarioId, instalacao: c.instalacao, apelido, retorno }, { agora, env });
    const { nonce } = estado.conferir(state, { agora, env });
    const parametros = new URLSearchParams({
        response_type: 'code',
        client_id: c.clientId,
        redirect_uri: c.redirectUri,
        state,
        code_challenge: estado.desafioPkce(estado.verificadorPkce(nonce, env)),
        code_challenge_method: 'S256',
    });
    return { url: `${c.authUrl}?${parametros.toString()}`, state };
}

/** Resposta do /oauth/token → dados a gravar (os tokens ainda em texto: quem grava criptografa). */
function normalizarToken(resposta, agora = Date.now()) {
    const r = resposta || {};
    if (!r.access_token) throw new ErroOAuth('O Mercado Livre não devolveu o acesso.', { status: 502 });
    const segundos = Number(r.expires_in) > 0 ? Number(r.expires_in) : 6 * 3600;
    return {
        acesso: String(r.access_token),
        renovacao: r.refresh_token ? String(r.refresh_token) : '',
        expiraEm: new Date(agora + segundos * 1000),
        escopos: String(r.scope || '').slice(0, 255),
        usuarioExternoId: r.user_id !== undefined && r.user_id !== null ? String(r.user_id) : '',
    };
}

/** Erro do /oauth/token em mensagem para o usuário; invalid_grant = autorizar de novo. */
function erroDoToken(erro, acao) {
    const codigo = erro && erro.codigo ? erro.codigo : '';
    if (codigo === 'invalid_grant' || codigo === 'invalid_token') {
        return new ErroOAuth(`O Mercado Livre recusou ${acao}: a autorização expirou ou foi revogada. Conecte a conta de novo.`, { status: 409, codigo, reautorizar: true });
    }
    if (codigo === 'invalid_operator_user_id') {
        return new ErroOAuth('Quem autoriza precisa ser o administrador da conta do Mercado Livre (não um operador ou colaborador).', { status: 409, codigo, reautorizar: true });
    }
    if (codigo === 'invalid_client' || codigo === 'unauthorized_client') {
        return new ErroOAuth('A aplicação da MaestriaTech no Mercado Livre foi recusada (client id ou secret). Avise o suporte da Xkey.', { status: 503, codigo });
    }
    return new ErroOAuth(`Não foi possível ${acao} no Mercado Livre${erro && erro.status ? ` (${erro.status})` : ''}. Tente de novo em alguns minutos.`, { status: 502, codigo });
}

async function chamarToken(form, acao, env) {
    const c = exigirConfiguracao(env);
    try {
        const { dados } = await http.requisitar({
            metodo: 'POST', url: `${c.apiMercadoLivre}/oauth/token`, form: { client_id: c.clientId, client_secret: c.clientSecret, ...form },
            tentativas: form.grant_type === 'refresh_token' ? 1 : 2, // refresh de uso único: nunca repetir às cegas
        });
        return dados;
    } catch (erro) {
        throw erro instanceof http.ErroMarketplace ? erroDoToken(erro, acao) : erro;
    }
}

/** Troca o código do retorno pelo token. dadosState: o que estado.conferir() devolveu. */
async function trocarCodigo(code, dadosState, { agora = Date.now(), env = process.env } = {}) {
    if (!code) throw new ErroOAuth('O retorno da autorização veio sem o código.');
    const c = exigirConfiguracao(env);
    const dados = await chamarToken({
        grant_type: 'authorization_code', code: String(code), redirect_uri: c.redirectUri,
        code_verifier: estado.verificadorPkce(dadosState.nonce, env),
    }, 'a autorização', env);
    const token = normalizarToken(dados, agora);
    if (!token.renovacao) throw new ErroOAuth('O Mercado Livre não devolveu a renovação do acesso (offline_access). Confira os escopos da aplicação.', { status: 502 });
    return token;
}

/** Renova o acesso. O refresh token usado deixa de valer: grave o novo na mesma transação (contas.js). */
async function renovar(refreshToken, { agora = Date.now(), env = process.env } = {}) {
    if (!refreshToken) throw new ErroOAuth('A conta não tem a renovação do acesso gravada. Conecte a conta de novo.', { status: 409, reautorizar: true });
    const dados = await chamarToken({ grant_type: 'refresh_token', refresh_token: String(refreshToken) }, 'a renovação do acesso', env);
    const token = normalizarToken(dados, agora);
    if (!token.renovacao) token.renovacao = String(refreshToken);
    return token;
}

/** true quando o acesso já venceu ou vence nos próximos minutos. */
function precisaRenovar(expiraEm, agora = Date.now(), margem = MARGEM_RENOVACAO_MS) {
    const d = expiraEm instanceof Date ? expiraEm : new Date(expiraEm);
    return isNaN(d) || d.getTime() - agora <= margem;
}

/** Dados da conta autorizada (id e apelido). */
async function usuarioAtual(acesso, { env = process.env } = {}) {
    const c = config.ler(env);
    const { dados } = await http.requisitar({ url: `${c.apiMercadoLivre}/users/me`, token: acesso });
    return { id: dados && dados.id !== undefined ? String(dados.id) : '', apelido: String((dados && dados.nickname) || '').slice(0, 100) };
}

module.exports = { urlAutorizacao, trocarCodigo, renovar, precisaRenovar, normalizarToken, usuarioAtual, ErroOAuth, MARGEM_RENOVACAO_MS };
