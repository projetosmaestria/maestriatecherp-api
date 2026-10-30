const { QueryTypes } = require('sequelize');
const fetch = require('node-fetch');
const db_principal = require('../../../databases/sq_principal');
const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Conciliadora (XKEY Conciliação) — consulta à API OData da Conciliadora.
 *
 * Configuração por empresa na tabela do SAX desktop ${DB_PREFIX}_principal.integracao_conciliadora
 * (uma linha por empresa; havendo mais de uma, vale a primeira, como no desktop). O token vai cru
 * no header Authorization (sem "Bearer") e nunca sai desta camada para as telas.
 *
 *   const conf = await conciliadora.configuracao(empresaId)          // null se não cadastrada
 *   await conciliadora.meiosCaptura(conf)                              // [{ Codigo, Descricao }]
 *   await conciliadora.produtos(conf)                                  // [{ Codigo, Nome, Modalidade }]
 *   await conciliadora.consultarPagamentos(conf, { inicio, fim, top, skip, contar, pix })
 */

const URL_PADRAO = 'https://api.conciliadora.com.br/api';
const TEMPO_LIMITE_MS = 60000;
// O desktop espera 600 ms antes de cada requisição (limite de requisições da Conciliadora)
const INTERVALO_MS = 600;
const TENTATIVAS = 3;

class ErroConciliadora extends Error {
    constructor(mensagem, status) {
        super(mensagem);
        this.status = status || 0;
    }
}

const P = () => bancoEmpresa.prefixo();
const texto = (v) => String(v ?? '').trim();

const colunasCache = bancoEmpresa.porEmpresa(() => ({ colunas: null }));
/** Colunas existentes de integracao_conciliadora (as mais novas do desktop podem faltar em bases antigas). */
async function colunas() {
    const cache = colunasCache();
    if (cache.colunas) return cache.colunas;
    const linhas = await db_principal.query(`
        SELECT COLUMN_NAME AS nome FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'integracao_conciliadora'
    `, { type: QueryTypes.SELECT, replacements: { banco: `${P()}_principal` } });
    cache.colunas = new Set(linhas.map((l) => l.nome.toUpperCase()));
    return cache.colunas;
}

/** Linha da empresa com token e senha (uso interno da API) ou null. */
async function linhaDaEmpresa(empresaId, transaction) {
    const [linha] = await db_principal.query(`
        SELECT * FROM ${P()}_principal.integracao_conciliadora
         WHERE EMPRESA_ID = :empresaId
         ORDER BY ID
         LIMIT 1
    `, { type: QueryTypes.SELECT, replacements: { empresaId: Number(empresaId) || 0 }, transaction });
    return linha || null;
}

/** Configuração pronta para chamar a Conciliadora (ou null). */
async function configuracao(empresaId) {
    const l = await linhaDaEmpresa(empresaId);
    if (!l) return null;
    return {
        id: l.ID,
        empresaId: l.EMPRESA_ID,
        ativo: l.ATIVO === 'S',
        url: texto(l.URL).replace(/\/+$/, '') || URL_PADRAO,
        token: texto(l.TOKEN),
        refoId: texto(l.ID_EMPRESA),
        estabelecimento: texto(l.ESTABELECIMENTO),
        refoIdPix: texto(l.ID_EMPRESA_PIX),
        estabelecimentoPix: texto(l.ESTABELECIMENTO_PIX),
        margem: Number(l.VALOR_MARGEM) || 0,
    };
}

let ultimaChamada = 0;
async function aguardarVez() {
    const espera = ultimaChamada + INTERVALO_MS - Date.now();
    ultimaChamada = Math.max(Date.now(), ultimaChamada + INTERVALO_MS);
    if (espera > 0) await new Promise((r) => setTimeout(r, espera));
}

function mensagemDeErro(status, dados) {
    const detalhe = dados && (dados.message || dados.Message || (dados.error && (dados.error.message || dados.error)) || dados.texto);
    if (status === 401 || status === 403) return 'a Conciliadora recusou o acesso (confira o token)';
    if (status === 404) return 'endereço não encontrado na Conciliadora (confira a URL)';
    return `a Conciliadora respondeu ${status}${detalhe ? `: ${String(typeof detalhe === 'string' ? detalhe : JSON.stringify(detalhe)).slice(0, 300)}` : ''}`;
}

