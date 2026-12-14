const { QueryTypes } = require('sequelize');
const db_financeiro = require('../../../databases/sq_financeiro');
const bancoEmpresa = require('../../../utils/banco_empresa');
const baixa = require('../baixa');

/*
 * Conciliadora — ajustes da adquirente lançados como despesa (ex.: "Cancelamento · Ajuste Taxas e encargos" que a
 * Sicredi cobra todo mês por maquininha). O ajuste não tem venda nem lançamento de cartão: cada um vira um título a
 * pagar já baixado e conciliado na conta de cartão escolhida, pelo mesmo caminho da taxa da conciliação
 * (baixa.gerarPagamentoBaixado do serviço único: ct_pagar pago, débito em mv_conta conciliado na data do pagamento do
 * ajuste, saldos e contas_mvtos), com o fornecedor, o plano, o centro e o tipo de pagamento da taxa da conta.
 *
 * Onde fica o vínculo: um lote próprio em conciliacao_conciliadora (STATUS PROCESSADO), SEM linhas em
 * item_conciliacao_conciliadora. Os ajustes e os títulos gerados ficam no CONTEUDO_JSON do lote:
 *   {"tipo":"ajustes_adquirente","conta":<ct_mvto>,"itens":[{ ...pagamento, ct_pagar, valor_despesa, documento }]}
 * Motivo (estorno do desktop, uFrmConsultaConciliacaoContaReceberConciliadora.btnEstornoClick): a consulta dos itens
 * faz LEFT JOIN em cartao_mvtos; um item com MOVIMENTO_CARTAO_ID = 0 vem com BAIXADO nulo (≠ 'N') e é processado:
 *   - apaga só o ct_pagar de CONTA_PAGAR_ANTECIPACAO_ID (TContaPagar.Excluir), deixando o débito em mv_conta, o
 *     contas_mvtos e o saldo da conta (e a chave estrangeira FK_ANTECIPACAO_CONCILIADORA_CONTA_PAGAR barra a exclusão);
 *   - com o parâmetro de comissão P + ACC, roda "update comis_pgto set liberado = 'N' where cartao_mvtos_id = 0 and
 *     comis_paga = 0", bloqueando TODAS as comissões em aberto que não são de cartão.
 * Sem itens, o estorno do desktop só marca o lote como ESTORNADO (e grava o log): a despesa continua inteira e
 * coerente (título pago, lançamento e saldo). Por isso o ajuste conta como lançado enquanto o lote não for estornado
 * OU o título gerado ainda existir — assim um lote estornado pelo desktop não deixa lançar a mesma despesa de novo.
 * O JSON é gravado só com ASCII (acentos em \uXXXX): a coluna é latin1 e o desktop regrava o texto ao estornar.
 */

const P = () => bancoEmpresa.prefixo();
const FIN = () => `${P()}_financeiro`;
const PRI = () => `${P()}_principal`;
const PUB = () => `${P()}_publico`;

const TIPO_LOTE = 'ajustes_adquirente';
const PREFIXO_JSON = `{"tipo":"${TIPO_LOTE}"`;
const ErroBaixa = baixa.ErroBaixa;

const consultar = (sql, replacements, transaction) => db_financeiro.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements, transaction) => db_financeiro.query(sql, { replacements, transaction });
const texto = (v) => String(v ?? '').trim();
const r2 = (v) => Math.round(Number(v || 0) * 100) / 100;
const moeda = (v) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
const p2 = (n) => String(n).padStart(2, '0');
const agora = () => {
    const d = new Date();
    return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
};
// Id do pagamento: o desktop grava "9271535947.00" e a web "9271535947"
const chaveId = (v) => texto(v).toLowerCase().replace(/\.0+$/, '');

const ehJsonDeAjustes = (json) => typeof json === 'string' && json.startsWith(PREFIXO_JSON);
function lerLote(json) {
    if (!ehJsonDeAjustes(json)) return null;
    try {
        const o = JSON.parse(json);
        return o && o.tipo === TIPO_LOTE && Array.isArray(o.itens) ? o : null;
    } catch (e) {
        return null;
    }
}
const jsonAscii = (o) => JSON.stringify(o).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

