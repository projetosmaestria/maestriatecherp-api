const { QueryTypes } = require('sequelize');
const db_financeiro = require('../../../databases/sq_financeiro');
const bancoEmpresa = require('../../../utils/banco_empresa');
const { lancamentos, lancamentoParaTela } = require('../conciliadora/localizacao');
const vinculoManual = require('../conciliadora/vinculo_manual');

/*
 * Iugu — localização dos pagamentos da planilha (leitor.js) nos lançamentos de cartão da conta escolhida.
 *
 * A Iugu não informa NSU nem autorização: o que identifica a venda é a coluna Código da planilha (32 caracteres). No SAX
 * o código é digitado inteiro ou só o começo, no NSU (DOC_CARTAO) ou no Controle do cartão (CONTROLE_CARTAO). Regra: o
 * NSU ou o Controle do lançamento é o código inteiro ou o começo dele com 6 caracteres ou mais (na base de referência a
 * maioria tem 6, mas há vendas digitadas com 7), na mesma parcela. Vale o trecho mais longo. O valor só confere: a Iugu
 * põe a sobra dos centavos na 1ª parcela e o SAX na última, por isso a margem.
 *
 * Nunca usa e-mail, nome, data ou valor para achar o lançamento. Lançamento feito muito antes do que a parcela permite
 * não entra: com 6 caracteres o código pode coincidir com o de uma venda antiga.
 */

const PRI = () => `${bancoEmpresa.prefixo()}_principal`;
const MARGEM = 0.05;
const MINIMO_CODIGO = 6;
const FOLGA_DIAS = 120;
const LOTE = 1000;

const consultar = (sql, replacements) => db_financeiro.query(sql, { type: QueryTypes.SELECT, replacements });
const texto = (v) => String(v ?? '').trim();
const centavos = (v) => Math.round(Number(v || 0) * 100);
const dias = (de, ate) => (new Date(`${ate}T00:00:00Z`) - new Date(`${de}T00:00:00Z`)) / 86400000;

/** Tamanho do trecho do código que está no NSU ou no Controle do lançamento (0 = não é desta fatura). */
function trechoIgual(codigo, lancamento) {
    const c = texto(codigo).toUpperCase();
    const tamanho = (v) => {
        const t = texto(v).toUpperCase();
        return t.length >= MINIMO_CODIGO && c.startsWith(t) ? t.length : 0;
    };
    return Math.max(tamanho(lancamento.nsu), tamanho(lancamento.controle));
}

const antigoDemais = (l, p) => !!l.data_lancamento && dias(l.data_lancamento, p.data_pagamento) > 31 * (p.parcela || 1) + FOLGA_DIAS;

/**
 * Escolhe o lançamento do pagamento entre os da conta. Devolve { escolhida } ou { motivo, candidatos, diferenca }.
 * Só dados em memória (testável sem banco).
 */
function escolher(p, linhas, margem = MARGEM) {
    const doCodigo = linhas.map((l) => ({ l, trecho: trechoIgual(p.id_pagamento, l) })).filter((x) => x.trecho && !antigoDemais(x.l, p));
    if (!doCodigo.length) return { motivo: 'sem_lancamento', candidatos: [] };
    const daParcela = doCodigo.filter((x) => Number(x.l.parcela) === p.parcela);
    if (!daParcela.length) return { motivo: 'parcela_diferente', candidatos: doCodigo.map((x) => x.l) };
    const maior = Math.max(...daParcela.map((x) => x.trecho));
    const melhores = daParcela.filter((x) => x.trecho === maior).map((x) => x.l);
    const dif = (l) => Math.abs(centavos(p.valor_bruto) - centavos(l.valor_bruto));
    const dentro = melhores.filter((l) => dif(l) <= centavos(margem));
    if (dentro.length === 1) return { escolhida: dentro[0] };
    if (dentro.length > 1 || melhores.length > 1) return { motivo: 'varios_lancamentos', candidatos: dentro.length ? dentro : melhores };
    return { motivo: 'diferenca_valor', candidatos: melhores, diferenca: (centavos(p.valor_bruto) - centavos(melhores[0].valor_bruto)) / 100 };
}

/** Uma linha por lançamento (as junções repetem quando ele tem mais de um título). */
function semRepetir(linhas) {
    const vistos = new Map();
    for (const l of linhas) if (!vistos.has(l.mov)) vistos.set(l.mov, l);
    return [...vistos.values()];
}

async function emLotes(valores, ler) {
    const r = [];
    for (let i = 0; i < valores.length; i += LOTE) r.push(...await ler(valores.slice(i, i + LOTE)));
    return r;
}

