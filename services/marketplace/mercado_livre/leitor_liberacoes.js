const XLSX = require('xlsx');
const tipos = require('./tipos');

/*
 * Conciliação marketplace — leitura do relatório de liberações do Mercado Pago (release_report).
 *
 * O mesmo leitor serve para o arquivo baixado pela API e para o importado pelo usuário (CSV ou XLSX exportado do
 * painel do Mercado Pago, o mesmo que o SAX desktop importa no layout Mercado Livre). As colunas são localizadas
 * pelo cabeçalho (nomes em inglês, como na documentação: docs/conciliacao_marketplace/02_api_mercado_pago_livre.md,
 * seção 1.2-a); a ordem não importa e colunas a mais são guardadas na linha original.
 *
 *   const r = leitor.lerArquivo(buffer, 'liberacoes.csv')
 *   r.movimentos      linhas de movimento normalizadas (sem as linhas de saldo)
 *   r.conferencia     { saldoInicial, creditos, debitos, saldoFinal, calculado, confere }
 *   r.avisos          colunas que faltaram, linhas ignoradas
 *
 * Valores: gravados com o sinal do relatório (as tarifas costumam vir negativas na venda e positivas na devolução;
 * o SAX desktop usava Abs(), o que somava as tarifas devolvidas como novos débitos — defeito 8 do levantamento).
 * Datas: o relatório traz data e hora com fuso (padrão GMT-04); gravamos em hora de Brasília (UTC-3, sem horário
 * de verão desde 2019) e usamos o instante UTC na chave do movimento.
 */

class ErroLeitura extends Error {}

const COLUNAS = {
    DATE: 'data', SOURCE_ID: 'pagamentoId', EXTERNAL_REFERENCE: 'referenciaExterna', RECORD_TYPE: 'tipoRegistro',
    DESCRIPTION: 'descricao', NET_CREDIT_AMOUNT: 'valorCredito', NET_DEBIT_AMOUNT: 'valorDebito', GROSS_AMOUNT: 'valorBruto',
    SELLER_AMOUNT: 'valorVendedor', MP_FEE_AMOUNT: 'tarifaMarketplace', FINANCING_FEE_AMOUNT: 'tarifaParcelamento',
    SHIPPING_FEE_AMOUNT: 'tarifaFrete', TAXES_AMOUNT: 'impostos', COUPON_AMOUNT: 'cupom', EFFECTIVE_COUPON_AMOUNT: 'cupomVendedor',
    BALANCE_AMOUNT: 'saldo', CURRENCY: 'moeda', INSTALLMENTS: 'parcelas', PAYMENT_METHOD: 'meioPagamento',
    PAYMENT_METHOD_TYPE: 'tipoMeioPagamento', TRANSACTION_DATE: 'dataTransacao', TRANSACTION_APPROVAL_DATE: 'dataAprovacao',
    ORDER_ID: 'pedidoExterno', PACK_ID: 'carrinhoExterno', SHIPPING_ID: 'envioExterno', SHIPMENT_MODE: 'modoEnvio',
    ITEM_ID: 'itemExterno', PRODUCT_SKU: 'sku',
};
const VALORES = ['valorCredito', 'valorDebito', 'valorBruto', 'valorVendedor', 'tarifaMarketplace', 'tarifaParcelamento',
    'tarifaFrete', 'impostos', 'cupom', 'cupomVendedor'];
const IDENTIFICADORES = ['pagamentoId', 'pedidoExterno', 'carrinhoExterno', 'envioExterno', 'itemExterno'];

// Colunas que a configuração do relatório pela API pede (relatorio_liberacoes.js) — as mesmas que o leitor usa
const COLUNAS_RELATORIO = Object.keys(COLUNAS);

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const texto = (v) => (v === null || v === undefined ? '' : String(v).trim());

/** Número do relatório: 1234.56, -12.3, 1.234,56, 1,234.56, (vazio) → 0. */
function numero(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
    let t = texto(v).replace(/\s/g, '').replace(/^R\$/i, '');
    if (!t || t === '-') return 0;
    const virgula = t.lastIndexOf(',');
    const ponto = t.lastIndexOf('.');
    if (virgula >= 0 && ponto >= 0) {
        t = virgula > ponto ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
    } else if (virgula >= 0) {
        t = t.replace(',', '.');
    }
    const n = Number(t);
    return Number.isFinite(n) ? n : 0;
}