/** Documento do título: "AJ " + resumo de venda (ou o Id do ajuste), no tamanho de ct_pagar.DOCUMENTO (30). */
const documentoDe = (i) => `AJ ${texto(i.resumo_venda) || texto(i.id)}`.slice(0, 30);
const valorDe = (i) => r2(Math.abs(Number(i.valor_bruto) || 0));
const dataDe = (i) => i.data_pagamento || i.data_prevista || null;
const historicoDe = (i) => ['Ajuste da adquirente', texto(i.tipo_transacao), texto(i.observacao),
    texto(i.resumo_venda) ? `resumo de venda ${texto(i.resumo_venda)}` : `Id ${texto(i.id)}`, 'MaestriaTech Conciliação'].filter(Boolean).join(' - ');

/**
 * Ajustes da empresa já lançados como despesa, por chaveId do ajuste: { lote, status, lote_estornado, ct_pagar,
 * conta_id, conta, documento, valor, data }. Vale o lote não estornado ou, estornado (pelo desktop), com o título ainda
 * existente.
 */
async function lancados(empresa, ids, t) {
    const mapa = new Map();
    const procurados = new Set((ids || []).map(chaveId).filter(Boolean));
    if (!procurados.size) return mapa;
    const lotes = await consultar(`
        SELECT ID AS id, STATUS AS status, CONTEUDO_JSON AS json FROM ${PRI()}.conciliacao_conciliadora
         WHERE EMPRESA_ID = :empresa AND CONTEUDO_JSON LIKE :prefixo ORDER BY ID
    `, { empresa: Number(empresa) || 0, prefixo: `${PREFIXO_JSON}%` }, t);
    const achados = [];
    for (const l of lotes) {
        const o = lerLote(l.json);
        if (!o) continue;
        for (const it of o.itens) {
            if (procurados.has(chaveId(it.id)) && Number(it.ct_pagar) > 0) {
                achados.push({ registro: it.id, lote: l.id, status: l.status, ct_pagar: Number(it.ct_pagar), conta_id: Number(o.conta) || 0, valor: r2(it.valor_despesa), data: dataDe(it) });
            }
        }
    }
    if (!achados.length) return mapa;
    const titulos = new Map((await consultar(`SELECT CODIGO AS codigo, DOCUMENTO AS documento FROM ${FIN()}.ct_pagar WHERE CODIGO IN (:cps)`,
        { cps: [...new Set(achados.map((a) => a.ct_pagar))] }, t)).map((r) => [Number(r.codigo), r]));
    const contas = new Map((await consultar(`SELECT CODIGO AS id, NOME AS nome FROM ${FIN()}.ct_mvto WHERE CODIGO IN (:ids)`,
        { ids: [...new Set(achados.map((a) => a.conta_id))] }, t)).map((r) => [Number(r.id), texto(r.nome)]));
    for (const a of achados) {
        const tit = titulos.get(a.ct_pagar);
        if (a.status === 'ESTORNADO' && !tit) continue;
        mapa.set(chaveId(a.registro), {
            lote: a.lote, status: a.status, lote_estornado: a.status === 'ESTORNADO', ct_pagar: a.ct_pagar, titulo_existe: !!tit,
            documento: tit ? texto(tit.documento) : '', conta_id: a.conta_id, conta: contas.get(a.conta_id) || '', valor: a.valor, data: a.data,
        });
    }
    return mapa;
}

/**
 * Contas de cartão da filial (conta movimento ativa com cartão ativo, como as pendências da integração) com a
 * configuração da taxa e os nomes. `integrando` = cartões marcados para integrar com a Conciliadora.
 */
