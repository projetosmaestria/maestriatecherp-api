const crypto = require('crypto');

/*
 * Conciliação marketplace — criptografia dos acessos (access e refresh token) guardados em marketplace_conta.
 *
 * AES-256-GCM (exigência do Mercado Livre: tokens criptografados em repouso, chave fora do banco). A chave vem de
 * MARKETPLACE_CHAVE_CRIPTOGRAFIA (32 bytes: base64 ou 64 caracteres hexadecimais). Formato gravado:
 *
 *     v1.<id da chave>.<iv>.<tag>.<dados>       (base64url; id = 8 primeiros hexadecimais do SHA-256 da chave)
 *
 * O id permite trocar a chave: o que foi gravado com a anterior (MARKETPLACE_CHAVE_ANTERIOR) ainda é lido, e a
 * próxima renovação do token já grava com a nova. O "contexto" (ex.: MERCADO_LIVRE:<user_id>) entra como dado
 * autenticado (AAD): um valor copiado para outra conta não abre.
 */

const ALGORITMO = 'aes-256-gcm';
const VERSAO = 'v1';

class ErroChave extends Error {}

function interpretarChave(valor) {
    const t = String(valor ?? '').trim();
    if (!t) return null;
    let buf = null;
    if (/^[0-9a-f]{64}$/i.test(t)) buf = Buffer.from(t, 'hex');
    else {
        try { buf = Buffer.from(t.replace(/-/g, '+').replace(/_/g, '/'), 'base64'); } catch (e) { buf = null; }
    }
    if (!buf || buf.length !== 32) throw new ErroChave('MARKETPLACE_CHAVE_CRIPTOGRAFIA inválida: use 32 bytes em base64 ou 64 caracteres hexadecimais.');
    return buf;
}

const idDaChave = (buf) => crypto.createHash('sha256').update(buf).digest('hex').slice(0, 8);

/** Chaves configuradas: { atual: { id, chave }, todas: Map(id → chave) }. */
function chaves(env = process.env) {
    const atual = interpretarChave(env.MARKETPLACE_CHAVE_CRIPTOGRAFIA);
    if (!atual) throw new ErroChave('A chave de criptografia da conciliação marketplace (MARKETPLACE_CHAVE_CRIPTOGRAFIA) não está configurada no servidor da API.');
    const todas = new Map([[idDaChave(atual), atual]]);
    const anterior = interpretarChave(env.MARKETPLACE_CHAVE_ANTERIOR);
    if (anterior) todas.set(idDaChave(anterior), anterior);
    return { atual: { id: idDaChave(atual), chave: atual }, todas };
}

const b64u = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const deB64u = (t) => Buffer.from(String(t).replace(/-/g, '+').replace(/_/g, '/'), 'base64');

/** Cifra um texto. contexto: texto ligado ao registro (AAD). */
function cifrar(texto, contexto = '', env = process.env) {
    if (texto === null || texto === undefined || texto === '') return null;
    const { atual } = chaves(env);
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv(ALGORITMO, atual.chave, iv);
    c.setAAD(Buffer.from(String(contexto), 'utf8'));
    const dados = Buffer.concat([c.update(String(texto), 'utf8'), c.final()]);
    return [VERSAO, atual.id, b64u(iv), b64u(c.getAuthTag()), b64u(dados)].join('.');
}

/** Decifra; erro (ErroChave) se a chave não é a mesma, o contexto não confere ou o valor foi alterado. */
function decifrar(valor, contexto = '', env = process.env) {
    if (valor === null || valor === undefined || valor === '') return null;
    const partes = String(valor).split('.');
    if (partes.length !== 5 || partes[0] !== VERSAO) throw new ErroChave('Acesso gravado em formato desconhecido.');
    const [, id, iv, tag, dados] = partes;
    const chave = chaves(env).todas.get(id);
    if (!chave) throw new ErroChave('O acesso foi gravado com outra chave de criptografia: conecte a conta de novo.');
    try {
        const d = crypto.createDecipheriv(ALGORITMO, chave, deB64u(iv));
        d.setAAD(Buffer.from(String(contexto), 'utf8'));
        d.setAuthTag(deB64u(tag));
        return Buffer.concat([d.update(deB64u(dados)), d.final()]).toString('utf8');
    } catch (e) {
        throw new ErroChave('Não foi possível ler o acesso gravado (chave ou conta não conferem): conecte a conta de novo.');
    }
}

/** true quando o valor gravado usa uma chave que não é a atual (deve ser regravado). */
function precisaRecifrar(valor, env = process.env) {
    if (!valor) return false;
    const partes = String(valor).split('.');
    return partes.length === 5 && partes[1] !== chaves(env).atual.id;
}

/** Chave derivada para outro uso (ex.: assinatura do state), sem reutilizar a de criptografia. */
function chaveDerivada(finalidade, env = process.env) {
    const { atual } = chaves(env);
    return crypto.createHmac('sha256', atual.chave).update(`saxweb-marketplace:${finalidade}`).digest();
}

module.exports = { cifrar, decifrar, precisaRecifrar, chaveDerivada, chaves, ErroChave };