/** Localiza os pagamentos da planilha na conta. Mesmo formato de item da localização da Conciliadora. */
async function localizar(empresaId, contaId, pagamentos, { margem = MARGEM } = {}) {
    const filial = Number(empresaId) || 0;
    const conta = Number(contaId) || 0;
    const ids = pagamentos.map((p) => p.id);

    // Vínculos já gravados: conciliação não estornada e vínculo manual
    const gravados = new Map((await emLotes(ids, (lote) => consultar(`
        SELECT i.REGISTRO_CONCILIADORA_ID AS registro, i.MOVIMENTO_CARTAO_ID AS mov, c.ID AS conciliacao
          FROM ${PRI()}.item_conciliacao_conciliadora i
         INNER JOIN ${PRI()}.conciliacao_conciliadora c ON c.ID = i.CONCILIACAO_CONCILIADORA_ID
         WHERE i.REGISTRO_CONCILIADORA_ID IN (:lote) AND c.STATUS <> 'ESTORNADO'
    `, { lote }))).map((v) => [texto(v.registro), v]));
    const manuais = new Map();
    if (await vinculoManual.existeTabela()) {
        for (const v of await emLotes(ids, (lote) => consultar(`
            SELECT CONCILIADORA_ID AS registro, MOVIMENTO_CARTAO_ID AS mov FROM ${PRI()}.conciliacao_manual_conciliadora WHERE CONCILIADORA_ID IN (:lote)
        `, { lote }))) manuais.set(texto(v.registro), Number(v.mov) || 0);
    }
    const movs = [...new Set([...[...gravados.values()].map((v) => Number(v.mov)), ...manuais.values()].filter(Boolean))];
    const porMov = new Map(semRepetir(await emLotes(movs, (lote) => lancamentos('cm.CODIGO IN (:lote)', { lote }))).map((l) => [Number(l.mov), l]));

    // Lançamentos da conta cujo NSU ou Controle é o código ou um começo dele
    const trechos = [...new Set(pagamentos.filter((p) => !p.ajuste).flatMap((p) => {
        const c = p.id_pagamento;
        return Array.from({ length: Math.max(0, c.length - MINIMO_CODIGO + 1) }, (_, i) => c.slice(0, MINIMO_CODIGO + i));
    }))];
    const daConta = semRepetir(await emLotes(trechos, (lote) => lancamentos(
        'conta.FILIAL = :filial AND cm.CONTA = :conta AND (cm.DOC_CARTAO IN (:lote) OR cm.CONTROLE_CARTAO IN (:lote))', { filial, conta, lote })));
    // Pelos 6 primeiros caracteres, para não comparar cada pagamento com todos os lançamentos
    const porComeco = new Map();
    for (const l of daConta) {
        for (const k of new Set([l.nsu, l.controle].map((v) => texto(v).toUpperCase().slice(0, MINIMO_CODIGO)).filter((v) => v.length === MINIMO_CODIGO))) {
            if (!porComeco.has(k)) porComeco.set(k, []);
            porComeco.get(k).push(l);
        }
    }

    const itens = pagamentos.map((p) => {
        const gravado = gravados.get(p.id);
        const manual = manuais.get(p.id) || 0;
        let r = {};
        let regra = 'codigo_iugu';
        if (gravado && porMov.has(Number(gravado.mov))) r = { escolhida: porMov.get(Number(gravado.mov)) };
        else if (manual && porMov.has(manual)) { r = { escolhida: porMov.get(manual) }; regra = 'manual'; }
        else if (p.ajuste) r = { motivo: 'sem_lancamento', candidatos: [] };
        else r = escolher(p, porComeco.get(p.id_pagamento.slice(0, MINIMO_CODIGO)) || [], margem);

        const l = r.escolhida;
        const item = { ...p, situacao: l ? 'LOCALIZADO' : 'NAO_LOCALIZADO', regra: l ? regra : null, vinculo_manual: regra === 'manual', diferenca_aceita: false, ja_baixado: false };
        if (l) {
            item.lancamento = lancamentoParaTela(l);
            item.ja_baixado = l.baixado === 'S';
            item.conciliacao_id = gravado ? gravado.conciliacao : null;
            item.diferenca = (centavos(p.valor_bruto) - centavos(l.valor_bruto)) / 100;
            item.diferenca_aceita = regra === 'manual' && Math.abs(centavos(item.diferenca)) > centavos(margem);
        } else {
            item.motivo = r.motivo;
            item.ocorrencias = r.candidatos.length;
            if (r.candidatos.length) item.candidatos = r.candidatos.slice(0, 12).map(lancamentoParaTela);
            if (r.diferenca !== undefined) item.diferenca = r.diferenca;
        }
        return item;
    });
    return separarDisputados(itens);
}

/** O mesmo lançamento em aberto para duas faturas (códigos com o mesmo começo): nenhuma é baixada sem o usuário escolher. */
function separarDisputados(itens) {
    const usos = new Map();
    for (const i of itens) if (i.lancamento && !i.ja_baixado) usos.set(i.lancamento.id, (usos.get(i.lancamento.id) || 0) + 1);
    for (const i of itens) {
        if (!i.lancamento || i.ja_baixado || i.vinculo_manual || usos.get(i.lancamento.id) < 2) continue;
        i.candidatos = [i.lancamento];
        delete i.lancamento;
        Object.assign(i, { situacao: 'NAO_LOCALIZADO', regra: null, motivo: 'lancamento_disputado', ocorrencias: 1 });
    }
    return itens;
}

/** Data aproximada da venda (a planilha não traz): a Iugu libera uma parcela a cada 30 dias. Só para sugerir na busca manual. */
function vendaAproximada(p) {
    const d = new Date(`${p.data_pagamento}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 30 * (p.parcela || 1));
    return d.toISOString().slice(0, 10);
}

module.exports = { localizar, escolher, separarDisputados, trechoIgual, vendaAproximada, MARGEM };