async function contas(empresa) {
    const linhas = await consultar(`
        SELECT m.CODIGO AS id, m.NOME AS nome,
               IFNULL(m.FORNECEDOR_CONCILIADORA_ID, 0) AS fornecedor_id, IFNULL(m.PLANO_FINANCEIR_CONCILIADORA_ID, 0) AS plano_id,
               IFNULL(m.CENTRO_CUSTO_CONCILIADORA_ID, 0) AS centro_id, IFNULL(m.TIPO_PAGAMENTO_CONCILIADORA_ID, 0) AS tipo_pagamento_id,
               MAX(COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), f.RAZAO_SOCIAL)) AS fornecedor, MAX(pf.NOME) AS plano, MAX(cc.NOME) AS centro,
               MAX(tr.NOME) AS tipo_pagamento, SUM(c.INTEGRAR_CONCILIADORA = 'S') AS integrando
          FROM ${FIN()}.ct_mvto m
          JOIN ${FIN()}.ct_cartao c ON c.CONTA = m.CODIGO AND IFNULL(c.ATIVO, 'S') = 'S'
          LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = m.FORNECEDOR_CONCILIADORA_ID
          LEFT JOIN ${PRI()}.plano_financeiro pf ON pf.CODIGO = m.PLANO_FINANCEIR_CONCILIADORA_ID
          LEFT JOIN ${PRI()}.centro_custo cc ON cc.CODIGO = m.CENTRO_CUSTO_CONCILIADORA_ID
          LEFT JOIN ${FIN()}.tip_rece tr ON tr.CODIGO = m.TIPO_PAGAMENTO_CONCILIADORA_ID
         WHERE m.FILIAL = :empresa AND m.ATIVA = 'S'
         GROUP BY m.CODIGO, m.NOME, m.FORNECEDOR_CONCILIADORA_ID, m.PLANO_FINANCEIR_CONCILIADORA_ID, m.CENTRO_CUSTO_CONCILIADORA_ID, m.TIPO_PAGAMENTO_CONCILIADORA_ID
         ORDER BY m.NOME
    `, { empresa: Number(empresa) || 0 });
    return linhas.map((l) => ({
        id: Number(l.id), nome: texto(l.nome), integrando: Number(l.integrando) || 0,
        fornecedor_id: Number(l.fornecedor_id) || 0, fornecedor: texto(l.fornecedor), plano_id: Number(l.plano_id) || 0, plano: texto(l.plano),
        centro_id: Number(l.centro_id) || 0, centro: texto(l.centro), tipo_pagamento_id: Number(l.tipo_pagamento_id) || 0, tipo_pagamento: texto(l.tipo_pagamento),
        // Mesma exigência da taxa na conciliação (o centro de custo é opcional, como no desktop)
        taxa_configurada: Number(l.fornecedor_id) > 0 && Number(l.plano_id) > 0 && Number(l.tipo_pagamento_id) > 0,
    }));
}

/**
 * Plano financeiro e centro de custo escolhidos na janela de lançamento (opcionais: sem eles valem os da conta).
 * `plano` = código > 0 (conta de lançamento ativa); `centro` = undefined (o da conta), 0 (sem centro) ou código ativo.
 * Devolve { plano_id, plano, centro_id, centro } ou lança 422 com a lista dos problemas.
 */
async function escolhas(conta, { plano, centro }) {
    const r = { plano_id: conta.plano_id, plano: conta.plano, centro_id: conta.centro_id, centro: conta.centro };
    const problemas = [];
    if (plano !== undefined && Number(plano) !== conta.plano_id) {
        const [p] = await consultar(`SELECT CODIGO AS id, TRIM(NOME) AS nome FROM ${PRI()}.plano_financeiro WHERE CODIGO = :c AND TIPO = 'O' AND IFNULL(ATIVO, 'S') = 'S'`, { c: Number(plano) || 0 });
        if (p) Object.assign(r, { plano_id: Number(p.id), plano: texto(p.nome) });
        else problemas.push(`o plano financeiro ${Number(plano) || '(não informado)'} não existe, está inativo ou não é uma conta de lançamento (operacional)`);
    }
    if (centro !== undefined && Number(centro) !== conta.centro_id) {
        if (!(Number(centro) > 0)) Object.assign(r, { centro_id: 0, centro: '' });
        else {
            const [c] = await consultar(`SELECT CODIGO AS id, TRIM(NOME) AS nome FROM ${PRI()}.centro_custo WHERE CODIGO = :c AND IFNULL(ATIVO, 'S') = 'S'`, { c: Number(centro) });
            if (c) Object.assign(r, { centro_id: Number(c.id), centro: texto(c.nome) });
            else problemas.push(`o centro de custo ${Number(centro)} não existe ou está inativo`);
        }
    }
    if (problemas.length) throw new ErroBaixa(422, `Nenhum ajuste foi lançado: ${problemas.join('; ')}. Escolha outro e tente de novo.`, { problemas });
    return r;
}

