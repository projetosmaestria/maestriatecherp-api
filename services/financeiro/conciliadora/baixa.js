const { QueryTypes } = require('sequelize');
const db_financeiro = require('../../../databases/sq_financeiro');
const bancoEmpresa = require('../../../utils/banco_empresa');
const baixa = require('../baixa');
const ajustes = require('./ajustes');

/*
 * Conciliadora — baixa (conciliação) e estorno dos pagamentos de cartão (fase 4).
 *
 * Reproduz as gravações do SAX desktop (uFrmCadastroConciliacaoContaReceberConciliadora.btnGravarClick e
 * uFrmConsultaConciliacaoContaReceberConciliadora.btnEstornoClick), na mesma ordem e com os mesmos valores,
 * para o desktop reconhecer e estornar o que a web concilia e vice-versa:
 *
 *   conciliar: conciliacao_conciliadora (lote) e, por pagamento,
 *     1. mv_conta: crédito do valor bruto, já conciliado na data do pagamento (DATA_MVTO = hoje, como o desktop);
 *        CENTRO_CUSTO = plano financeiro do título, LIG_ID_CENTROCUSTO = centro de custo do título
 *     2. ct_mvto: SALDO_SISTEMA e SALDO_CONCILIADO + bruto
 *     3. taxa (> 0): ct_pagar baixado e conciliado (GerarPagamento/BaixarPagamento): débito em mv_conta, saldos
 *        e contas_mvtos ('P', COD_BAIXA próprio)
 *     4. cartao_mvtos: BAIXADO, VALOR_LIQ, JUROS (o percentual), MVTO_DIN (mv_conta do bruto), MVTO_JUR (ct_pagar da taxa)
 *     5. antecipação (> 0): outro ct_pagar baixado e conciliado
 *     6. item_conciliacao_conciliadora; comissão (parâmetro ACC); apaga o vínculo manual
 *   estornar: desfaz por item baixado (bruto, taxa e antecipação), desconcilia o cartão, bloqueia a comissão e
 *     marca o lote como ESTORNADO. Lote de ajustes da adquirente (ajustes.js, sem itens): desfaz cada despesa gerada.
 *
 * Diferenças de propósito: tudo numa transação (o desktop grava item a item); os lançamentos de cartão são
 * travados (FOR UPDATE) e conferidos ainda em aberto; o COD_BAIXA é reservado com trava nomeada; o estorno
 * usa os valores lançados (VALOR do mv_conta), não o recálculo bruto × juros do desktop; e desfaz a antecipação por
 * inteiro (lançamento, contas_mvtos, saldos e ct_pagar), como a taxa — o desktop apaga só o ct_pagar e deixa o
 * lançamento e o saldo da antecipação na conta (decisão do usuário em 30/10/2026).
 * Não gera a pendência de integração Onvio do título a pagar (InserePendenciaIntegracaoOnvio do desktop: não usado).
 */

const P = () => bancoEmpresa.prefixo();
const FIN = () => `${P()}_financeiro`;
const PRI = () => `${P()}_principal`;

const HISTORICO = 'CONCILIAÇÃO EFETUADA ATRAVÉS DA MaestriaTech Conciliação';

const consultar = (sql, replacements, transaction) => db_financeiro.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements, transaction) => db_financeiro.query(sql, { replacements, transaction });
const moeda = (v) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dataBr = (iso) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '');
const p2 = (n) => String(n).padStart(2, '0');
const hoje = () => { const d = new Date(); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; };
const agora = () => { const d = new Date(); return `${hoje()} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`; };

// Mesmo erro do serviço único de baixa (a trava do COD_BAIXA também o lança)
const ErroBaixa = baixa.ErroBaixa;

/** Parâmetros da comissão (parametros do desktop): libera/bloqueia pelo cartão só com P + ACC. */
async function comissaoPeloCartao(transaction) {
    const [p] = await consultar(`SELECT TIPO_PGTO_COMIS AS tipo, LIBER_COMIS AS liberacao FROM ${PRI()}.parametros LIMIT 1`, {}, transaction);
    return !!p && String(p.tipo || '').trim() === 'P' && String(p.liberacao || '').trim() === 'ACC';
}

