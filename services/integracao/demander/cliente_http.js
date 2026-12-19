const fetchPadrao = require('node-fetch');
const logChamadas = require('./log');
const { acessoCompleto } = require('./configuracao');
const { decodificar } = require('./arquivo');

/*
 * Demander — leitura do arquivo de exportação, como o desktop (uIntegracaoDemander.pas, sincronizarPedidos):
 *   1. GET <URL>?token=<TOKEN>&periodoInicial=<aaaa-mm-dd hh:nn:ss>   → no corpo, a URL do arquivo
 *   2. GET <essa URL>                                                → o arquivo de texto (arquivo.js)
 *
 * Limite da Demander: 2 requisições a cada 300 segundos (429). Uma leitura = as 2 chamadas. Aqui:
 *   - antes de ler, confere a janela das últimas chamadas da empresa (memória do processo; só fora da máquina): sem espaço, não chama e
 *     devolve ErroDemander { limite: true, esperarSegundos } — a rotina adia para a rodada seguinte, sem ficar parada;
 *   - 429 da Demander: o mesmo erro (não repete na hora; o desktop esperava 5 minutos parado);
 *   - erro de rede ou 5xx: repete uma vez só a 1ª chamada (a 2ª é o download, que já gastou o limite).
 *
 * Segurança:
 *   DEMANDER_LIBERADO=S  libera chamadas a endereço que não seja local (127.0.0.1/localhost). Sem ela, nada sai da
 *                        máquina: a API de desenvolvimento e o demo usam o simulador (demo/demander_simulado.js).
 *   O token vai só na query, que nunca entra em mensagem de erro nem no log (log.js grava a etapa, sem a URL).
 */

const TEMPO_LIMITE_MS = Number(process.env.DEMANDER_TEMPO_LIMITE_MS) || 60000;
const JANELA_MS = 300000;
const CHAMADAS_POR_JANELA = 2;
const ESPERA_REDE_MS = 3000;

class ErroDemander extends Error {
    constructor(mensagem, status = 0, extra = {}) {
        super(mensagem);
        this.status = status;
        Object.assign(this, extra);
    }
}

const enderecoLocal = (url) => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i.test(String(url || ''));
const esperarPadrao = (ms) => new Promise((r) => setTimeout(r, ms));

function chamadaPermitida(url, env = process.env) {
    return enderecoLocal(url) || env.DEMANDER_LIBERADO === 'S';
}

// Janela de chamadas por token (o limite da Demander é por token): chave → [instantes]
const janelas = new Map();
function chaveJanela(conf) { return `${conf.empresaId}:${String(conf.token).slice(-6)}`; }
function espacoNaJanela(conf, agora = Date.now()) {
    const lista = (janelas.get(chaveJanela(conf)) || []).filter((t) => agora - t < JANELA_MS);
    janelas.set(chaveJanela(conf), lista);
    // Uma leitura gasta as 2 chamadas da janela: só há espaço quando todas as anteriores já saíram dela
    if (lista.length + CHAMADAS_POR_JANELA <= CHAMADAS_POR_JANELA) return 0;
    return Math.ceil((JANELA_MS - (agora - lista[lista.length - 1])) / 1000);
}
function marcarChamada(conf, agora = Date.now()) {
    const lista = janelas.get(chaveJanela(conf)) || [];
    lista.push(agora);
    janelas.set(chaveJanela(conf), lista);
}
function limparJanelas() { janelas.clear(); }

/** URL da 1ª chamada: a do parâmetro + token + período (como o desktop: "<URL>/?token=...&periodoInicial=..."). */
function montarUrl(base, token, periodoInicial) {
    const url = new URL(String(base).trim());
    url.searchParams.set('token', token);
    url.searchParams.set('periodoInicial', periodoInicial);
    return url.toString();
}

function mensagemLimite(segundos) {
    const s = Math.max(1, Number(segundos) || 300);
    return `a Demander limita a leitura a 2 chamadas a cada 5 minutos; tente de novo em ${s >= 60 ? `${Math.ceil(s / 60)} min` : `${s} s`}`;
}

/**
 * Cliente de uma empresa. conf: configuração de configuracao.js (url, token, empresaId).
 * opcoes (testes): { fetch, esperar, registrarLog, origem, env, tempoLimiteMs, janela }. A janela do limite vale para a Demander
 * de verdade; no simulador local (demo e testes) só com janela: true.
 */
