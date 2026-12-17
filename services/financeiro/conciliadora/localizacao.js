const { QueryTypes } = require('sequelize');
const db_financeiro = require('../../../databases/sq_financeiro');
const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Conciliadora — localização dos pagamentos nos lançamentos de cartão (cartao_mvtos), somente leitura.
 *
 * Porta as regras de uControladorConciliadora.localizarRegistros/populaCDS do SAX desktop, com as consultas
 * em lote (o desktop faz uma consulta por pagamento). Para cada pagamento da Conciliadora:
 *   1. vínculo já gravado (item_conciliacao_conciliadora de conciliação não estornada) OU
 *      PIX (regra da web, diferente do desktop — ver abaixo);
 *      demais: DOC_CARTAO = Nsu + AUTORIZACAO_CARTAO = Autorizacao + PARCELA (Parcela 0 vale 1);
 *   2. sem nada (e não PIX): NSU preenchido no lançamento = Nsu, ou lançamento sem NSU com a mesma autorização,
 *      sempre com a mesma parcela;
 *   3. nenhum, mais de um ou um só com diferença de valor acima da margem: vínculo manual
 *      (conciliacao_manual_conciliadora), se houver; senão, não localizado.
 * Situação final (como o desktop, exceto o vínculo manual com diferença, que a web aceita): LOCALIZADO quando
 * sobra um lançamento com valor dentro da margem (ou, entre
 * vários, um de valor igual); senão NAO_LOCALIZADO. No desktop, "localizado com diferença" nunca chega à tela: o
 * lançamento com diferença acima da margem vira não localizado. A web mantém a situação e acrescenta o motivo e
 * o lançamento candidato, para o usuário entender o que falta.
 *
 * Comparações seguem o MySQL do desktop (latin1, sem diferenciar maiúsculas e ignorando espaços à direita).
 *
 * PIX: o desktop exige data do lançamento = data do pagamento e autorização = Terminal, mas a Conciliadora manda o
 * Terminal "Não Informado" na maioria dos PIX e o lançamento é feito na data da venda (eletran2015, set–nov/2026: só
 * 34% dos PIX conciliados batiam; o resto era ligado à mão). Na web: lançamento da filial com o mesmo valor bruto na
 * data da venda (sem nenhum, na data do pagamento); a autorização = Terminal só quando o Terminal vem informado; entre
 * os achados, ficam os de cartão com "PIX" no nome, se houver. Lançamento já conciliado ou com vínculo manual para
 * outro pagamento não entra (na mesma simulação: 92% certos, 0 errados com esse filtro de ocupados).
 */

const P = () => bancoEmpresa.prefixo();
const FIN = () => `${P()}_financeiro`;
const PRI = () => `${P()}_principal`;
const LOTE = 1000;
// Terminal que a Conciliadora manda quando não sabe a maquininha (comum no PIX)
const terminalInformado = (t) => !!t && !/^n(a|ã)o informado$/i.test(String(t).trim());

const texto = (v) => String(v ?? '').trim();
// Igualdade de VARCHAR do MySQL (latin1_swedish_ci, PAD SPACE): sem diferenciar maiúsculas e sem espaços à direita
const chave = (v) => (v === null || v === undefined ? null : String(v).replace(/ +$/, '').toLowerCase());
const vazio = (v) => !chave(v);
// Id do pagamento: o desktop grava "9271535947.00" e a web "9271535947"
const chaveId = (v) => String(chave(v) ?? '').replace(/\.0+$/, '');
const centavos = (v) => Math.round(Number(v || 0) * 100);
const numero = (v) => Number(v || 0);

function* lotes(lista) {
    for (let i = 0; i < lista.length; i += LOTE) yield lista.slice(i, i + LOTE);
}

const dataISO = (v) => {
    const t = texto(v);
    return /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : null;
};

/**
 * Pagamento da Conciliadora no formato da prévia. Aceita a rota atual (/ConsultaPagamento: Taxa,
 * DataPrevistaPagamento, ValorTaxaAntecipacao) e a antiga gravada nas conciliações do desktop
 * (PercentualTaxa, DataPrevistaPagto, ValorPago).
 */