/*
 * Gravações de baixa (lançamento de conta, saldos, título a pagar baixado e contas_mvtos) passam pelo serviço único
 * de baixa (services/financeiro/baixa/): conta.lancar = Lanca_Conta + Saldo_Conta; gerarPagamentoBaixado =
 * GerarPagamento + BaixarPagamento; excluirPagamentoGerado desfaz a taxa/antecipação.
 */
const gerarPagamentoBaixado = (t, logs, dados) => baixa.gerarPagamentoBaixado(t, logs, { ...dados, historico: HISTORICO });

/** Contas da baixa (taxa e antecipação) de cada conta movimento. */
async function contasDaBaixa(ids, t) {
    if (!ids.length) return {};
    const linhas = await consultar(`
        SELECT CODIGO AS id, FILIAL AS filial, NOME AS nome,
               IFNULL(FORNECEDOR_CONCILIADORA_ID, 0) AS fornecedor, IFNULL(PLANO_FINANCEIR_CONCILIADORA_ID, 0) AS plano_taxa,
               IFNULL(CENTRO_CUSTO_CONCILIADORA_ID, 0) AS centro_taxa, IFNULL(TIPO_PAGAMENTO_CONCILIADORA_ID, 0) AS tipo_pagamento,
               IFNULL(PLANO_ANTECIPA_CONCILIADORA_ID, 0) AS plano_antecipacao, IFNULL(CENTRO_ANTECIPA_CONCILIADORA_ID, 0) AS centro_antecipacao
          FROM ${FIN()}.ct_mvto WHERE CODIGO IN (:ids)
    `, { ids }, t);
    return Object.fromEntries(linhas.map((l) => [l.id, l]));
}

const comTravaCodBaixa = baixa.banco.comTravaCodBaixa;

/**
 * Concilia os pagamentos (itens da prévia, já conferidos: localizados, em aberto e sem pendência).
 * Devolve { conciliacao_id, itens, logs } — os logs do desktop são gravados pelo controller depois do commit.
 */
