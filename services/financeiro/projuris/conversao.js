/*
 * Conversões entre o formato do ProJuris e o do SAX.
 *
 * Datas: o ProJuris troca datas como milissegundos desde 1970 (às vezes em texto, ex.: "1727654400000.00", como o
 * desktop guarda no JSON). O desktop lê e envia esses números como meia-noite UTC (DateTimeToUnixMs/UnixMsToDateTime
 * sem fuso); a web faz igual, para as duas mandarem as mesmas datas.
 */

const ARRAYS_PARCELAS = ['pagamentoDepositoBancarioWs', 'pagamentoTransferenciaWs', 'pagamentoBoletoWs', 'pagamentoDuplicataWs', 'pagamentoOutroWs',
    'pagamentoCartaoWs', 'pagamentoDebitoEmContaWs', 'pagamentoPixWs', 'pagamentoCartaoDebitoWs', 'pagamentoDinheiroWs', 'pagamentoChequeWs'];

// Tipos de pagamento aceitos pelo ProJuris (json_PagamentoTipoType da documentação)
const TIPOS_PAGAMENTO = ['CHEQUE', 'BOLETO', 'DUPLICATA', 'TRANSFERENCIA', 'CARTAO', 'OUTROS', 'DINHEIRO', 'DEBITO_EM_CONTA', 'DEPOSITO_BANCARIO', 'PIX', 'CARTAO_DEBITO'];
// Textos que já foram gravados no tipo de recebimento do SAX (desktop) no lugar do código do ProJuris
const SINONIMOS = {
    CARTAO_DE_CREDITO: 'CARTAO', CREDITO: 'CARTAO', CARTAO_CREDITO: 'CARTAO', CARTAO_DE_DEBITO: 'CARTAO_DEBITO', DEBITO: 'CARTAO_DEBITO',
    OUTRO: 'OUTROS', DEPOSITO: 'DEPOSITO_BANCARIO', TRANSFERENCIA_BANCARIA: 'TRANSFERENCIA', TED: 'TRANSFERENCIA', DOC: 'TRANSFERENCIA',
};

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

/** Número do ProJuris (número ou texto "1234.50") → número. */
function numero(v) {
    if (v === null || v === undefined || v === '') return 0;
    const n = Number(String(v).replace(/"/g, ''));
    return Number.isFinite(n) ? n : 0;
}

/** Milissegundos (número ou texto) → 'AAAA-MM-DD' (UTC, como o desktop) ou ''. */
function msParaData(v) {
    const ms = numero(v);
    if (!ms) return '';
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
}

/** 'AAAA-MM-DD' (ou Date/datetime) → milissegundos da meia-noite UTC daquele dia. */
function dataParaMs(v) {
    const t = v instanceof Date ? v.toISOString().slice(0, 10) : String(v || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(t) || t <= '1900-01-01') return null;
    return Date.parse(`${t}T00:00:00Z`);
}

const semAcento = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Texto gravado no tipo de recebimento → código do ProJuris (ou '' se não reconhecer). */
function tipoPagamento(texto) {
    const t = semAcento(texto).trim().toUpperCase().replace(/[^A-Z]+/g, '_').replace(/^_|_$/g, '');
    if (!t) return '';
    if (TIPOS_PAGAMENTO.includes(t)) return t;
    return SINONIMOS[t] || '';
}

/** Parcelas do título do ProJuris (todas as listas de pagamento), com a lista de origem. */
function parcelas(json) {
    if (!json || typeof json !== 'object') return [];
    return ARRAYS_PARCELAS.flatMap((a) => (Array.isArray(json[a]) ? json[a].map((p) => ({ ...p, _lista: a })) : []));
}

/** Parcela pelo codigoPagamento. */
function parcela(json, codigoPagamento) {
    return parcelas(json).find((p) => Number(p.codigoPagamento) === Number(codigoPagamento)) || null;
}

/** Documento do título no SAX: identificador do processo vinculado ou do título, como o desktop. */
function documento(json) {
    const mod = (Array.isArray(json.modulos) ? json.modulos : []).map((m) => String(m.identificadorRegistroVinculo || '').trim()).find(Boolean);
    return mod || String(json.identificador || '').trim();
}

/** Plano de contas do título (primeiro item com plano). */
function planoConta(json) {
    const item = (Array.isArray(json.receitaDespesaItemWs) ? json.receitaDespesaItemWs : []).find((i) => i && i.planoConta);
    return item ? item.planoConta : null;
}

function lerJson(texto) {
    if (!texto) return null;
    if (typeof texto === 'object') return texto;
    try { return JSON.parse(texto); } catch (e) { return null; }
}

module.exports = { ARRAYS_PARCELAS, TIPOS_PAGAMENTO, r2, numero, msParaData, dataParaMs, tipoPagamento, parcelas, parcela, documento, planoConta, lerJson, semAcento };