function normalizar(p) {
    const liquido = numero(p.ValorLiquido);
    let antecipacao = 0;
    const nsu = texto(p.Nsu);
    const tipoTransacao = texto(p.TipoTransacao);
    const observacao = texto(p.Observacao);
    if (p.ValorTaxaAntecipacao !== undefined && p.ValorTaxaAntecipacao !== null) antecipacao = numero(p.ValorTaxaAntecipacao);
    else if (p.ValorPago !== undefined && p.ValorPago !== null && numero(p.ValorPago) > 0) antecipacao = liquido - numero(p.ValorPago);
    return {
        id: texto(p.Id),
        id_pagamento: p.IdPagamento === null || p.IdPagamento === undefined ? '' : texto(p.IdPagamento),
        refo_id: Number(p.RefoId) || 0,
        empresa: texto(p.Empresa),
        estabelecimento: texto(p.Estabelecimento),
        adquirente: texto(p.Adquirente),
        produto: texto(p.Produto),
        modalidade: texto(p.Modalidade),
        pix: texto(p.Modalidade).toUpperCase() === 'PIX',
        data_venda: dataISO(p.DataVenda),
        data_prevista: dataISO(p.DataPrevistaPagamento ?? p.DataPrevistaPagto),
        data_pagamento: dataISO(p.DataPagamento),
        resumo_venda: texto(p.ResumoVenda),
        autorizacao: texto(p.Autorizacao),
        nsu,
        tid: texto(p.Tid),
        cartao: texto(p.Cartao),
        terminal: texto(p.Terminal),
        parcela: Number(p.Parcela) || 0,
        total_parcelas: Number(p.TotalParcelas) || 0,
        valor_bruto: numero(p.ValorBruto),
        taxa: numero(p.Taxa ?? p.PercentualTaxa),
        valor_taxa: numero(p.ValorTaxa),
        outras_despesas: numero(p.OutrasDespesas),
        valor_liquido: liquido,
        valor_antecipacao: Math.round(antecipacao * 100) / 100,
        tipo_transacao: tipoTransacao,
        observacao,
        // Ajuste da adquirente (ex.: "Cancelamento · Ajuste Taxas e encargos", um por maquininha todo mês): valor negativo,
        // sem NSU; não é venda e não tem lançamento de cartão para casar
        ajuste: numero(p.ValorBruto) < 0 && nsu === '' && /cancel|ajuste|estorno|encargo|tarifa/i.test(`${tipoTransacao} ${observacao}`),
    };
}

// Só guarda o "tem": a tabela pode ser criada pelo desktop com a API no ar (guardado por empresa)
const temManualCache = bancoEmpresa.porEmpresa(() => ({ tem: false }));
async function temVinculoManual() {
    const cache = temManualCache();
    if (cache.tem) return true;
    const [r] = await db_financeiro.query(`
        SELECT COUNT(*) AS n FROM information_schema.TABLES
         WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'conciliacao_manual_conciliadora'
    `, { type: QueryTypes.SELECT, replacements: { banco: PRI() } });
    cache.tem = Number(r.n) > 0;
    return cache.tem;
}

// Mesmas junções do desktop: só entram lançamentos com título (contas_cartoes) e cartão da conta cadastrado
const SELECT_LANCAMENTOS = () => `
    SELECT DISTINCT cm.CODIGO AS mov, cm.CONTA AS conta_id, conta.NOME AS conta_nome, conta.FILIAL AS filial,
           cartao.CODIGO AS cartao_id, cartao.NOME AS cartao_nome,
           cr.CODIGO AS conta_receber_id, cr.DOCUMENTO AS documento, cr.CENTRO_CUSTO AS plano_financeiro_id,
           cr.DEPART AS centro_custo_id,
           cm.VALOR_BRUTO AS valor_bruto, cm.VALOR_LIQ AS valor_liquido, cm.JUROS AS taxa, cm.BAIXADO AS baixado,
           cm.DOC_CARTAO AS nsu, cm.AUTORIZACAO_CARTAO AS autorizacao, cm.CONTROLE_CARTAO AS controle, cm.PARCELA AS parcela,
           DATE_FORMAT(cm.DATA_LANCAMENTO, '%Y-%m-%d') AS data_lancamento, DATE_FORMAT(cm.DATA_CREDITO, '%Y-%m-%d') AS data_credito
      FROM ${FIN()}.cartao_mvtos cm
     INNER JOIN ${FIN()}.contas_cartoes cc ON cc.CARTAO = cm.CODIGO
     INNER JOIN ${FIN()}.ct_cartao cartao ON cartao.CONTA = cm.CONTA AND cartao.CARTAO = cm.CARTAO
     INNER JOIN ${FIN()}.ct_mvto conta ON conta.CODIGO = cartao.CONTA
      LEFT JOIN ${FIN()}.ct_receb cr ON cr.CODIGO = cc.CT_RECEB`;