async function conciliar({ empresa, inicio, fim, itens, conteudoJson }) {
    return comTravaCodBaixa(async () => {
        const t = await db_financeiro.transaction();
        const logs = [];
        try {
            const movs = itens.map((i) => i.lancamento.id);
            // Trava os lançamentos e confere que continuam em aberto (o desktop pode ter baixado no meio tempo)
            const atuais = await consultar(`SELECT CODIGO AS id, BAIXADO AS baixado, MVTO_DIN AS din FROM ${FIN()}.cartao_mvtos WHERE CODIGO IN (:movs) FOR UPDATE`, { movs }, t);
            const baixados = atuais.filter((a) => a.baixado === 'S' || Number(a.din) > 0).map((a) => a.id);
            if (baixados.length) throw new ErroBaixa(409, `Lançamento(s) de cartão já baixado(s) por outra pessoa: ${baixados.join(', ')}. Consulte de novo.`, { baixados });
            const ids = itens.map((i) => i.id);
            const repetidos = await consultar(`
                SELECT i.REGISTRO_CONCILIADORA_ID AS registro, c.ID AS lote FROM ${PRI()}.item_conciliacao_conciliadora i
                  JOIN ${PRI()}.conciliacao_conciliadora c ON c.ID = i.CONCILIACAO_CONCILIADORA_ID
                 WHERE i.REGISTRO_CONCILIADORA_ID IN (:ids) AND c.STATUS <> 'ESTORNADO'
            `, { ids }, t);
            if (repetidos.length) {
                throw new ErroBaixa(409, `Pagamento(s) já conciliado(s) em outro lote: ${repetidos.map((r) => `${r.registro} (lote ${r.lote})`).join(', ')}.`, { repetidos });
            }

            const contas = await contasDaBaixa([...new Set(itens.map((i) => i.lancamento.conta_id))], t);
            const comissao = await comissaoPeloCartao(t);
            const [lote] = await executar(`
                INSERT INTO ${PRI()}.conciliacao_conciliadora (EMPRESA_ID, DATA_PAGAMENTO_INICIO, DATA_PAGAMENTO_FINAL, DATA_PROCESSAMENTO, CONTEUDO_JSON, STATUS)
                VALUES (:empresa, :inicio, :fim, :agora, :json, 'PROCESSADO')
            `, { empresa, inicio, fim, agora: agora(), json: conteudoJson }, t);

            const feitos = [];
            for (const i of itens) {
                const l = i.lancamento;
                const c = contas[l.conta_id];
                const data = i.data_pagamento;
                // 1-2. Valor bruto
                const mvBruto = await baixa.conta.lancar(t, { conta: l.conta_id, tipo: 'C', valor: i.valor_bruto, historico: HISTORICO, plano: l.plano_financeiro_id, centro: l.centro_custo_id, data: hoje(), conciliacao: data });
                // 3. Taxa
                let pagarTaxa = 0;
                if (i.valor_taxa > 0) {
                    pagarTaxa = await gerarPagamentoBaixado(t, logs, {
                        data, centro: c.centro_taxa, valor: i.valor_taxa, plano: c.plano_taxa, filial: c.filial, fornecedor: c.fornecedor,
                        conta: l.conta_id, tipoPagamento: c.tipo_pagamento, documento: String(l.id),
                    });
                }
                // 4. Lançamento de cartão
                await executar(`UPDATE ${FIN()}.cartao_mvtos SET BAIXADO = 'S', VALOR_LIQ = :liquido, JUROS = :juros, MVTO_DIN = :din, MVTO_JUR = :jur WHERE CODIGO = :id`,
                    { liquido: i.valor_liquido, juros: i.taxa, din: mvBruto, jur: pagarTaxa, id: l.id }, t);
                // 5. Antecipação
                let pagarAntecipacao = 0;
                if (i.valor_antecipacao > 0) {
                    pagarAntecipacao = await gerarPagamentoBaixado(t, logs, {
                        data, centro: c.centro_antecipacao, valor: i.valor_antecipacao, plano: c.plano_antecipacao, filial: c.filial, fornecedor: c.fornecedor,
                        conta: l.conta_id, tipoPagamento: c.tipo_pagamento, documento: String(l.id),
                    });
                }
                // 6. Vínculo, log, comissão e vínculo manual
                await executar(`
                    INSERT INTO ${PRI()}.item_conciliacao_conciliadora (CONCILIACAO_CONCILIADORA_ID, MOVIMENTO_CARTAO_ID, REGISTRO_CONCILIADORA_ID, CONTA_PAGAR_ANTECIPACAO_ID)
                    VALUES (:lote, :mov, :registro, :antecipacao)
                `, { lote, mov: l.id, registro: i.id, antecipacao: pagarAntecipacao || null }, t);
                logs.push(['1', `BAIXA DE CARTÃO RECEBIDO - MaestriaTech Conciliação - Código: ${l.id}; Data da conciliação.: ${dataBr(data)}; Valor: ${moeda(i.valor_bruto)}`
                    + ` Título Original: ${l.conta_receber_id} / Plano: ${l.plano_financeiro_id} / Centro Custo: ${l.centro_custo_id} Conciliadora ID: ${i.id}`]);
                if (comissao) {
                    await executar(`UPDATE ${PRI()}.comis_pgto SET LIBERADO = 'S', DATA_LIB = :data WHERE CARTAO_MVTOS_ID = :mov`, { data, mov: l.id }, t);
                }
                await executar(`DELETE FROM ${PRI()}.conciliacao_manual_conciliadora WHERE CONCILIADORA_ID = :registro`, { registro: i.id }, t)
                    .catch((e) => { if (!/doesn't exist/i.test(e.message)) throw e; });
                feitos.push({ id: i.id, movimento_cartao_id: l.id, mv_conta: mvBruto, ct_pagar_taxa: pagarTaxa, ct_pagar_antecipacao: pagarAntecipacao });
            }
            logs.push(['1', `CONCILIAÇÃO MaestriaTech EFETUADA - ${lote}`]);
            await t.commit();
            return { conciliacao_id: lote, itens: feitos, logs };
        } catch (erro) {
            await t.rollback().catch(() => {});
            throw erro;
        }
    });
}

/** Itens do lote com o que o estorno precisa (mesma consulta da tela de consulta do desktop). */
async function itensDoLote(lote, t) {
    return consultar(`
        SELECT icc.ID AS item_id, icc.MOVIMENTO_CARTAO_ID AS mov, icc.REGISTRO_CONCILIADORA_ID AS registro, icc.CONTA_PAGAR_ANTECIPACAO_ID AS antecipacao,
               cm.BAIXADO AS baixado, cm.VALOR_BRUTO AS valor_bruto, cm.VALOR_LIQ AS valor_liquido, cm.JUROS AS juros, cm.PARCELA AS parcela,
               cm.MVTO_DIN AS din, cm.MVTO_JUR AS jur, cartao.CONTA AS conta_id, conta.NOME AS conta, cartao.NOME AS cartao,
               MIN(cr.CODIGO) AS conta_receber_id, MIN(cr.DOCUMENTO) AS documento, IFNULL(cp.VALOR, 0) AS valor_antecipacao
          FROM ${PRI()}.item_conciliacao_conciliadora icc
          LEFT JOIN ${FIN()}.cartao_mvtos cm ON cm.CODIGO = icc.MOVIMENTO_CARTAO_ID
          LEFT JOIN ${FIN()}.contas_cartoes cc ON cc.CARTAO = cm.CODIGO
          LEFT JOIN ${FIN()}.ct_cartao cartao ON cartao.CONTA = cm.CONTA AND cartao.CARTAO = cm.CARTAO
          LEFT JOIN ${FIN()}.ct_mvto conta ON conta.CODIGO = cartao.CONTA
          LEFT JOIN ${FIN()}.ct_receb cr ON cr.CODIGO = cc.CT_RECEB
          LEFT JOIN ${FIN()}.ct_pagar cp ON cp.CODIGO = icc.CONTA_PAGAR_ANTECIPACAO_ID
         WHERE icc.CONCILIACAO_CONCILIADORA_ID = :lote
         GROUP BY icc.ID, icc.MOVIMENTO_CARTAO_ID, icc.REGISTRO_CONCILIADORA_ID, icc.CONTA_PAGAR_ANTECIPACAO_ID, cm.BAIXADO, cm.VALOR_BRUTO, cm.VALOR_LIQ,
                  cm.JUROS, cm.PARCELA, cm.MVTO_DIN, cm.MVTO_JUR, cartao.CONTA, conta.NOME, cartao.NOME, cp.VALOR
         ORDER BY icc.ID
    `, { lote }, t);
}

/** Desfaz um ct_pagar gerado pela baixa: lançamento(s) de débito, saldos, contas_mvtos e o título. */
const desfazerPagamento = (t, codigo) => baixa.excluirPagamentoGerado(t, codigo);

/** Estorna o lote (btnEstornoClick do desktop). Devolve { itens, logs }. */
async function estornar(lote) {
    const t = await db_financeiro.transaction();
    const logs = [];
    try {
        const [conc] = await consultar(`
            SELECT ID AS id, STATUS AS status, IF(CONTEUDO_JSON LIKE :prefixo, CONTEUDO_JSON, NULL) AS json_ajustes
              FROM ${PRI()}.conciliacao_conciliadora WHERE ID = :lote FOR UPDATE
        `, { lote, prefixo: `${ajustes.PREFIXO_JSON}%` }, t);
        if (!conc) throw new ErroBaixa(404, `Conciliação ${lote} não encontrada.`);
        if (conc.status === 'ESTORNADO') throw new ErroBaixa(409, 'Conciliação estornada anteriormente!');
        // Lote de ajustes da adquirente: sem itens; desfaz as despesas (título, lançamento, saldos e contas_mvtos)
        if (conc.json_ajustes) {
            const titulos = await ajustes.estornarItens(t, conc.json_ajustes, logs);
            await executar(`UPDATE ${PRI()}.conciliacao_conciliadora SET STATUS = 'ESTORNADO' WHERE ID = :lote`, { lote }, t);
            logs.push(['5', `ESTORNO DOS AJUSTES DA ADQUIRENTE MaestriaTech - ${lote}`]);
            await t.commit();
            return { itens: titulos, logs, ajustes: true };
        }
        const itens = await itensDoLote(lote, t);
        const movs = itens.map((i) => i.mov).filter(Boolean);
        if (movs.length) await consultar(`SELECT CODIGO FROM ${FIN()}.cartao_mvtos WHERE CODIGO IN (:movs) FOR UPDATE`, { movs }, t);
        const comissao = await comissaoPeloCartao(t);
        const estornados = [];
        for (const i of itens) {
            if (i.baixado !== 'S') continue;
            // Valor bruto: tira o lançamento e acerta os saldos pelo valor lançado
            if (Number(i.din) > 0) {
                await baixa.conta.excluir(t, i.din);
            }
            // Taxa e antecipação: lançamento de débito (saldos pelo valor lançado), contas_mvtos e o ct_pagar
            if (Number(i.jur) > 0) await desfazerPagamento(t, i.jur);
            if (Number(i.antecipacao) > 0) {
                // O item deixa de apontar para o ct_pagar antes, por causa da chave estrangeira
                await executar(`UPDATE ${PRI()}.item_conciliacao_conciliadora SET CONTA_PAGAR_ANTECIPACAO_ID = NULL WHERE ID = :item`, { item: i.item_id }, t);
                await desfazerPagamento(t, i.antecipacao);
            }
            logs.push(['3', `EXCLUSÃO DO PAGAMENTO DE JUROS REFERENTE AO ESTORNO DO CARTAO - MaestriaTech Conciliação - Código: ${i.mov}; Valor: ${moeda(i.valor_bruto)}`]);
            await executar(`UPDATE ${FIN()}.cartao_mvtos SET BAIXADO = 'N', MVTO_DIN = 0, MVTO_JUR = 0 WHERE CODIGO = :id`, { id: i.mov }, t);
            logs.push(['5', `ESTORNO DA BAIXA DO CARTÃO - Código: ${i.mov}; Valor: ${moeda(i.valor_bruto)}`]);
            if (comissao) {
                await executar(`UPDATE ${PRI()}.comis_pgto SET LIBERADO = 'N', DATA_LIB = '0000-00-00' WHERE CARTAO_MVTOS_ID = :mov AND COMIS_PAGA = 0`, { mov: i.mov }, t);
            }
            estornados.push(i.mov);
        }
        await executar(`UPDATE ${PRI()}.conciliacao_conciliadora SET STATUS = 'ESTORNADO' WHERE ID = :lote`, { lote }, t);
        logs.push(['5', `ESTORNO DA CONCILIAÇÃO MaestriaTech - ${lote}`]);
        await t.commit();
        return { itens: estornados, logs };
    } catch (erro) {
        await t.rollback().catch(() => {});
        throw erro;
    }
}

/**
 * Lotes de conciliação da empresa (os mais recentes primeiro), com quantidade e valor dos itens. Lote de ajustes da
 * adquirente: tipo 'ajustes', itens e valor das despesas lidos do CONTEUDO_JSON.
 */
async function lotes(empresa, { limite = 50 } = {}) {
    const lista = await consultar(`
        SELECT c.ID AS id, c.EMPRESA_ID AS empresa, DATE_FORMAT(c.DATA_PAGAMENTO_INICIO, '%Y-%m-%d') AS data_inicial,
               DATE_FORMAT(c.DATA_PAGAMENTO_FINAL, '%Y-%m-%d') AS data_final, DATE_FORMAT(c.DATA_PROCESSAMENTO, '%Y-%m-%d %H:%i') AS processado_em,
               c.STATUS AS status, COUNT(i.ID) AS itens, IFNULL(SUM(cm.VALOR_BRUTO), 0) AS valor_bruto, c.CONTEUDO_JSON LIKE :prefixo AS de_ajustes
          FROM ${PRI()}.conciliacao_conciliadora c
          LEFT JOIN ${PRI()}.item_conciliacao_conciliadora i ON i.CONCILIACAO_CONCILIADORA_ID = c.ID
          LEFT JOIN ${FIN()}.cartao_mvtos cm ON cm.CODIGO = i.MOVIMENTO_CARTAO_ID
         WHERE c.EMPRESA_ID = :empresa
         GROUP BY c.ID, c.EMPRESA_ID, c.DATA_PAGAMENTO_INICIO, c.DATA_PAGAMENTO_FINAL, c.DATA_PROCESSAMENTO, c.STATUS
         ORDER BY c.ID DESC LIMIT :limite
    `, { empresa, limite: Number(limite) || 50, prefixo: `${ajustes.PREFIXO_JSON}%` });
    const deAjustes = lista.filter((l) => Number(l.de_ajustes) === 1).map((l) => l.id);
    const jsons = deAjustes.length
        ? new Map((await consultar(`SELECT ID AS id, CONTEUDO_JSON AS json FROM ${PRI()}.conciliacao_conciliadora WHERE ID IN (:ids)`, { ids: deAjustes })).map((r) => [r.id, r.json]))
        : new Map();
    return lista.map(({ de_ajustes: _, ...l }) => {
        const r = jsons.has(l.id) ? ajustes.resumoDoLote(jsons.get(l.id)) : null;
        return r ? { ...l, tipo: 'ajustes', itens: r.itens, valor_bruto: 0, valor_despesas: r.valor } : { ...l, tipo: 'pagamentos' };
    });
}

/** Itens de um lote de ajustes da adquirente (null quando o lote é de pagamentos). */
async function itensDeAjustes(lote) {
    const [c] = await consultar(`SELECT CONTEUDO_JSON AS json FROM ${PRI()}.conciliacao_conciliadora WHERE ID = :lote AND CONTEUDO_JSON LIKE :prefixo`,
        { lote, prefixo: `${ajustes.PREFIXO_JSON}%` });
    return c ? ajustes.itensDoLote(c.json) : null;
}

/** Lotes da empresa em que o pagamento entrou, inclusive os estornados (como item conciliado ou ajuste lançado). */
async function lotesDoPagamento(empresa, registro) {
    const itens = await consultar(`SELECT DISTINCT c.ID AS id FROM ${PRI()}.item_conciliacao_conciliadora i
          JOIN ${PRI()}.conciliacao_conciliadora c ON c.ID = i.CONCILIACAO_CONCILIADORA_ID
         WHERE i.REGISTRO_CONCILIADORA_ID = :registro AND c.EMPRESA_ID = :empresa`, { registro, empresa });
    const deAjustes = await consultar(`SELECT ID AS id, CONTEUDO_JSON AS json FROM ${PRI()}.conciliacao_conciliadora
         WHERE EMPRESA_ID = :empresa AND CONTEUDO_JSON LIKE :prefixo`, { empresa, prefixo: `${ajustes.PREFIXO_JSON}%` });
    const alvo = ajustes.chaveId(registro);
    const comAjuste = deAjustes.filter((l) => ((ajustes.lerLote(l.json) || {}).itens || []).some((x) => ajustes.chaveId(x.id) === alvo));
    return [...new Set([...itens, ...comAjuste].map((l) => Number(l.id)))];
}

module.exports = { ErroBaixa, conciliar, estornar, lotes, lotesDoPagamento, itensDoLote, itensDeAjustes, HISTORICO };
