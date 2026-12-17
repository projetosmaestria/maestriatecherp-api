const XLSX = require('xlsx');

/*
 * Iugu — leitura da planilha de movimento da conta (XLS, XLSX ou CSV exportado no painel da Iugu), somente leitura.
 *
 * Colunas: Data, Saldo Inicial, Valor, Saldo Final, Histórico, Tipo de Movimentação, Código, Referência (e-mail e nome do
 * cliente não são usados). Cada parcela recebida tem duas linhas com a mesma Referência e o mesmo Código:
 *   "Fatura <código> Parcela: 2/6"             valor bruto (crédito)
 *   "Tarifas - Fatura <código> Parcela: 2/6"   tarifa da Iugu (débito)
 * que viram um pagamento no formato da prévia da conciliação de cartões (bruto, taxa e líquido). Tarifa sem fatura (a
 * mensal: "Tarifas - Debito ref. utilizacao do meio de pagamento...") vira ajuste da adquirente. Qualquer outra linha
 * (saque, estorno, contestação...) volta em `ignoradas`, para a tela mostrar: nunca é baixada.
 *
 * O saldo é conferido linha a linha (inicial + valor = final = inicial da próxima): planilha cortada, filtrada ou
 * alterada é recusada.
 */

const PREFIXO_ID = 'IUGU:';
const MAXIMO_LINHAS = 20000;

class ErroArquivo extends Error {}

const texto = (v) => String(v ?? '').trim();
const semAcento = (v) => texto(v).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const centavos = (v) => Math.round(v * 100);
const reais = (c) => c / 100;
const p2 = (n) => String(n).padStart(2, '0');

const COLUNAS = {
    data: ['data'], saldo_inicial: ['saldo inicial'], valor: ['valor'], saldo_final: ['saldo final'], historico: ['historico'],
    tipo: ['tipo de movimentacao', 'tipo'], codigo: ['codigo'], referencia: ['referencia'],
};
const OBRIGATORIAS = { data: 'Data', valor: 'Valor', historico: 'Histórico', codigo: 'Código', referencia: 'Referência' };

/** 1234.56, "1.234,56", "R$ -2,10" → número; vazio ou inválido → null. */
function numero(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    let t = texto(v).replace(/[R$\s]/g, '');
    if (!t) return null;
    if (t.includes(',')) t = t.lastIndexOf(',') > t.lastIndexOf('.') ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
    return /^[+-]?\d+(\.\d+)?$/.test(t) ? Number(t) : null;
}