async function lancamentos(where, replacements) {
    return db_financeiro.query(`${SELECT_LANCAMENTOS()} WHERE ${where}`, { type: QueryTypes.SELECT, replacements });
}

// Linhas do mesmo lançamento podem repetir (dois títulos ou cartão duplicado na conta): o desktop conta cada uma
const chaveLinha = (l) => `${l.mov}|${l.cartao_id}|${l.conta_receber_id}|${l.conta_id}`;
function unir(...listas) {
    const vistos = new Map();
    for (const lista of listas) for (const l of lista || []) if (!vistos.has(chaveLinha(l))) vistos.set(chaveLinha(l), l);
    return [...vistos.values()];
}
function agrupar(linhas, campo) {
    const mapa = new Map();
    for (const l of linhas) {
        const k = campo(l);
        if (!mapa.has(k)) mapa.set(k, []);
        mapa.get(k).push(l);
    }
    return mapa;
}

/**
 * Localiza os pagamentos (já normalizados) da empresa. Opções:
 *   margem                     diferença aceita no valor bruto (VALOR_MARGEM da integração)
 *   ignorarConciliacoesDesde   (só para comparar com conciliações antigas) desconsidera os vínculos dos lotes
 *                              com ID maior ou igual, como se a consulta fosse feita antes deles
 *   nsuSemZeros                NSU só de dígitos compara sem os zeros à esquerda ("38" = "0038"), como a versão
 *                              do desktop em uso até out/2026 (o fonte atual compara o texto)
 *   valorIgualEntreVarios      entre vários lançamentos, fica com o de valor bruto igual quando for um só (a versão
 *                              em uso escolhia o primeiro de valor igual; no fonte atual vários = não localizado)
 */
