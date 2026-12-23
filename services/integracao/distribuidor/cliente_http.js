const fetchPadrao = require('node-fetch');
const logChamadas = require('./log');
const { acessoCompleto } = require('./configuracao');

/*
 * API Distribuidor — cliente HTTP (URL configurada por empresa; não há endereço padrão nem manual: as chamadas e o
 * formato vêm do fonte do desktop, uIntegracaoDistribuidor.pas).
 *
 *   POST /auth/getToken          { username, password, identificador } → { erro, retorno: token }
 *   POST /api/getPedidos         { dados: { data: "AAAA-MM-DD" } } → { dados: [ { pedido, pedido_itens, ... } ] }
 *   POST /api/cadastroProdutos   { dados: [ produto ] } → { erro, mensagem }
 *
 * Token: guardado cifrado (configuracao.gravarToken) e enviado em Authorization: Bearer. Vencido (401, 403 ou recusa que
 * fala do token) é renovado sozinho, uma vez por chamada. O desktop pedia outro a cada uso.
 *
 * Segurança: DISTRIBUIDOR_LIBERADO=S libera chamadas a endereço que não seja local. Sem ela nada sai da máquina (a API de
 * desenvolvimento e o demo usam demo/distribuidor_simulado.js). Acesso, token e corpo nunca vão ao log nem às mensagens.
 *
 * Repetição: 429 e, só na leitura de pedidos e no token (não gravam nada), 5xx e falha de rede. O envio de produto não é
 * repetido aqui: a fila decide.
 */

const TEMPO_LIMITE_MS = Number(process.env.DISTRIBUIDOR_TEMPO_LIMITE_MS) || 60000;
const TENTATIVAS = 3;
const ESPERA_BASE_MS = 1000;
const ESPERA_MAXIMA_MS = 60000;
const ROTAS = { token: 'auth/getToken', pedidos: 'api/getPedidos', produtos: 'api/cadastroProdutos' };

class ErroDistribuidor extends Error {
    constructor(mensagem, status = 0, extra = {}) {
        super(mensagem);
        this.status = status;
        Object.assign(this, extra);
    }
}

const enderecoLocal = (url) => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i.test(String(url || ''));
const chamadaPermitida = (url, env = process.env) => enderecoLocal(url) || env.DISTRIBUIDOR_LIBERADO === 'S';
const esperarPadrao = (ms) => new Promise((r) => setTimeout(r, ms));
const verdadeiro = (v) => v === true || v === 1 || /^(true|1|s|sim)$/i.test(String(v ?? '').trim());

function esperaAntes(tentativa, resposta) {
    const cabecalho = resposta && resposta.headers && typeof resposta.headers.get === 'function' ? resposta.headers.get('retry-after') : null;
    const retry = cabecalho === null || cabecalho === undefined || String(cabecalho).trim() === '' ? NaN : Number(cabecalho);
    if (Number.isFinite(retry) && retry >= 0) return Math.min(ESPERA_MAXIMA_MS, retry * 1000);
    return Math.min(ESPERA_MAXIMA_MS, ESPERA_BASE_MS * (2 ** (tentativa - 1)));
}

/** Mensagem do distribuidor (mensagem, message, retorno em caso de erro...), ou ''. */
function mensagemDe(json) {
    if (!json || typeof json !== 'object') return '';
    for (const k of ['mensagem', 'message', 'retorno', 'error', 'msg', 'detail']) if (typeof json[k] === 'string' && json[k].trim()) return json[k].trim().slice(0, 300);
    return typeof json.erro === 'string' && !/^(true|false)$/i.test(json.erro) ? json.erro.trim().slice(0, 300) : '';
}

const falaDoToken = (msg) => /token|n[aã]o autorizad|unauthorized|sess[aã]o|expirad/i.test(String(msg || ''));

/**
 * Cliente de uma empresa. conf: configuracao.js. opcoes (testes): { fetch, esperar, registrarLog, gravarToken, origem, env, tempoLimiteMs }.
 */