/**
 * Lança os ajustes (itens da prévia, já conferidos pelo controller: grupo "ajustes") como despesa na conta de cartão.
 * `plano`/`centro` opcionais trocam, só neste lançamento, o plano financeiro e o centro de custo da taxa da conta.
 * Tudo numa transação, com a trava do COD_BAIXA. Devolve { conciliacao_id, itens: [{ id, ct_pagar, valor }], logs, total, conta, plano_id, plano, centro_id, centro }.
 */
async function lancar({ empresa, inicio, fim, itens, conta: contaId, plano, centro }) {
    const conta = (await contas(empresa)).find((c) => c.id === Number(contaId));
    if (!conta) throw new ErroBaixa(422, `A conta movimento ${Number(contaId) || '(não informada)'} não é uma conta de cartão ativa desta empresa. Escolha a conta de cartão onde a adquirente debitou os ajustes.`);
    // O plano da conta só é exigido quando a janela não escolheu outro
    const falta = [conta.fornecedor_id ? '' : 'o fornecedor', conta.plano_id || Number(plano) > 0 ? '' : 'o plano financeiro', conta.tipo_pagamento_id ? '' : 'o tipo de pagamento'].filter(Boolean);
    if (falta.length) {
        throw new ErroBaixa(422, `A conta movimento ${conta.id} - ${conta.nome} está sem ${falta.join(', ')} da taxa da Conciliadora. Configure a conta movimento ${conta.id} (seção "Conciliadora") e tente de novo.`, { conta: conta.id, configurar: true });
    }
    const esc = await escolhas(conta, { plano, centro });
    const semData = itens.filter((i) => !dataDe(i));
    if (semData.length) throw new ErroBaixa(422, `Ajuste(s) sem data de pagamento: ${semData.map((i) => i.resumo_venda || i.id).join(', ')}.`);

    return baixa.banco.comTravaCodBaixa(async () => {
        const t = await db_financeiro.transaction();
        const logs = [];
        try {
            // Conferência dentro da trava: outro usuário (ou outra aba) pode ter lançado no meio tempo
            const ja = await lancados(empresa, itens.map((i) => i.id), t);
            if (ja.size) {
                const lista = itens.filter((i) => ja.has(chaveId(i.id))).map((i) => `${i.resumo_venda || i.id} (lote ${ja.get(chaveId(i.id)).lote})`);
                throw new ErroBaixa(409, `Ajuste(s) já lançado(s) como despesa: ${lista.join(', ')}. Consulte de novo.`, { lancados: lista });
            }
            const feitos = [];
            for (const i of itens) {
                const valor = valorDe(i);
                const documento = documentoDe(i);
                const data = dataDe(i);
                const ctPagar = await baixa.gerarPagamentoBaixado(t, logs, {
                    data, centro: esc.centro_id, valor, plano: esc.plano_id, filial: Number(empresa), fornecedor: conta.fornecedor_id,
                    conta: conta.id, tipoPagamento: conta.tipo_pagamento_id, documento, historico: historicoDe(i),
                });
                logs.push(['1', `DESPESA DE AJUSTE DA ADQUIRENTE - MaestriaTech Conciliação - Título: ${ctPagar}; Documento: ${documento}; Data do pagamento: ${dataBr(data)}; Valor: ${moeda(valor)}; Plano: ${esc.plano_id}; Centro: ${esc.centro_id || "sem centro"}; Conciliadora ID: ${i.id}`]);
                feitos.push({ item: i, ct_pagar: ctPagar, valor, documento });
            }
            const json = jsonAscii({
                tipo: TIPO_LOTE, conta: conta.id, plano: esc.plano_id, centro: esc.centro_id,
                itens: feitos.map((f) => ({ ...f.item, ct_pagar: f.ct_pagar, valor_despesa: f.valor, documento: f.documento })),
            });
            const [lote] = await executar(`
                INSERT INTO ${PRI()}.conciliacao_conciliadora (EMPRESA_ID, DATA_PAGAMENTO_INICIO, DATA_PAGAMENTO_FINAL, DATA_PROCESSAMENTO, CONTEUDO_JSON, STATUS)
                VALUES (:empresa, :inicio, :fim, :agora, :json, 'PROCESSADO')
            `, { empresa, inicio, fim, agora: agora(), json }, t);
            logs.push(['1', `LANÇAMENTO DE AJUSTES DA ADQUIRENTE MaestriaTech - ${lote}`]);
            await t.commit();
            return {
                conciliacao_id: lote, logs, conta, ...esc,
                itens: feitos.map((f) => ({ id: f.item.id, ct_pagar: f.ct_pagar, valor: f.valor, documento: f.documento })),
                total: r2(feitos.reduce((s, f) => s + f.valor, 0)),
            };
        } catch (erro) {
            await t.rollback().catch(() => {});
            throw erro;
        }
    });
}