/** Identificador (pedido, carrinho, pagamento): sem ".0" de planilha e sem notação científica. */
function identificador(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? BigInt(Math.round(v)).toString() : '';
    const t = texto(v).replace(/^'+/, '');
    if (/^\d+\.0+$/.test(t)) return t.replace(/\.0+$/, '');
    return t.slice(0, 30);
}

const p2 = (n) => String(n).padStart(2, '0');
const DESLOCAMENTO_BRASILIA_MS = -3 * 3600 * 1000;

/** Data do relatório → { utc: ISO, local: 'AAAA-MM-DD HH:MM:SS' (Brasília) } ou null. */
function data(v) {
    let d = null;
    if (v instanceof Date) d = v;
    else {
        const t = texto(v);
        if (!t) return null;
        let m = t.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
        if (m) {
            // dd/mm/aaaa sem fuso: hora de Brasília
            d = new Date(Date.UTC(+m[3], +m[2] - 1, +m[1], +(m[4] || 0) + 3, +(m[5] || 0), +(m[6] || 0)));
        } else if ((m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/))) {
            d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 3, 0, 0));
        } else if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(t)) {
            d = new Date(`${t.replace(' ', 'T')}-03:00`);
        } else {
            d = new Date(t);
        }
    }
    if (!d || isNaN(d)) return null;
    const l = new Date(d.getTime() + DESLOCAMENTO_BRASILIA_MS);
    const local = `${l.getUTCFullYear()}-${p2(l.getUTCMonth() + 1)}-${p2(l.getUTCDate())} ${p2(l.getUTCHours())}:${p2(l.getUTCMinutes())}:${p2(l.getUTCSeconds())}`;
    return { utc: d.toISOString(), local };
}

/** Separa um CSV (aspas, "" e quebras de linha dentro de aspas). Separador detectado no cabeçalho. */
function lerCsv(conteudo) {
    const t = String(conteudo || '').replace(/^﻿/, '');
    const primeira = t.split(/\r?\n/, 1)[0] || '';
    const contar = (c) => primeira.split('"').filter((_, i) => i % 2 === 0).join('').split(c).length - 1;
    const sep = [';', ',', '\t'].sort((a, b) => contar(b) - contar(a))[0];
    const linhas = [];
    let campo = '';
    let linha = [];
    let aspas = false;
    for (let i = 0; i < t.length; i++) {
        const c = t[i];
        if (aspas) {
            if (c === '"') {
                if (t[i + 1] === '"') { campo += '"'; i++; } else aspas = false;
            } else campo += c;
        } else if (c === '"') aspas = true;
        else if (c === sep) { linha.push(campo); campo = ''; }
        else if (c === '\n' || c === '\r') {
            if (c === '\r' && t[i + 1] === '\n') i++;
            linha.push(campo); campo = '';
            if (linha.some((x) => x !== '')) linhas.push(linha);
            linha = [];
        } else campo += c;
    }
    linha.push(campo);
    if (linha.some((x) => x !== '')) linhas.push(linha);
    return linhas;
}