async function localizar(empresaId, pagamentos, {
    margem = 0, ignorarConciliacoesDesde = null, nsuSemZeros = true, valorIgualEntreVarios = true,
} = {}) {
    const chaveNsu = (v) => { const k = chave(v); return nsuSemZeros && k && /^\d+$/.test(k) ? k.replace(/^0+(?=\d)/, '') : k; };
    const filial = Number(empresaId) || 0;
    const ids = [...new Set(pagamentos.map((p) => p.id).filter(Boolean))];

    // 1. Vínculos já gravados (conciliação não estornada)
    const vinculoDe = new Map();
    for (const lote of lotes(ids)) {
        const linhas = await db_financeiro.query(`
            SELECT i.REGISTRO_CONCILIADORA_ID AS registro, i.MOVIMENTO_CARTAO_ID AS mov, c.ID AS conciliacao
              FROM ${PRI()}.item_conciliacao_conciliadora i
             INNER JOIN ${PRI()}.conciliacao_conciliadora c ON c.ID = i.CONCILIACAO_CONCILIADORA_ID
             WHERE i.REGISTRO_CONCILIADORA_ID IN (:lote) AND c.STATUS <> 'ESTORNADO'
               ${ignorarConciliacoesDesde ? 'AND c.ID < :limite' : ''}
        `, { type: QueryTypes.SELECT, replacements: { lote, limite: ignorarConciliacoesDesde } });
        for (const l of linhas) {
            const k = chave(l.registro);
            if (!vinculoDe.has(k)) vinculoDe.set(k, []);
            vinculoDe.get(k).push({ mov: l.mov, conciliacao: l.conciliacao });
        }
    }
    const movsVinculo = [...new Set([...vinculoDe.values()].flat().map((v) => v.mov))];
    const linhasVinculo = [];
    for (const lote of lotes(movsVinculo)) linhasVinculo.push(...await lancamentos('conta.FILIAL = :filial AND cm.CODIGO IN (:lote)', { filial, lote }));
    const porMov = agrupar(linhasVinculo, (l) => l.mov);

    // 2. Candidatos por NSU / autorização (cartão) e por data + valor (PIX), na filial
    const cartoes = pagamentos.filter((p) => !p.pix);
    const pix = pagamentos.filter((p) => p.pix);
    const nsus = [...new Set(cartoes.map((p) => p.nsu).filter((n) => n !== ''))];
    const auts = [...new Set(cartoes.map((p) => p.autorizacao))];
    const candidatos = [];
    // Com nsuSemZeros, busca também o NSU com zeros à esquerda (DOC_CARTAO tem até 20 caracteres; usa o índice)
    const variantes = !nsuSemZeros ? nsus : [...new Set(nsus.flatMap((n) => {
        if (!/^\d+$/.test(n)) return [n];
        const b = n.replace(/^0+(?=\d)/, '');
        return [n, ...Array.from({ length: Math.max(0, 21 - b.length) }, (_, i) => '0'.repeat(i) + b)];
    }))];
    for (const lote of lotes(variantes)) candidatos.push(...await lancamentos('conta.FILIAL = :filial AND cm.DOC_CARTAO IN (:lote)', { filial, lote }));
    for (const lote of lotes(auts)) {
        candidatos.push(...await lancamentos(
            "conta.FILIAL = :filial AND cm.AUTORIZACAO_CARTAO IN (:lote) AND COALESCE(cm.DOC_CARTAO, '') = ''", { filial, lote }));
    }
    // PIX: lançamentos da filial nas datas da venda e do pagamento com os valores dos PIX (usa o índice da data)
    const datasPixVenda = [...new Set(pix.flatMap((p) => [p.data_venda, p.data_pagamento]).filter(Boolean))];
    const valoresPix = [...new Set(pix.map((p) => (centavos(p.valor_bruto) / 100).toFixed(2)))];
    const linhasPix = [];
    for (const lote of lotes(valoresPix)) {
        if (!datasPixVenda.length) break;
        linhasPix.push(...await lancamentos(
            'conta.FILIAL = :filial AND cm.DATA_LANCAMENTO IN (:datas) AND cm.VALOR_BRUTO IN (:lote)', { filial, lote, datas: datasPixVenda }));
    }
    const pixPorDataValor = agrupar(linhasPix, (l) => `${l.data_lancamento}|${centavos(l.valor_bruto)}`);
    // Lançamentos já usados: conciliação não estornada ou vínculo manual, com o pagamento que os usa
    const usadoPor = new Map();
    const movsPix = [...new Set(linhasPix.map((l) => l.mov))];
    for (const lote of lotes(movsPix)) {
        const usados = await db_financeiro.query(`
            SELECT i.MOVIMENTO_CARTAO_ID AS mov, i.REGISTRO_CONCILIADORA_ID AS registro
              FROM ${PRI()}.item_conciliacao_conciliadora i
             INNER JOIN ${PRI()}.conciliacao_conciliadora c ON c.ID = i.CONCILIACAO_CONCILIADORA_ID
             WHERE i.MOVIMENTO_CARTAO_ID IN (:lote) AND c.STATUS <> 'ESTORNADO'
               ${ignorarConciliacoesDesde ? 'AND c.ID < :limite' : ''}
        `, { type: QueryTypes.SELECT, replacements: { lote, limite: ignorarConciliacoesDesde } });
        for (const u of usados) {
            if (!usadoPor.has(u.mov)) usadoPor.set(u.mov, new Set());
            usadoPor.get(u.mov).add(chaveId(u.registro));
        }
    }
    const porNsu = agrupar(candidatos.filter((l) => !vazio(l.nsu)), (l) => chaveNsu(l.nsu));
    const porAutSemNsu = agrupar(candidatos.filter((l) => vazio(l.nsu)), (l) => chave(l.autorizacao) ?? '\u0000');

    // 3. Vínculos manuais (tabela do desktop; bases antigas podem não ter)
    const manualDe = new Map();
    if (await temVinculoManual()) {
        for (const lote of lotes(ids)) {
            const linhas = await db_financeiro.query(`
                SELECT CONCILIADORA_ID AS registro, MOVIMENTO_CARTAO_ID AS mov
                  FROM ${PRI()}.conciliacao_manual_conciliadora WHERE CONCILIADORA_ID IN (:lote)
            `, { type: QueryTypes.SELECT, replacements: { lote } });
            for (const l of linhas) if (!manualDe.has(chave(l.registro))) manualDe.set(chave(l.registro), Number(l.mov) || 0);
        }
    }
    const movsManuais = [...new Set([...manualDe.values()].filter(Boolean))];
    const linhasManuais = [];
    // O vínculo manual não filtra a filial (como no desktop)
    for (const lote of lotes(movsManuais)) linhasManuais.push(...await lancamentos('cm.CODIGO IN (:lote)', { lote }));
    const porMovManual = agrupar(linhasManuais, (l) => l.mov);
    if (movsPix.length && await temVinculoManual()) {
        for (const lote of lotes(movsPix)) {
            const manuais = await db_financeiro.query(`
                SELECT MOVIMENTO_CARTAO_ID AS mov, CONCILIADORA_ID AS registro
                  FROM ${PRI()}.conciliacao_manual_conciliadora WHERE MOVIMENTO_CARTAO_ID IN (:lote)
            `, { type: QueryTypes.SELECT, replacements: { lote } });
            for (const u of manuais) {
                if (!usadoPor.has(u.mov)) usadoPor.set(u.mov, new Set());
                usadoPor.get(u.mov).add(chaveId(u.registro));
            }
        }
    }
    const usadoPorOutro = (l, p) => [...(usadoPor.get(l.mov) || [])].some((r) => r !== chaveId(p.id));
    const candidatosPix = (p) => {
        for (const [data, nome] of [[p.data_venda, 'pix_venda'], [p.data_pagamento, 'pix_pagamento']]) {
            if (!data) continue;
            let c = (pixPorDataValor.get(`${data}|${centavos(p.valor_bruto)}`) || []).filter((l) => !usadoPorOutro(l, p));
            if (terminalInformado(p.terminal)) c = c.filter((l) => chave(l.autorizacao) === chave(p.terminal));
            const doCartaoPix = c.filter((l) => /pix/i.test(texto(l.cartao_nome)));
            if (doCartaoPix.length) c = doCartaoPix;
            if (c.length) return { linhas: c, regra: nome };
        }
        return { linhas: [], regra: 'pix_venda' };
    };

    const m = centavos(margem);
    const diferenca = (l, valor) => Math.abs(centavos(valor) - centavos(l.valor_bruto));
    const foraDaMargem = (l, valor) => diferenca(l, valor) > 0 && diferenca(l, valor) > m;
    const naoLocalizado = (linhas, valor) => linhas.length !== 1 || foraDaMargem(linhas[0], valor);
    const DIAS_ANTES_DA_VENDA = 30;
    const lancadoAntesDaVenda = (l, p) => !!(l.data_lancamento && p.data_venda)
        && (new Date(`${p.data_venda}T00:00:00Z`) - new Date(`${l.data_lancamento}T00:00:00Z`)) / 86400000 > DIAS_ANTES_DA_VENDA;

    const vistos = new Set();
    const itens = [];
    for (const p of pagamentos) {
        // A Conciliadora pode repetir o Id entre as consultas de cartão e PIX: vale o primeiro, como no desktop
        if (vistos.has(chave(p.id))) continue;
        vistos.add(chave(p.id));

        const vinculos = vinculoDe.get(chave(p.id)) || [];
        const doVinculo = vinculos.flatMap((v) => porMov.get(v.mov) || []);
        const parcela = p.parcela === 0 ? 1 : p.parcela;
        let regra = null;
        let automaticas;
        if (p.pix) {
            ({ linhas: automaticas, regra } = candidatosPix(p));
        } else {
            automaticas = (porNsu.get(chaveNsu(p.nsu)) || []).filter((l) =>
                chave(l.autorizacao) === chave(p.autorizacao) && Number(l.parcela) === parcela);
            // NSU vazio na Conciliadora: o desktop compara DOC_CARTAO = '' (lançamentos sem NSU)
            if (p.nsu === '') {
                automaticas = (porAutSemNsu.get(chave(p.autorizacao) ?? '\u0000') || []).filter((l) =>
                    l.nsu !== null && Number(l.parcela) === parcela);
            }
            regra = 'nsu_autorizacao';
        }
        // Ajuste da adquirente: só o vínculo já gravado ou o manual (sem NSU, a autorização "000000" casaria com qualquer coisa)
        if (p.ajuste) automaticas = [];
        let linhas = unir(doVinculo, automaticas);
        if (!linhas.length && !p.pix && !p.ajuste) {
            const porNsuParcela = p.nsu === '' ? [] : (porNsu.get(chaveNsu(p.nsu)) || []).filter((l) => Number(l.parcela) === parcela);
            const porAutParcela = (porAutSemNsu.get(chave(p.autorizacao) ?? '\u0000') || []).filter((l) => Number(l.parcela) === parcela);
            linhas = unir(doVinculo, porNsuParcela, porAutParcela);
            regra = 'nsu_ou_autorizacao';
        }
        const encontradas = linhas;
        let manual = false;
        const iguais = linhas.filter((l) => centavos(l.valor_bruto) === centavos(p.valor_bruto));
        if (valorIgualEntreVarios && linhas.length > 1 && iguais.length === 1) {
            linhas = iguais;
            regra = `${regra}_valor`;
        }
        if (naoLocalizado(linhas, p.valor_bruto)) {
            const mov = manualDe.get(chave(p.id)) || 0;
            linhas = mov ? (porMovManual.get(mov) || []) : [];
            manual = !!mov;
            if (mov) regra = 'manual';
        }

        let escolhida = null;
        if (linhas.length === 1 && !foraDaMargem(linhas[0], p.valor_bruto)) escolhida = linhas[0];
        else if (linhas.length > 1) escolhida = linhas.find((l) => centavos(l.valor_bruto) === centavos(p.valor_bruto)) || null;
        // Vínculo manual com diferença acima da margem: o desktop mostra como não localizado; na web o vínculo
        // foi feito de propósito na tela ("aceitar diferença") e vale como localizado
        let diferencaAceita = false;
        if (!escolhida && manual && linhas.length === 1) {
            escolhida = linhas[0];
            diferencaAceita = true;
        }

        const item = {
            ...p, situacao: escolhida ? 'LOCALIZADO' : 'NAO_LOCALIZADO', regra: escolhida ? regra : null,
            vinculo_manual: manual, diferenca_aceita: diferencaAceita,
        };
        if (escolhida) {
            item.lancamento = lancamentoParaTela(escolhida);
            item.ja_baixado = escolhida.baixado === 'S';
            const lote = vinculos.find((v) => v.mov === escolhida.mov);
            item.conciliacao_id = lote ? lote.conciliacao : null;
            item.diferenca = (centavos(p.valor_bruto) - centavos(escolhida.valor_bruto)) / 100;
        } else {
            item.ja_baixado = false;
            // Motivo e candidato (só informativos: a situação é a mesma do desktop). O NSU curto se repete ao longo
            // dos anos: lançamento de mais de 30 dias antes da venda não pode ser deste pagamento e não é oferecido
            const base = (manual ? linhas : encontradas).filter((l) => manual || !lancadoAntesDaVenda(l, p));
            item.ocorrencias = base.length;
            if (!base.length) {
                item.motivo = 'sem_lancamento';
            } else if (base.length > 1) {
                item.motivo = 'varios_lancamentos';
                item.candidatos = base.slice(0, 5).map(lancamentoParaTela);
            } else {
                item.motivo = 'diferenca_valor';
                item.candidatos = [lancamentoParaTela(base[0])];
                item.diferenca = (centavos(p.valor_bruto) - centavos(base[0].valor_bruto)) / 100;
            }
        }
        itens.push(item);
    }
    return itens;
}

function lancamentoParaTela(l) {
    return {
        id: l.mov,
        conta_id: l.conta_id,
        conta: texto(l.conta_nome),
        cartao_id: l.cartao_id,
        cartao: texto(l.cartao_nome),
        conta_receber_id: l.conta_receber_id || 0,
        documento: texto(l.documento),
        plano_financeiro_id: Number(l.plano_financeiro_id) || 0,
        centro_custo_id: Number(l.centro_custo_id) || 0,
        valor_bruto: numero(l.valor_bruto),
        valor_liquido: numero(l.valor_liquido),
        taxa: numero(l.taxa),
        nsu: texto(l.nsu),
        autorizacao: texto(l.autorizacao),
        controle: texto(l.controle),
        parcela: Number(l.parcela) || 0,
        data_lancamento: l.data_lancamento,
        data_credito: l.data_credito,
        baixado: l.baixado === 'S',
    };
}

module.exports = { normalizar, localizar, lancamentos, lancamentoParaTela };