/** GET na API da Conciliadora, com espaçamento entre chamadas e nova tentativa em 429/5xx. */
async function chamar(conf, caminho, query = {}) {
    if (!conf || !conf.token) throw new ErroConciliadora('Token da Conciliadora não configurado.');
    const params = new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== ''));
    // Só no ambiente demo (demo/subir.sh): as chamadas vão para o simulador local, não para a Conciliadora
    const base = process.env.CONCILIADORA_URL_SIMULADA || conf.url;
    const url = `${base}${caminho}${params.toString() ? `?${params.toString().replace(/\+/g, '%20')}` : ''}`;

    for (let tentativa = 1; ; tentativa++) {
        await aguardarVez();
        const controle = new AbortController();
        const tempo = setTimeout(() => controle.abort(), TEMPO_LIMITE_MS);
        let resposta;
        try {
            resposta = await fetch(url, {
                headers: { Authorization: conf.token, Accept: 'application/json' },
                signal: controle.signal,
            });
        } catch (erro) {
            if (tentativa < TENTATIVAS) continue;
            throw new ErroConciliadora(`Conciliadora indisponível: ${erro.name === 'AbortError' ? 'tempo esgotado' : (erro.code || erro.message)}`);
        } finally {
            clearTimeout(tempo);
        }
        const corpo = await resposta.text();
        let dados = null;
        try { dados = corpo ? JSON.parse(corpo) : null; } catch (e) { dados = { texto: corpo.slice(0, 300) }; }
        if (resposta.ok) return dados;
        if ((resposta.status === 429 || resposta.status >= 500) && tentativa < TENTATIVAS) {
            await new Promise((r) => setTimeout(r, 1000 * 2 ** tentativa));
            continue;
        }
        throw new ErroConciliadora(mensagemDeErro(resposta.status, dados), resposta.status);
    }
}

const lista = (dados) => (Array.isArray(dados) ? dados : (dados && Array.isArray(dados.value) ? dados.value : []));

async function meiosCaptura(conf) {
    return lista(await chamar(conf, '/MeiosCaptura'));
}

async function produtos(conf) {
    return lista(await chamar(conf, '/Produtos'));
}

const aspas = (v) => `'${String(v).replace(/'/g, "''")}'`;

/**
 * Pagamentos do período (datas AAAA-MM-DD), filtrados pelo RefoId e pelo estabelecimento da empresa
 * (ou os do PIX, com pix: true). Devolve { itens, total } (total só com contar: true).
 */
async function consultarPagamentos(conf, { inicio, fim, top, skip, contar = false, pix = false }) {
    const refoId = pix ? conf.refoIdPix : conf.refoId;
    const estabelecimento = pix ? conf.estabelecimentoPix : conf.estabelecimento;
    if (!/^\d+$/.test(refoId)) throw new ErroConciliadora(`ID da empresa${pix ? ' PIX' : ''} na Conciliadora não configurado.`);
    const filtro = [`RefoId eq ${refoId}`];
    if (estabelecimento) filtro.push(`Estabelecimento eq ${aspas(estabelecimento)}`);
    if (inicio) filtro.push(`DataPagamento ge ${inicio}`);
    if (fim) filtro.push(`DataPagamento le ${fim}`);
    const dados = await chamar(conf, '/ConsultaPagamento', {
        $filter: filtro.join(' and '), $top: top, $skip: skip, $count: contar ? 'true' : undefined,
    });
    return { itens: lista(dados), total: dados && dados['@odata.count'] !== undefined ? Number(dados['@odata.count']) : null };
}

// A Conciliadora recusa $top acima de 1000. O desktop faz uma única chamada sem $top (a rota antiga cortava em 500).
const PAGINA = 1000;

/** Todos os pagamentos do período, página a página (cada página respeita o espaçamento entre chamadas). */
async function todosPagamentos(conf, { inicio, fim, pix = false }) {
    const itens = [];
    for (let skip = 0; ; skip += PAGINA) {
        const pagina = await consultarPagamentos(conf, { inicio, fim, pix, top: PAGINA, skip: skip || undefined, contar: skip === 0 });
        itens.push(...pagina.itens);
        if (pagina.itens.length < PAGINA) break;
    }
    return itens;
}

module.exports = {
    URL_PADRAO, ErroConciliadora, colunas, linhaDaEmpresa, configuracao, chamar, meiosCaptura, produtos, consultarPagamentos,
    todosPagamentos,
};
