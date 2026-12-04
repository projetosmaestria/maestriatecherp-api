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
// Relatório baixado do painel do Mercado Pago em português (Seu dinheiro > Relatórios > Liberações): sem SOURCE_ID,
// RECORD_TYPE e saldo por linha. A 1ª linha de dados (sem descrição nem referência) é o saldo inicial e a última (sem
// data) é a linha de totais (o líquido creditado dela é o saldo final). Cabeçalho comparado sem acentos.
const COLUNAS_PT = {
    CODIGO_DE_REFERENCIA: 'referenciaExterna', TARIFA_DO_MERCADO_PAGO_OU_DO_MERCADO_LIVRE: 'tarifaMarketplace', DESCRICAO: 'descricao',
    CUSTO_DE_ENVIO: 'tarifaFrete', CUSTO_DE_OFERECER_DESCONTO: 'cupomVendedor', VALOR_BRUTO_DA_OPERACAO: 'valorBruto',
    TARIFA_POR_OFERECER_PARCELAMENTO_SEM_JUROS: 'tarifaParcelamento', DATA_DE_LIBERACAO: 'data', VALOR_LIQUIDO_DEBITADO: 'valorDebito',
    VALOR_LIQUIDO_CREDITADO: 'valorCredito', ID_DO_PEDIDO: 'pedidoExterno',
    // Colunas que o painel pode acrescentar (não vistas no exemplo de 11/11/2026): lidas se vierem
    ID_DA_OPERACAO_NO_MERCADO_PAGO: 'pagamentoId', NUMERO_DA_OPERACAO_NO_MERCADO_PAGO: 'pagamentoId', ID_DO_PACOTE: 'carrinhoExterno',
    ID_DO_CARRINHO: 'carrinhoExterno', IMPOSTOS: 'impostos', SALDO: 'saldo', PARCELAS: 'parcelas', MEIO_DE_PAGAMENTO: 'meioPagamento',
};
// O mesmo relatório do painel com o idioma da conta em inglês (25/11/2026): os títulos são os da API (EXTERNAL_REFERENCE,
// MP_FEE_AMOUNT, DESCRIPTION, GROSS_AMOUNT, NET_CREDIT_AMOUNT...), mas a data se chama RELEASE_DATE e não há RECORD_TYPE,
// SOURCE_ID nem saldo por linha: 1ª linha = saldo inicial e última = totais, como no português. Fora de COLUNAS porque
// COLUNAS_RELATORIO (as colunas pedidas à API) não pode ter nomes que a API não conhece.
const COLUNAS_PAINEL_EN = { RELEASE_DATE: 'data' };
// Todos os nomes conhecidos (os idiomas podem vir misturados no mesmo cabeçalho; não há nome repetido entre os mapas)
const TODAS_COLUNAS = { ...COLUNAS, ...COLUNAS_PAINEL_EN, ...COLUNAS_PT };
// Formato do arquivo (marketplace_arquivo.LAYOUT): EN = relatório da API (com RECORD_TYPE); PT = painel em português;
// PI = painel em inglês. A chave do movimento leva a descrição, que muda com o idioma: a importação recusa misturar
// formatos no mesmo período da mesma conta (conciliacao.js).
const NOMES_LAYOUT = { EN: 'relatório da API (em inglês)', PT: 'arquivo do painel em português', PI: 'arquivo do painel em inglês' };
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