/** Itens de um lote de ajustes (null se o lote não é de ajustes), com a situação de cada título gerado. */
async function itensDoLote(json, t) {
    const o = lerLote(json);
    if (!o) return null;
    const cps = o.itens.map((i) => Number(i.ct_pagar)).filter(Boolean);
    const titulos = new Map(cps.length ? (await consultar(`
        SELECT CODIGO AS codigo, DOCUMENTO AS documento, VALOR AS valor, VALOR_PAGO AS pago FROM ${FIN()}.ct_pagar WHERE CODIGO IN (:cps)
    `, { cps }, t)).map((r) => [Number(r.codigo), r]) : []);
    const [conta] = await consultar(`SELECT NOME AS nome FROM ${FIN()}.ct_mvto WHERE CODIGO = :c`, { c: Number(o.conta) || 0 }, t);
    return o.itens.map((i) => {
        const tit = titulos.get(Number(i.ct_pagar));
        return {
            ajuste: true, registro: texto(i.id), resumo_venda: texto(i.resumo_venda), tipo_transacao: texto(i.tipo_transacao), observacao: texto(i.observacao),
            data_pagamento: dataDe(i), valor_bruto: Number(i.valor_bruto) || 0, valor_despesa: r2(i.valor_despesa), ct_pagar: Number(i.ct_pagar) || 0,
            documento: tit ? texto(tit.documento) : texto(i.documento), titulo_existe: !!tit, conta_id: Number(o.conta) || 0, conta: conta ? texto(conta.nome) : '',
        };
    });
}

/** Resumo de um lote de ajustes para a lista de lotes: { itens, valor } (valor = soma das despesas). */
function resumoDoLote(json) {
    const o = lerLote(json);
    if (!o) return null;
    return { itens: o.itens.length, valor: r2(o.itens.reduce((s, i) => s + (Number(i.valor_despesa) || 0), 0)) };
}

/** Estorno (dentro da transação do estorno do lote): desfaz cada título gerado pelo serviço único. */
async function estornarItens(t, json, logs) {
    const o = lerLote(json);
    if (!o) return [];
    const desfeitos = [];
    for (const i of o.itens) {
        const ct = Number(i.ct_pagar) || 0;
        if (!ct) continue;
        const [tit] = await consultar(`SELECT CODIGO AS codigo FROM ${FIN()}.ct_pagar WHERE CODIGO = :ct FOR UPDATE`, { ct }, t);
        if (!tit) continue;
        await baixa.excluirPagamentoGerado(t, ct);
        logs.push(['3', `EXCLUSÃO DA DESPESA DE AJUSTE DA ADQUIRENTE - MaestriaTech Conciliação - Título: ${ct}; Documento: ${texto(i.documento)}; Valor: ${moeda(i.valor_despesa)}; Conciliadora ID: ${texto(i.id)}`]);
        desfeitos.push(ct);
    }
    return desfeitos;
}

module.exports = {
    TIPO_LOTE, PREFIXO_JSON, chaveId, ehJsonDeAjustes, lerLote, jsonAscii, documentoDe, historicoDe,
    lancados, contas, lancar, itensDoLote, resumoDoLote, estornarItens,
};