function criarCliente(conf, opcoes = {}) {
    const fetch = opcoes.fetch || fetchPadrao;
    const esperar = opcoes.esperar || esperarPadrao;
    const registrarLog = opcoes.registrarLog || logChamadas.registrar;
    const env = opcoes.env || process.env;
    const tempoLimite = opcoes.tempoLimiteMs || TEMPO_LIMITE_MS;
    const origem = opcoes.origem || null;
    const usarJanela = opcoes.janela ?? !enderecoLocal(conf.url);

    async function get(url, etapa, tentativa = 1) {
        if (!chamadaPermitida(url, env)) {
            throw new ErroDemander('As chamadas à Demander estão desligadas neste servidor (falta liberar no servidor da API: DEMANDER_LIBERADO=S).', 0, { desligado: true });
        }
        if (usarJanela) marcarChamada(conf);
        const inicio = Date.now();
        let resposta;
        try {
            resposta = await fetch(url, { method: 'GET', timeout: tempoLimite, headers: { Accept: 'text/plain, */*' } });
        } catch (e) {
            const motivo = e.type === 'request-timeout' ? 'tempo esgotado' : (e.code || 'falha de rede');
            registrarLog({ empresaId: conf.empresaId, metodo: 'GET', caminho: etapa, status: 0, duracaoMs: Date.now() - inicio, tentativa, origem, erro: `sem resposta: ${motivo}` });
            throw new ErroDemander(`não foi possível conectar à Demander (${motivo})`, 0, { rede: true });
        }
        const corpo = decodificar(await resposta.buffer());
        const duracaoMs = Date.now() - inicio;
        if (resposta.ok) {
            registrarLog({ empresaId: conf.empresaId, metodo: 'GET', caminho: etapa, status: resposta.status, duracaoMs, tentativa, origem });
            return corpo;
        }
        const resumo = corpo && !/^\s*</.test(corpo) ? corpo.slice(0, 200) : `HTTP ${resposta.status}`;
        registrarLog({ empresaId: conf.empresaId, metodo: 'GET', caminho: etapa, status: resposta.status, duracaoMs, tentativa, origem, erro: resumo });
        if (resposta.status === 429) {
            const retry = Number(resposta.headers && resposta.headers.get ? resposta.headers.get('retry-after') : NaN);
            const segundos = Number.isFinite(retry) && retry > 0 ? retry : JANELA_MS / 1000;
            throw new ErroDemander(mensagemLimite(segundos), 429, { limite: true, esperarSegundos: segundos });
        }
        if (resposta.status === 401 || resposta.status === 403) {
            throw new ErroDemander(`a Demander recusou o acesso (${resposta.status}). Confira o token da integração (fornecido pela Demander)`, resposta.status);
        }
        throw new ErroDemander(`a Demander respondeu ${resposta.status}: ${resumo}`, resposta.status);
    }

    /**
     * Lê o arquivo com os pedidos alterados desde periodoInicial ("aaaa-mm-dd hh:nn:ss"). Devolve o texto do arquivo.
     * Erros: ErroDemander (limite: true no 429 ou sem espaço na janela; desligado; configuracao; rede).
     */
    async function lerArquivo(periodoInicial) {
        if (!acessoCompleto(conf)) throw new ErroDemander('O acesso à Demander não foi configurado (endereço e token).', 0, { configuracao: true });
        if (usarJanela) {
            const esperarSegundos = espacoNaJanela(conf);
            if (esperarSegundos > 0) throw new ErroDemander(mensagemLimite(esperarSegundos), 0, { limite: true, esperarSegundos });
        }
        let corpoUrl;
        try {
            corpoUrl = await get(montarUrl(conf.url, conf.token, periodoInicial), 'consulta do período');
        } catch (e) {
            if (!(e.rede || (e.status >= 500))) throw e;
            await esperar(ESPERA_REDE_MS);
            corpoUrl = await get(montarUrl(conf.url, conf.token, periodoInicial), 'consulta do período', 2);
        }
        const urlArquivo = String(corpoUrl || '').trim().replace(/^"|"$/g, '');
        if (!/^https?:\/\//i.test(urlArquivo)) {
            const resumo = urlArquivo.slice(0, 150) || 'resposta vazia';
            throw new ErroDemander(`a Demander não devolveu o endereço do arquivo (${resumo})`, 0, { semArquivo: true });
        }
        return get(urlArquivo, 'download do arquivo');
    }

    return { lerArquivo, conf };
}

module.exports = { criarCliente, chamadaPermitida, montarUrl, espacoNaJanela, marcarChamada, limparJanelas, mensagemLimite, ErroDemander, JANELA_MS };