// Sem aspas, sem acentos e sem sobras de BOM no começo (ex.: "ï»¿" quando um arquivo UTF-8 é lido como Latin-1)
const semAcento = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const normalizarCabecalho = (c) => semAcento(texto(c).replace(/^[^A-Za-z0-9]+|"+$/g, '')).toUpperCase().replace(/[\s-]+/g, '_');

/** Grupo (venda) do movimento: pedido, carrinho ou referência numérica (o painel repete o pedido na referência). */
function grupoDoMovimento(m) {
    const ref = String(m.referenciaExterna || '').trim();
    return String(m.pedidoExterno || m.carrinhoExterno || (/^\d{6,30}$/.test(ref) ? ref : '')).slice(0, 40);
}

/** Número da conta do Mercado Pago no nome do arquivo do painel (reserve-release-<conta>-manual-...). */
function contaDoNome(nome) {
    const m = String(nome || '').match(/(?:release|liberac\w*)[-_](\d{5,20})(?:[-_.]|$)/i);
    return m ? m[1] : '';
}

/**
 * Interpreta a matriz (primeira linha = cabeçalho). Devolve { movimentos, conferencia, avisos, colunas }.
 */
function interpretarLinhas(matriz) {
    const linhas = (matriz || []).filter((l) => Array.isArray(l) && l.some((c) => texto(c) !== ''));
    if (!linhas.length) throw new ErroLeitura('O arquivo está vazio.');
    const cabecalho = linhas[0].map(normalizarCabecalho);
    // Idioma do cabeçalho (só para as mensagens): o que tiver mais títulos conhecidos
    const emPt = cabecalho.filter((nome) => COLUNAS_PT[nome]).length;
    const emEn = cabecalho.filter((nome) => COLUNAS[nome] || COLUNAS_PAINEL_EN[nome]).length;
    const pt = emPt > emEn;
    const posicao = {};
    cabecalho.forEach((nome, i) => { if (TODAS_COLUNAS[nome] && posicao[TODAS_COLUNAS[nome]] === undefined) posicao[TODAS_COLUNAS[nome]] = i; });
    if (cabecalho.includes('DATE')) posicao.data = cabecalho.indexOf('DATE'); // relatório da API: DATE vale mais que RELEASE_DATE
    // Arquivo do painel (qualquer idioma): sem RECORD_TYPE e sem DATE (o painel usa DATA DE LIBERAÇÃO ou RELEASE_DATE)
    const painel = posicao.tipoRegistro === undefined && !cabecalho.includes('DATE');
    const layout = painel ? (pt ? 'PT' : 'PI') : 'EN';

    const faltam = [];
    if (posicao.data === undefined) faltam.push(pt ? 'DATA DE LIBERAÇÃO' : 'DATE ou RELEASE_DATE');
    if (posicao.descricao === undefined && posicao.tipoRegistro === undefined) faltam.push(pt ? 'DESCRIÇÃO' : 'DESCRIPTION ou RECORD_TYPE');
    if (posicao.valorCredito === undefined && posicao.valorDebito === undefined && posicao.valorBruto === undefined) {
        faltam.push(pt ? 'VALOR LÍQUIDO CREDITADO, VALOR LÍQUIDO DEBITADO ou VALOR BRUTO DA OPERAÇÃO' : 'NET_CREDIT_AMOUNT, NET_DEBIT_AMOUNT ou GROSS_AMOUNT');
    }
    if (faltam.length) {
        throw new ErroLeitura(`O arquivo não parece o relatório de liberações do Mercado Pago (cabeçalho em inglês ou em português na primeira linha). Faltam as colunas: ${faltam.join('; ')}.`);
    }
    const avisos = [];
    if (posicao.pedidoExterno === undefined && posicao.referenciaExterna === undefined) avisos.push(pt ? 'Sem as colunas ID DO PEDIDO e CÓDIGO DE REFERÊNCIA: as vendas não poderão ser casadas com os pedidos.' : 'Sem as colunas ORDER_ID e EXTERNAL_REFERENCE: as vendas não poderão ser casadas com os pedidos.');
    if (posicao.saldo === undefined && !painel) avisos.push('Sem a coluna BALANCE_AMOUNT: o saldo de cada movimento não será conferido.');
    // O relatório do painel deixa escolher as colunas: sem a do parcelamento, o líquido das vendas com parcelamento sem
    // juros não fecha (ficam em "Verificar no SAX") até importar de novo o relatório com ela (26/11/2026, rsconnect)
    if (posicao.tarifaParcelamento === undefined) {
        avisos.push(`O relatório não traz a coluna ${pt ? 'TARIFA POR OFERECER PARCELAMENTO SEM JUROS' : 'FINANCING_FEE_AMOUNT'}: as vendas com parcelamento sem juros ficarão em "Verificar no MaestriaTech". Gere o relatório no Mercado Pago incluindo essa coluna e importe de novo (os movimentos pendentes do período são substituídos).`);
    }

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
        for (const v of VALORES) m[v] = r2(numero(val(v)));
        m.saldo = posicao.saldo === undefined || texto(val('saldo')) === '' ? null : r2(numero(val('saldo')));
        if (painel && !m.descricao && !texto(val('referenciaExterna')) && !texto(val('pedidoExterno'))) {
            // Painel (português ou inglês): 1ª linha sem descrição nem referência = saldo inicial; linha sem data = totais (saldo final)
            const valor = r2(m.valorCredito - Math.abs(m.valorDebito));
            if (!texto(val('data'))) { saldoFinal = valor; continue; }
            if (saldoInicial === null && !movimentos.length) { saldoInicial = valor; continue; }
        }
        m.pedidoExterno = identificador(val('pedidoExterno'));
        m.referenciaExterna = texto(val('referenciaExterna')).slice(0, 100);
        m.tipo = tipos.tipoDaLiberacao(m);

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
        m.grupo = grupoDoMovimento(m);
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
    if (conferencia.confere === false) avisos.push(`A conferência do arquivo não fecha: saldo inicial + créditos − débitos = ${calculado.toFixed(2)}, mas o saldo final do arquivo é ${saldoFinal.toFixed(2)}.`);
    return {
        movimentos, conferencia, avisos, colunas: cabecalho.filter(Boolean), layout,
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
    let r;
    if (ehPlanilha(b, nome)) {
        let livro;
        try { livro = XLSX.read(b, { type: 'buffer', cellDates: true }); } catch (e) { throw new ErroLeitura('Não foi possível abrir a planilha.'); }
        const aba = livro.Sheets[livro.SheetNames[0]];
        r = interpretarLinhas(XLSX.utils.sheet_to_json(aba, { header: 1, raw: true, defval: '' }));
    } else r = interpretarLinhas(lerCsv(decodificar(b)));
    return { ...r, numeroConta: contaDoNome(nome) };
}

module.exports = {
    lerArquivo, interpretarLinhas, lerCsv, numero, data, identificador, grupoDoMovimento, contaDoNome, COLUNAS, COLUNAS_PT, COLUNAS_PAINEL_EN, COLUNAS_RELATORIO, NOMES_LAYOUT, ErroLeitura,
};