/** Número de série do Excel, dd/mm/aaaa ou aaaa-mm-dd → aaaa-mm-dd; inválida → null. */
function dataISO(v) {
    let a; let m; let d;
    if (typeof v === 'number') {
        const s = XLSX.SSF.parse_date_code(v);
        if (!s) return null;
        [a, m, d] = [s.y, s.m, s.d];
    } else {
        const t = texto(v);
        let r = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (r) [a, m, d] = [+r[1], +r[2], +r[3]];
        else if ((r = t.match(/^(\d{2})\/(\d{2})\/(\d{4})/))) [a, m, d] = [+r[3], +r[2], +r[1]];
        else return null;
    }
    const dt = new Date(Date.UTC(a, m - 1, d));
    if (a < 2000 || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
    return `${a}-${p2(m)}-${p2(d)}`;
}

const referencia = (v) => (typeof v === 'number' ? String(Math.round(v)) : texto(v).replace(/\.0+$/, ''));

/** "Parcela: 2/6" → { parcela: 2, total: 6 }; "Parcela: Unica" (ou sem parcela) → 1 de 1. */
function parcelas(historico) {
    const r = texto(historico).match(/parcela:\s*(\d+)\s*\/\s*(\d+)/i);
    return r ? { parcela: Number(r[1]), total: Number(r[2]) } : { parcela: 1, total: 1 };
}

function linhasDaPlanilha(buffer, nome) {
    let aba;
    try {
        const csv = /\.(csv|txt)$/i.test(nome);
        // CSV como texto (raw): sem a conversão automática de data e número, que leria 03/12 como 12 de março
        let conteudo = buffer;
        if (csv) {
            conteudo = buffer.toString('utf8');
            if (conteudo.includes('�')) conteudo = buffer.toString('latin1');
        }
        const pasta = XLSX.read(conteudo, csv ? { type: 'string', raw: true } : { type: 'buffer' });
        aba = pasta.Sheets[pasta.SheetNames[0]];
    } catch (e) {
        throw new ErroArquivo('Não foi possível abrir o arquivo. Exporte de novo a planilha de movimento no painel da Iugu (XLS, XLSX ou CSV).');
    }
    return aba ? XLSX.utils.sheet_to_json(aba, { header: 1, raw: true, defval: null, blankrows: false }) : [];
}

function localizarColunas(linhas) {
    for (let n = 0; n < Math.min(linhas.length, 20); n++) {
        const titulos = linhas[n].map(semAcento);
        const pos = Object.fromEntries(Object.entries(COLUNAS).map(([c, nomes]) => [c, titulos.findIndex((t) => nomes.includes(t))]));
        if (pos.codigo >= 0 && pos.historico >= 0) {
            const faltam = Object.keys(OBRIGATORIAS).filter((c) => pos[c] < 0).map((c) => OBRIGATORIAS[c]);
            if (faltam.length) throw new ErroArquivo(`A planilha está sem a(s) coluna(s): ${faltam.join(', ')}.`);
            return { cabecalho: n, pos };
        }
    }
    throw new ErroArquivo('Esta não parece ser a planilha de movimento da Iugu: não há as colunas "Histórico" e "Código".');
}

/** Saldo encadeado, na ordem do arquivo ou na inversa (mais recente primeiro). Sem as colunas de saldo, não confere. */
function conferirSaldo(movs) {
    if (movs.some((m) => m.saldo_inicial === null || m.saldo_final === null)) {
        return { confere: null, inicial: null, final: null };
    }
    const errada = (lista) => {
        for (let i = 0; i < lista.length; i++) {
            const m = lista[i];
            if (centavos(m.saldo_inicial) + centavos(m.valor) !== centavos(m.saldo_final)) return m.linha;
            if (i && centavos(lista[i - 1].saldo_final) !== centavos(m.saldo_inicial)) return m.linha;
        }
        return 0;
    };
    const invertida = [...movs].reverse();
    const linha = errada(movs);
    const ordem = !linha ? movs : (!errada(invertida) ? invertida : null);
    if (!ordem) {
        throw new ErroArquivo(`O saldo da planilha não fecha na linha ${linha}: ela pode estar com linhas faltando ou alteradas. Exporte de novo no painel da Iugu, sem filtrar nem editar.`);
    }
    return { confere: true, inicial: ordem[0].saldo_inicial, final: ordem[ordem.length - 1].saldo_final };
}

/** Pagamento no formato da prévia (o mesmo de conciliadora/localizacao.js normalizar). */
function item(m, extra) {
    return {
        id: `${PREFIXO_ID}${m.referencia}`, id_pagamento: m.codigo, refo_id: 0, empresa: '', estabelecimento: '', adquirente: 'Iugu',
        produto: '', modalidade: '', pix: false, data_venda: null, data_prevista: null, data_pagamento: m.data, resumo_venda: '',
        autorizacao: '', nsu: m.codigo.slice(0, 6), tid: m.codigo, cartao: '', terminal: '', parcela: 0, total_parcelas: 0,
        valor_bruto: m.valor, taxa: 0, valor_taxa: 0, outras_despesas: 0, valor_liquido: m.valor, valor_antecipacao: 0,
        tipo_transacao: '', observacao: '', ajuste: false, ...extra,
    };
}

/**
 * Lê o arquivo. Devolve { itens, ignoradas, data_inicial, data_final, saldo, linhas } ou lança ErroArquivo (mensagem
 * para o usuário).
 */
function ler(buffer, nome = '') {
    const linhas = linhasDaPlanilha(buffer, nome);
    if (!linhas.length) throw new ErroArquivo('A planilha está vazia.');
    if (linhas.length > MAXIMO_LINHAS) throw new ErroArquivo(`A planilha passa de ${MAXIMO_LINHAS.toLocaleString('pt-BR')} linhas: exporte um período menor.`);
    const { cabecalho, pos } = localizarColunas(linhas);
    const valorDe = (l, c) => (pos[c] < 0 ? null : l[pos[c]]);

    const movs = [];
    const invalidas = [];
    linhas.slice(cabecalho + 1).forEach((l, i) => {
        if (l.every((v) => texto(v) === '')) return;
        const m = {
            linha: cabecalho + i + 2, data: dataISO(valorDe(l, 'data')), valor: numero(valorDe(l, 'valor')),
            saldo_inicial: numero(valorDe(l, 'saldo_inicial')), saldo_final: numero(valorDe(l, 'saldo_final')),
            historico: texto(valorDe(l, 'historico')), tipo: texto(valorDe(l, 'tipo')),
            codigo: texto(valorDe(l, 'codigo')).toUpperCase(), referencia: referencia(valorDe(l, 'referencia')),
        };
        if (!m.data || m.valor === null) invalidas.push(m.linha);
        else movs.push({ ...m, valor: reais(centavos(m.valor)) });
    });
    if (invalidas.length) throw new ErroArquivo(`Data ou valor inválido na(s) linha(s) ${invalidas.slice(0, 10).join(', ')}${invalidas.length > 10 ? '…' : ''} da planilha.`);
    if (!movs.length) throw new ErroArquivo('A planilha não tem nenhum movimento.');
    const saldo = conferirSaldo(movs);

    const faturas = new Map();
    const tarifas = [];
    const ajustes = new Map();
    const ignoradas = [];
    const ignorar = (m) => ignoradas.push({ linha: m.linha, data: m.data, valor: m.valor, historico: m.historico, tipo: m.tipo });
    for (const m of movs) {
        const h = semAcento(m.historico);
        // Referência com até 14 caracteres: o id "IUGU:<referência>" precisa caber em REGISTRO_CONCILIADORA_ID (20)
        const identificada = /^[\w-]{1,14}$/.test(m.referencia);
        if (!identificada) ignorar(m);
        else if (/^fatura\b/.test(h) && m.valor > 0 && m.codigo.length >= 6 && !faturas.has(m.referencia)) faturas.set(m.referencia, { m, taxa: 0 });
        else if (/^tarifas?\b/.test(h) && m.valor < 0) tarifas.push(m);
        else ignorar(m);
    }
    for (const m of tarifas) {
        const f = faturas.get(m.referencia);
        if (f && f.m.codigo === m.codigo) f.taxa += centavos(-m.valor);
        // Tarifa de uma fatura que não está na planilha não é despesa avulsa: a fatura traria a mesma tarifa
        else if (/^tarifas?\s*-\s*fatura\b/.test(semAcento(m.historico)) || ajustes.has(m.referencia)) ignorar(m);
        else ajustes.set(m.referencia, m);
    }

    const itens = [];
    for (const { m, taxa } of faturas.values()) {
        const p = parcelas(m.historico);
        const bruto = centavos(m.valor);
        if (taxa >= bruto) { ignorar(m); continue; }
        itens.push(item(m, {
            produto: p.total > 1 ? 'Cartão parcelado' : 'Parcela única', parcela: p.parcela, total_parcelas: p.total,
            taxa: Math.round((taxa / bruto) * 10000) / 100, valor_taxa: reais(taxa), valor_liquido: reais(bruto - taxa),
        }));
    }
    for (const m of ajustes.values()) {
        itens.push(item(m, {
            nsu: '', ajuste: true, tipo_transacao: m.tipo || 'Tarifa', observacao: m.historico.replace(/^tarifas?\s*-\s*/i, ''),
        }));
    }
    if (!itens.length) throw new ErroArquivo('A planilha não tem faturas recebidas nem tarifas da Iugu.');
    const datas = movs.map((m) => m.data).sort();
    return { itens, ignoradas: ignoradas.sort((a, b) => a.linha - b.linha), data_inicial: datas[0], data_final: datas[datas.length - 1], saldo, linhas: movs.length };
}

module.exports = { ler, ErroArquivo, PREFIXO_ID };
