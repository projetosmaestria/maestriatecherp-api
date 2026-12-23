const http = require('./http');
const config = require('./config');
const leitor = require('./leitor_liberacoes');

/*
 * Conciliação marketplace — relatório de liberações do Mercado Pago pela API (release_report).
 * Documentação: https://www.mercadopago.com.br/developers/pt/docs/checkout-pro/additional-content/reports/released-money/api
 *
 *   await relatorio.configurar(acesso)                       // grava (POST) ou ajusta (PUT) a configuração padrão do SAX Web
 *   await relatorio.criar(acesso, { inicio, fim })           // pede a geração (202, assíncrona)
 *   const lista = await relatorio.listar(acesso)             // relatórios gerados [{ arquivo, inicio, fim, criadoEm, situacao }]
 *   const buffer = await relatorio.baixar(acesso, arquivo)   // conteúdo do arquivo
 *   const r = relatorio.ler(buffer, arquivo)                 // mesmo leitor do arquivo importado (leitor_liberacoes.js)
 *
 * Pontos não documentados (confirmar no primeiro teste real, ver 03_etapa1_base.md): se o token do OAuth do
 * Mercado Livre vale nesta API; o método do /list (a página mostra GET e POST); o formato exato de "frequency";
 * prazo de geração e cota por dia.
 */

const BASE = (env) => `${config.ler(env).apiMercadoPago}/v1/account/release_report`;
const PREFIXO_ARQUIVO = 'saxweb-liberacoes';

/** Configuração padrão: as colunas que o leitor usa, CSV com vírgula, cabeçalho em inglês e hora de Brasília. */
function configuracaoPadrao() {
    return {
        file_name_prefix: PREFIXO_ARQUIVO,
        columns: leitor.COLUNAS_RELATORIO.map((key) => ({ key })),
        display_timezone: 'GMT-03',
        report_translation: 'en',
        separator: ',',
        include_withdrawal_at_end: true,
        refund_detailed: true,
        coupon_detailed: true,
        frequency: { hour: 3, type: 'daily', value: 1 },
    };
}

// rede: { tempoLimite, tentativas } de http.requisitar, quando quem chama tem prazo (gateways/index.js)
async function configurar(acesso, { env = process.env, rede = {} } = {}) {
    const corpo = configuracaoPadrao();
    let existe = true;
    try {
        await http.requisitar({ url: `${BASE(env)}/config`, token: acesso, ...rede });
    } catch (erro) {
        if (erro instanceof http.ErroMarketplace && erro.status === 404) existe = false;
        else throw erro;
    }
    const { dados } = await http.requisitar({ metodo: existe ? 'PUT' : 'POST', url: `${BASE(env)}/config`, token: acesso, json: corpo, ...rede });
    return { criada: !existe, configuracao: dados };
}

const isoMp = (d) => {
    const x = d instanceof Date ? d : new Date(d);
    if (isNaN(x)) throw new Error('Data inválida para o relatório.');
    return x.toISOString().replace(/\.\d{3}Z$/, 'Z');
};

/** Pede a geração do relatório do período (instantes; a API responde 202 e gera em segundo plano). */
async function criar(acesso, { inicio, fim }, { env = process.env, rede = {} } = {}) {
    const r = await http.requisitar({ metodo: 'POST', url: BASE(env), token: acesso, json: { begin_date: isoMp(inicio), end_date: isoMp(fim) }, aceitar: [202], ...rede });
    return { status: r.status, dados: r.dados };
}

/** Relatórios gerados, do mais novo para o mais antigo. */
async function listar(acesso, { env = process.env, rede = {} } = {}) {
    const { dados } = await http.requisitar({ url: `${BASE(env)}/list`, token: acesso, ...rede });
    const lista = Array.isArray(dados) ? dados : (dados && Array.isArray(dados.results) ? dados.results : []);
    return lista
        .map((x) => ({
            arquivo: String(x.file_name || ''),
            inicio: x.begin_date || null,
            fim: x.end_date || null,
            criadoEm: x.date_created || x.created_from || null,
            situacao: x.status || '',
            origem: x.created_from || '',
        }))
        .filter((x) => x.arquivo)
        .sort((a, b) => String(b.criadoEm || '').localeCompare(String(a.criadoEm || '')));
}

/** Baixa o arquivo (nome como veio do /list: só letras, números, ponto, hífen e sublinhado). */
async function baixar(acesso, arquivo, { env = process.env, rede = {} } = {}) {
    const nome = String(arquivo || '');
    if (!/^[\w.-]{1,200}$/.test(nome)) throw new Error('Nome de relatório inválido.');
    const { dados } = await http.requisitar({ url: `${BASE(env)}/${encodeURIComponent(nome)}`, token: acesso, resposta: 'buffer', ...rede });
    return dados;
}

const ler = (buffer, arquivo) => leitor.lerArquivo(buffer, arquivo);

module.exports = { configurar, criar, listar, baixar, ler, configuracaoPadrao, PREFIXO_ARQUIVO };