// Sem aspas e sem sobras de BOM no começo (ex.: "ï»¿" quando um arquivo UTF-8 é lido como Latin-1)
const normalizarCabecalho = (c) => texto(c).replace(/^[^A-Za-z0-9]+|"+$/g, '').toUpperCase().replace(/[\s-]+/g, '_');

/**
 * Interpreta a matriz (primeira linha = cabeçalho). Devolve { movimentos, conferencia, avisos, colunas }.
 */
function interpretarLinhas(matriz) {
    const linhas = (matriz || []).filter((l) => Array.isArray(l) && l.some((c) => texto(c) !== ''));
    if (!linhas.length) throw new ErroLeitura('O arquivo está vazio.');
    const cabecalho = linhas[0].map(normalizarCabecalho);
    const posicao = {};
    cabecalho.forEach((nome, i) => { if (COLUNAS[nome] && posicao[COLUNAS[nome]] === undefined) posicao[COLUNAS[nome]] = i; });

    const faltam = [];
    if (posicao.data === undefined) faltam.push('DATE');
    if (posicao.descricao === undefined && posicao.tipoRegistro === undefined) faltam.push('DESCRIPTION ou RECORD_TYPE');
    if (posicao.valorCredito === undefined && posicao.valorDebito === undefined && posicao.valorBruto === undefined) faltam.push('NET_CREDIT_AMOUNT, NET_DEBIT_AMOUNT ou GROSS_AMOUNT');
    if (faltam.length) {
        throw new ErroLeitura(`O arquivo não parece o relatório de liberações do Mercado Pago (cabeçalho em inglês na primeira linha). Faltam as colunas: ${faltam.join('; ')}.`);
    }
    const avisos = [];
    if (posicao.pedidoExterno === undefined && posicao.referenciaExterna === undefined) avisos.push('Sem as colunas ORDER_ID e EXTERNAL_REFERENCE: as vendas não poderão ser casadas com os pedidos.');
    if (posicao.saldo === undefined) avisos.push('Sem a coluna BALANCE_AMOUNT: o saldo de cada movimento não será conferido.');

    const movimentos = [];
    let saldoInicial = null;
    let saldoFinal = null;
    let ignoradas = 0;
    for (let n = 1; n < linhas.length; n++) {
        const l = linhas[n];
        const val = (campo) => (posicao[campo] === undefined ? undefined : l[posicao[campo]]);
        const dados = {};
        cabecalho.forEach((nome, i) => { if (nome && texto(l[i]) !== '') dados[nome] = l[i] instanceof Date ? l[i].toISOString() : l[i]; });

        const m = { linha: n + 1, dados };
        m.tipoRegistro = texto(val('tipoRegistro')).toLowerCase().slice(0, 30);
        m.descricao = texto(val('descricao')).toLowerCase().slice(0, 60);
        m.tipo = tipos.tipoDaLiberacao(m);
        for (const v of VALORES) m[v] = r2(numero(val(v)));
        m.saldo = posicao.saldo === undefined || texto(val('saldo')) === '' ? null : r2(numero(val('saldo')));

        if (m.tipo === 'saldo') {
            const valor = m.saldo !== null ? m.saldo : r2(m.valorCredito - m.valorDebito);
            if (m.tipoRegistro === 'initial_available_balance' && saldoInicial === null) saldoInicial = valor;
            if (m.tipoRegistro === 'available_balance' || (m.tipoRegistro === 'total' && saldoFinal === null)) saldoFinal = valor;
            continue;
        }
        const quando = data(val('data'));
        if (!quando) { ignoradas++; continue; }
        m.dataLiberacao = quando.local;
        m.dataLiberacaoUtc = quando.utc;
        const tr = data(val('dataTransacao'));
        const ap = data(val('dataAprovacao'));
        m.dataTransacao = tr ? tr.local : null;
        m.dataAprovacao = ap ? ap.local : null;
        for (const id of IDENTIFICADORES) m[id] = identificador(val(id));
        m.referenciaExterna = texto(val('referenciaExterna')).slice(0, 100);
        m.modoEnvio = texto(val('modoEnvio')).slice(0, 30);
        m.sku = texto(val('sku')).slice(0, 60);
        m.meioPagamento = texto(val('meioPagamento')).slice(0, 30);
        m.tipoMeioPagamento = texto(val('tipoMeioPagamento')).slice(0, 30);
        m.parcelas = Math.max(0, Math.trunc(numero(val('parcelas'))));
        m.moeda = (texto(val('moeda')) || 'BRL').toUpperCase().slice(0, 3);
        // Sem as colunas de crédito/débito, o líquido vem do bruto menos as tarifas (sinal do relatório)
        if (posicao.valorCredito === undefined && posicao.valorDebito === undefined) {
            const liquido = r2(m.valorBruto + m.tarifaMarketplace + m.tarifaParcelamento + m.tarifaFrete + m.impostos + m.cupomVendedor);
            m.valorCredito = liquido > 0 ? liquido : 0;
            m.valorDebito = liquido < 0 ? -liquido : 0;
        }
        movimentos.push(m);
    }
    if (ignoradas) avisos.push(`${ignoradas} linha(s) sem data válida foram ignoradas.`);

    const creditos = r2(movimentos.reduce((s, m) => s + m.valorCredito, 0));
    const debitos = r2(movimentos.reduce((s, m) => s + Math.abs(m.valorDebito), 0));
    const calculado = saldoInicial === null ? null : r2(saldoInicial + creditos - debitos);
    const conferencia = {
        saldoInicial, creditos, debitos, saldoFinal, calculado,
        confere: calculado === null || saldoFinal === null ? null : Math.abs(calculado - saldoFinal) < 0.005,
    };
    const datas = movimentos.map((m) => m.dataLiberacao).sort();
    return {
        movimentos, conferencia, avisos, colunas: cabecalho.filter(Boolean),
        periodo: { inicio: datas[0] || null, fim: datas[datas.length - 1] || null },
    };
}

/** Texto do arquivo: UTF-8; se não for UTF-8 válido, Latin-1 (planilhas salvas no Windows). */
function decodificar(buffer) {
    const utf8 = buffer.toString('utf8');
    return utf8.includes('�') ? buffer.toString('latin1') : utf8;
}

const ehPlanilha = (buffer, nome) => /\.(xlsx|xls)$/i.test(String(nome || '')) || (buffer.length > 3 && buffer[0] === 0x50 && buffer[1] === 0x4b);

/** Lê o arquivo (CSV ou XLSX) do relatório de liberações. */
function lerArquivo(buffer, nome = '') {
    const b = Buffer.isBuffer(buffer) ? buffer : Buffer.from(String(buffer || ''));
    if (!b.length) throw new ErroLeitura('O arquivo está vazio.');
    if (ehPlanilha(b, nome)) {
        let livro;
        try { livro = XLSX.read(b, { type: 'buffer', cellDates: true }); } catch (e) { throw new ErroLeitura('Não foi possível abrir a planilha.'); }
        const aba = livro.Sheets[livro.SheetNames[0]];
        return interpretarLinhas(XLSX.utils.sheet_to_json(aba, { header: 1, raw: true, defval: '' }));
    }
    return interpretarLinhas(lerCsv(decodificar(b)));
}

module.exports = { lerArquivo, interpretarLinhas, lerCsv, numero, data, identificador, COLUNAS, COLUNAS_RELATORIO, ErroLeitura };
