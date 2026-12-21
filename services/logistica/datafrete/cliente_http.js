const fetchPadrao = require('node-fetch');

/*
 * Datafrete — cliente HTTP (como o desktop, uIntegracaoDatafrete.pas):
 *   calcular(conf, corpo)    POST <URL da empresa>            simulação de frete (corpo com o token)
 *   enviarNota(conf, corpo)  POST <URL da empresa>/cotacao    nota fiscal da cotação escolhida (corpo com o token)
 *
 * Segurança:
 *   DATAFRETE_LIBERADO=S  libera chamadas a endereço que não seja local (127.0.0.1/localhost). Sem ela, nenhuma chamada
 *                         sai da máquina: a API de desenvolvimento e o demo usam o simulador (demo/datafrete_simulado.js).
 *   O token vai só no corpo, que nunca entra em mensagem de erro.
 * Tempo limite por chamada: DATAFRETE_TEMPO_LIMITE_MS (padrão 30 s). Não repete: a simulação é refeita pelo usuário e o
 * envio da nota fica na fila.
 */

const TEMPO_LIMITE_MS = Number(process.env.DATAFRETE_TEMPO_LIMITE_MS) || 30000;

class ErroDatafrete extends Error {
    constructor(mensagem, status = 0, extra = {}) {
        super(mensagem);
        this.status = status;
        Object.assign(this, extra);
    }
}

const enderecoLocal = (url) => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i.test(String(url || ''));
const chamadaPermitida = (url, env = process.env) => enderecoLocal(url) || env.DATAFRETE_LIBERADO === 'S';

/** Mensagem de erro sem o token (a Datafrete às vezes devolve o corpo recebido). */
function mascarar(textoErro, token) {
    let t = String(textoErro || '');
    if (token) t = t.split(token).join('***');
    return t.length > 500 ? `${t.slice(0, 500)}...` : t;
}

async function postar(conf, url, corpo, { fetch = fetchPadrao, env = process.env } = {}) {
    if (!/^https?:\/\/[^\s/]+/i.test(url)) throw new ErroDatafrete('URL da Datafrete não configurada ou inválida.', 0, { codigo: 'url' });
    if (!conf.token) throw new ErroDatafrete('O token da Datafrete não foi configurado.', 0, { codigo: 'token' });
    if (!chamadaPermitida(url, env)) {
        throw new ErroDatafrete('As chamadas à Datafrete não estão liberadas neste servidor (DATAFRETE_LIBERADO).', 503, { codigo: 'nao_liberado' });
    }
    const controle = new AbortController();
    const relogio = setTimeout(() => controle.abort(), TEMPO_LIMITE_MS);
    let resposta;
    let bruto = '';
    try {
        resposta = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json;charset=UTF-8' },
            body: JSON.stringify(corpo),
            signal: controle.signal,
        });
        bruto = await resposta.text();
    } catch (e) {
        const motivo = e && e.name === 'AbortError' ? `sem resposta em ${Math.round(TEMPO_LIMITE_MS / 1000)} s` : mascarar(e && e.message, conf.token);
        throw new ErroDatafrete(`Não foi possível falar com a Datafrete: ${motivo}.`, 0, { codigo: 'rede' });
    } finally {
        clearTimeout(relogio);
    }
    let json = null;
    try { json = bruto ? JSON.parse(bruto) : null; } catch (e) { json = null; }
    if (!resposta.ok) {
        const msg = (json && (json.mensagem || json.message || json.erro)) || bruto || `HTTP ${resposta.status}`;
        throw new ErroDatafrete(`A Datafrete recusou a chamada (HTTP ${resposta.status}): ${mascarar(typeof msg === 'string' ? msg : JSON.stringify(msg), conf.token)}`, resposta.status, { codigo: 'http' });
    }
    if (!json || typeof json !== 'object') throw new ErroDatafrete(`Resposta da Datafrete em formato inesperado: ${mascarar(bruto, conf.token)}`, resposta.status, { codigo: 'formato' });
    return { json, bruto };
}

const calcular = (conf, corpo, opcoes) => postar(conf, conf.url, corpo, opcoes);
const enviarNota = (conf, corpo, opcoes) => postar(conf, `${conf.url}/cotacao`, corpo, opcoes);

module.exports = { ErroDatafrete, chamadaPermitida, mascarar, calcular, enviarNota, TEMPO_LIMITE_MS };