function criarCliente(conf, opcoes = {}) {
    const fetch = opcoes.fetch || fetchPadrao;
    const esperar = opcoes.esperar || esperarPadrao;
    const registrarLog = opcoes.registrarLog || logChamadas.registrar;
    const gravarToken = opcoes.gravarToken || require('./configuracao').gravarToken;
    const env = opcoes.env || process.env;
    const origem = opcoes.origem || null;
    let token = conf.token || '';

    /** Um POST. Devolve { json, recusa } ou lança ErroDistribuidor. */
    async function postar(rota, corpo, { cabecalhos = {}, repetir = false } = {}) {
        const url = `${conf.urlBase}/${rota}`;
        for (let tentativa = 1; ; tentativa += 1) {
            const inicio = Date.now();
            const registro = (status, erro) => registrarLog({ empresaId: conf.empresaId, metodo: 'POST', caminho: rota, status, duracaoMs: Date.now() - inicio, tentativa, origem, erro });
            let resposta;
            let conteudo;
            try {
                resposta = await fetch(url, {
                    method: 'POST', timeout: opcoes.tempoLimiteMs || TEMPO_LIMITE_MS,
                    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...cabecalhos }, body: JSON.stringify(corpo),
                });
                conteudo = String(await resposta.text()).replace(/\u0000/g, '');
            } catch (e) {
                const motivo = e.type === 'request-timeout' ? 'tempo esgotado' : (e.code || 'falha de rede');
                registro(0, `sem resposta: ${motivo}`);
                if (repetir && tentativa < TENTATIVAS) { await esperar(esperaAntes(tentativa)); continue; }
                throw new ErroDistribuidor(`não foi possível conectar ao distribuidor (${motivo})`, 0, { rede: true });
            }
            let json = null;
            try { json = conteudo ? JSON.parse(conteudo) : null; } catch (e) { json = null; }
            if (resposta.ok) {
                if (!json || typeof json !== 'object') {
                    registro(resposta.status, 'resposta que não é JSON');
                    throw new ErroDistribuidor('o distribuidor respondeu num formato inesperado', resposta.status, { formato: true });
                }
                const recusa = verdadeiro(json.erro) ? mensagemDe(json) || 'erro sem descrição' : '';
                registro(resposta.status, recusa || null);
                return { json, recusa };
            }
            const msg = mensagemDe(json) || `HTTP ${resposta.status}`;
            registro(resposta.status, msg);
            if (tentativa < TENTATIVAS && (resposta.status === 429 || (repetir && resposta.status >= 500))) { await esperar(esperaAntes(tentativa, resposta)); continue; }
            throw new ErroDistribuidor(`o distribuidor respondeu ${resposta.status}: ${msg}`, resposta.status, { mensagemLoja: msg });
        }
    }

    function conferirAcesso() {
        if (!acessoCompleto(conf)) throw new ErroDistribuidor('O acesso à API Distribuidor não foi configurado (endereço, usuário, senha e identificador).', 0, { configuracao: true });
        if (!chamadaPermitida(conf.urlBase, env)) {
            throw new ErroDistribuidor('As chamadas à API Distribuidor estão desligadas neste servidor (falta liberar no servidor da API: DISTRIBUIDOR_LIBERADO=S).', 0, { desligado: true });
        }
    }

    /** Pede um token novo e o guarda. */
    async function renovarToken() {
        conferirAcesso();
        let r;
        try {
            r = await postar(ROTAS.token, { username: conf.usuario, password: conf.senha, identificador: conf.identificador }, { repetir: true });
        } catch (erro) {
            if ([400, 401, 403].includes(erro.status)) throw new ErroDistribuidor('o distribuidor recusou o acesso. Confira o usuário, a senha e o identificador', erro.status, { acesso: true });
            throw erro;
        }
        const novo = typeof r.json.retorno === 'string' ? r.json.retorno.trim().replace(/^Bearer\s+/i, '') : '';
        if (r.recusa || !novo) throw new ErroDistribuidor(`o distribuidor recusou o acesso${r.recusa ? ` (${r.recusa})` : ''}. Confira o usuário, a senha e o identificador`, 401, { acesso: true });
        token = novo;
        await gravarToken(conf, novo);
        return novo;
    }

    /** POST com o token; vencido, renova uma vez e repete. */
    async function chamar(rota, corpo, { repetir = false } = {}) {
        conferirAcesso();
        let renovado = false;
        if (!token) { await renovarToken(); renovado = true; }
        for (;;) {
            let r;
            try {
                r = await postar(rota, corpo, { cabecalhos: { Authorization: `Bearer ${token.replace(/[\r\n]/g, '')}` }, repetir });
            } catch (erro) {
                if (![401, 403].includes(erro.status)) throw erro;
                if (renovado) throw new ErroDistribuidor('o distribuidor recusou o acesso mesmo com um token novo. Confira o usuário, a senha e o identificador', erro.status, { acesso: true });
                await renovarToken(); renovado = true; continue;
            }
            if (r.recusa && !renovado && falaDoToken(r.recusa)) { await renovarToken(); renovado = true; continue; }
            if (r.recusa) throw new ErroDistribuidor(`o distribuidor respondeu: ${r.recusa}`, 200, { mensagemLoja: r.recusa, recusado: true });
            return r.json;
        }
    }

    /** Pedidos de uma data (AAAA-MM-DD): lista de { pedido, pedido_itens, pedido_cliente, pedido_endereco }. */
    async function pedidosDaData(data) {
        const json = await chamar(ROTAS.pedidos, { dados: { data } }, { repetir: true });
        // Sem pedidos, "dados" pode vir vazio ou nem vir. Outro formato é erro: não pode passar por "nada a importar"
        if (json.dados === undefined || json.dados === null || json.dados === '') return [];
        if (!Array.isArray(json.dados)) throw new ErroDistribuidor('o distribuidor devolveu os pedidos num formato inesperado', 200, { formato: true });
        return json.dados;
    }

    async function enviarProdutos(produtos) {
        return mensagemDe(await chamar(ROTAS.produtos, { dados: produtos }));
    }

    return { renovarToken, pedidosDaData, enviarProdutos, conf };
}

module.exports = { criarCliente, chamadaPermitida, esperaAntes, mensagemDe, falaDoToken, ErroDistribuidor, ROTAS, TENTATIVAS };
