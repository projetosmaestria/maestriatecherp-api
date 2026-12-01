const helper = require('../../utils/helper.util');
const contasAcesso = require('../../services/financeiro/contas_acesso');
const { comum } = require('../vendas/painel_vendas');

const { filiaisDoUsuario, consultar, dataValida, iso, n, r2, P } = comum;

/*
 * CRM e BI > Financeiro > Fluxo de caixa realizado (SAX Web).
 *
 *   GET /fluxo_caixa_realizado?data_inicial=&data_final=&filial=&contas=1,2&agrupar=dia|semana|mes
 *
 * Recebido e pago pela mesma regra da view fluxo_caixa_realizado do desktop (relatório 150 - Fluxo de caixa):
 *   - Recebimentos: títulos a receber pagos (VALOR_PAGO pela DATA_PGTO), sem desconto, cartório, caução ou
 *     inadimplência e que não foram agrupados, menos o valor bruto dos cartões usados para pagá-los;
 *   - Cartões: movimentos de cartão baixados (VALOR_BRUTO pela DATA_CREDITO);
 *   - Cheques recebidos (não cancelados) e cheques emitidos, pela DATA_BAIXA;
 *   - Pagamentos: títulos a pagar pagos (VALOR_PAGO pela DATA_PGTO), sem inadimplência e não agrupados.
 * Diferente da view, separa por empresa (títulos pela FILIAL; cartões e cheques pela empresa da conta).
 * Saldo conciliado de cada conta = créditos − débitos conciliados (mv_conta) até a data, como em Contas movimento.
 * "contas" limita só os saldos (os títulos não têm conta).
 *
 * Permissão 150 - Fluxo de caixa (Aba Financeiro > Movimentação): .01 Acessar. Quem não é supervisor vê só as
 * empresas liberadas para ele.
 */

const PERMISSAO = '150.01';
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Movimentação &gt; 150 - Fluxo de caixa';
const TIPOS_CONTA = { B: 'Bancária', C: 'Caixa', F: 'Financeira', T: 'Transição' }; // como em Contas movimento
const fin = () => `${P()}_financeiro`;
const pri = () => `${P()}_principal`;
const SEM_DATA = (c) => `(${c} IS NULL OR ${c} IN ('0000-00-00', '1899-12-30'))`;

function chavePeriodo(agrupar, coluna) {
    if (agrupar === 'mes') return `DATE_FORMAT(${coluna}, '%Y-%m')`;
    // Semana começando na segunda-feira
    if (agrupar === 'semana') return `DATE_FORMAT(DATE_SUB(${coluna}, INTERVAL WEEKDAY(${coluna}) DAY), '%Y-%m-%d')`;
    return `DATE_FORMAT(${coluna}, '%Y-%m-%d')`;
}

/** Lista das chaves de período entre ini e fim. */
function periodos(agrupar, ini, fim) {
    const lista = [];
    const d = new Date(`${ini}T12:00:00`);
    const f = new Date(`${fim}T12:00:00`);
    if (agrupar === 'mes') {
        d.setDate(1);
        while (d <= f) { lista.push(iso(d).slice(0, 7)); d.setMonth(d.getMonth() + 1); }
    } else if (agrupar === 'semana') {
        d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
        while (d <= f) { lista.push(iso(d)); d.setDate(d.getDate() + 7); }
    } else {
        while (d <= f) { lista.push(iso(d)); d.setDate(d.getDate() + 1); }
    }
    return lista;
}

module.exports.painel = async function (req, res) {
    try {
        if (!(await helper.verificarPermissao(PERMISSAO, req.userId))) {
            return res.status(403).json({ message: `Você não tem permissão para consultar o fluxo de caixa.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar Acessar (${PERMISSAO})</small>` });
        }
        const q = req.query;
        const hoje = iso(new Date());
        let ini = dataValida(q.data_inicial) ? q.data_inicial : `${hoje.slice(0, 8)}01`;
        let fim = dataValida(q.data_final) ? q.data_final : hoje;
        if (fim < ini) [ini, fim] = [fim, ini];
        const dias = Math.round((new Date(fim) - new Date(ini)) / 86400000) + 1;
        if (dias > 366 * 3) return res.status(422).json({ message: 'Escolha um período de até três anos.' });
        const agrupar = ['dia', 'semana', 'mes'].includes(q.agrupar) ? q.agrupar : (dias <= 62 ? 'dia' : dias <= 190 ? 'semana' : 'mes');

        const tudo = helper.ehSupervisor(req.supervisor) || req.restrito;
        let filiais = await filiaisDoUsuario(req, tudo);
        const filial = /^\d+$/.test(String(q.filial || '')) ? Number(q.filial) : null;
        if (filial !== null) {
            if (filiais && !filiais.includes(filial)) return res.status(403).json({ message: 'Esta empresa não está liberada para você.' });
            filiais = [filial];
        }
        if (filiais && !filiais.length) filiais = [-1];
        const r = { ini, fim, filiais: filiais || [] };
        const porFilial = (col) => (filiais ? ` AND ${col} IN (:filiais)` : '');

        // Contas (com o filtro de empresa, as liberadas ao usuário em Contas do colaborador e as escolhidas)
        const contasPedidas = String(q.contas || '').split(',').map((c) => c.trim()).filter((c) => /^\d+$/.test(c)).map(Number);
        const contas = await consultar(`SELECT c.CODIGO codigo, TRIM(c.NOME) nome, c.TIPO_CONTA tipo, c.FILIAL filial, c.ATIVA ativa
              FROM ${fin()}.ct_mvto c WHERE c.CODIGO <> 0${porFilial('c.FILIAL')}${await contasAcesso.condicao(req, 'c.CODIGO')} ORDER BY c.ATIVA DESC, c.NOME`, r);
        const contasUsadas = contas.filter((c) => !contasPedidas.length || contasPedidas.includes(c.codigo)).map((c) => c.codigo);
        r.contas = contasUsadas.length ? contasUsadas : [-1];

        const kR = chavePeriodo(agrupar, 'cr.DATA_PGTO');
        const kP = chavePeriodo(agrupar, 'cp.DATA_PGTO');
        const kC = chavePeriodo(agrupar, 'cm.DATA_CREDITO');
        const kH = chavePeriodo(agrupar, 'ch.DATA_BAIXA');
        const kM = chavePeriodo(agrupar, 'mv.DATA_CONCILIACAO');
        const cartaoDoTitulo = `(SELECT COALESCE(SUM(x.VALOR_BRUTO), 0) FROM ${fin()}.cartao_mvtos x
              JOIN ${fin()}.contas_cartoes cc ON cc.CARTAO = x.CODIGO
              JOIN ${fin()}.ct_cartao c ON c.CARTAO = x.CARTAO AND c.CONTA = x.CONTA
             WHERE cc.CT_RECEB = cr.CODIGO)`;
        const recebidosWhere = `cr.VALOR_PAGO > 0 AND cr.DATA_PGTO BETWEEN :ini AND :fim AND ${SEM_DATA('cr.DATA_DESCONTO')} AND ${SEM_DATA('cr.CARTORIO')}
              AND ${SEM_DATA('cr.CAUCAO')} AND ${SEM_DATA('cr.INADIMPLENCIA')} AND IFNULL(cr.AGRUP_DESTINO, 0) = 0${porFilial('cr.FILIAL')}`;
        const pagosWhere = `cp.VALOR_PAGO > 0 AND cp.DATA_PGTO BETWEEN :ini AND :fim AND ${SEM_DATA('cp.INADIMPLENCIA')} AND IFNULL(cp.AGRUP_DESTINO, 0) = 0${porFilial('cp.FILIAL')}`;

        const [receb, cartoes, cheques, emitidos, pagos, saldosAntes, movContas, planosR, planosP] = await Promise.all([
            consultar(`SELECT ${kR} k, SUM(cr.VALOR_PAGO - ${cartaoDoTitulo}) valor FROM ${fin()}.ct_receb cr WHERE ${recebidosWhere} GROUP BY k`, r),
            consultar(`SELECT ${kC} k, SUM(cm.VALOR_BRUTO) valor FROM ${fin()}.cartao_mvtos cm LEFT JOIN ${fin()}.ct_mvto ct ON ct.CODIGO = cm.CONTA
                        WHERE cm.BAIXADO <> 'N' AND cm.DATA_CREDITO BETWEEN :ini AND :fim${porFilial('ct.FILIAL')} GROUP BY k`, r),
            consultar(`SELECT ${kH} k, SUM(ch.VALOR) valor FROM ${fin()}.cheques ch LEFT JOIN ${fin()}.ct_mvto ct ON ct.CODIGO = ch.CONTA_DEPOSITO
                        WHERE ch.SITUACAO <> 'C' AND ch.DATA_BAIXA BETWEEN :ini AND :fim${porFilial('ct.FILIAL')} GROUP BY k`, r),
            consultar(`SELECT ${kH} k, SUM(ch.VALOR) valor FROM ${fin()}.che_emit ch LEFT JOIN ${fin()}.ct_mvto ct ON ct.CODIGO = ch.CONTA
                        WHERE ch.DATA_BAIXA BETWEEN :ini AND :fim${porFilial('ct.FILIAL')} GROUP BY k`, r),
            consultar(`SELECT ${kP} k, SUM(cp.VALOR_PAGO) valor FROM ${fin()}.ct_pagar cp WHERE ${pagosWhere} GROUP BY k`, r),
            consultar(`SELECT mv.CONTA conta, SUM(IF(mv.CREDITO_DEBITO = 'C', ROUND(mv.VALOR, 2), -ROUND(mv.VALOR, 2))) saldo
                         FROM ${fin()}.mv_conta mv WHERE mv.CODIGO <> 0 AND mv.CONCILIADO = 'S' AND mv.DATA_CONCILIACAO < :ini
                          AND mv.DATA_CONCILIACAO > '1900-01-01' AND mv.CONTA IN (:contas) GROUP BY mv.CONTA`, r),
            consultar(`SELECT mv.CONTA conta, ${kM} k, SUM(IF(mv.CREDITO_DEBITO = 'C', ROUND(mv.VALOR, 2), 0)) creditos, SUM(IF(mv.CREDITO_DEBITO = 'D', ROUND(mv.VALOR, 2), 0)) debitos
                         FROM ${fin()}.mv_conta mv WHERE mv.CODIGO <> 0 AND mv.CONCILIADO = 'S' AND mv.DATA_CONCILIACAO BETWEEN :ini AND :fim
                          AND mv.CONTA IN (:contas) GROUP BY mv.CONTA, k`, r),
            consultar(`SELECT cr.CENTRO_CUSTO cs_id, MAX(IFNULL(NULLIF(TRIM(pf.NOME), ''), 'Sem plano financeiro')) nome, SUM(cr.VALOR_PAGO - ${cartaoDoTitulo}) valor
                         FROM ${fin()}.ct_receb cr LEFT JOIN ${pri()}.plano_financeiro pf ON pf.CODIGO = cr.CENTRO_CUSTO
                        WHERE ${recebidosWhere} GROUP BY cs_id ORDER BY valor DESC LIMIT 12`, r),
            consultar(`SELECT cp.CENTRO_CUSTO cs_id, MAX(IFNULL(NULLIF(TRIM(pf.NOME), ''), 'Sem plano financeiro')) nome, SUM(cp.VALOR_PAGO) valor
                         FROM ${fin()}.ct_pagar cp LEFT JOIN ${pri()}.plano_financeiro pf ON pf.CODIGO = cp.CENTRO_CUSTO
                        WHERE ${pagosWhere} GROUP BY cs_id ORDER BY valor DESC LIMIT 12`, r),
        ]);

        // Série por período
        const chaves = periodos(agrupar, ini, fim);
        const mapa = (lista) => new Map(lista.map((l) => [l.k, n(l.valor)]));
        const mR = mapa(receb), mC = mapa(cartoes), mH = mapa(cheques), mE = mapa(emitidos), mP = mapa(pagos);
        const saldoInicialContas = new Map(saldosAntes.map((s) => [s.conta, n(s.saldo)]));
        let saldoInicial = [...saldoInicialContas.values()].reduce((s, v) => s + v, 0);
        const movPorPeriodo = new Map();
        const movPorConta = new Map();
        for (const m of movContas) {
            movPorPeriodo.set(m.k, (movPorPeriodo.get(m.k) || 0) + n(m.creditos) - n(m.debitos));
            const c = movPorConta.get(m.conta) || { creditos: 0, debitos: 0 };
            c.creditos += n(m.creditos); c.debitos += n(m.debitos);
            movPorConta.set(m.conta, c);
        }
        let saldo = saldoInicial;
        const serie = chaves.map((k) => {
            const recebido = (mR.get(k) || 0) + (mC.get(k) || 0) + (mH.get(k) || 0);
            const pago = (mP.get(k) || 0) + (mE.get(k) || 0);
            saldo += movPorPeriodo.get(k) || 0;
            return { periodo: k, recebido: r2(recebido), pago: r2(pago), resultado: r2(recebido - pago), saldo_conciliado: r2(saldo) };
        });

        const soma = (m) => [...m.values()].reduce((s, v) => s + v, 0);
        const recebido = soma(mR) + soma(mC) + soma(mH);
        const pago = soma(mP) + soma(mE);
        const contasSaida = contas.filter((c) => contasUsadas.includes(c.codigo)).map((c) => {
            const inicial = saldoInicialContas.get(c.codigo) || 0;
            const m = movPorConta.get(c.codigo) || { creditos: 0, debitos: 0 };
            return {
                codigo: c.codigo, nome: c.nome, tipo: TIPOS_CONTA[c.tipo] || c.tipo, filial: c.filial, ativa: c.ativa,
                saldo_inicial: r2(inicial), creditos: r2(m.creditos), debitos: r2(m.debitos), saldo_final: r2(inicial + m.creditos - m.debitos),
            };
        }).filter((c) => c.saldo_inicial || c.creditos || c.debitos || contasPedidas.includes(c.codigo));

        res.json({
            data_inicial: ini, data_final: fim, agrupar,
            resumo: {
                recebido: r2(recebido), pago: r2(pago), resultado: r2(recebido - pago),
                saldo_inicial: r2(saldoInicial), saldo_final: r2(saldo),
                composicao: {
                    recebimentos: r2(soma(mR)), cartoes: r2(soma(mC)), cheques_recebidos: r2(soma(mH)),
                    pagamentos: r2(soma(mP)), cheques_emitidos: r2(soma(mE)),
                },
            },
            serie, contas: contasSaida,
            contas_disponiveis: contas.map((c) => ({ codigo: c.codigo, nome: c.nome, tipo: TIPOS_CONTA[c.tipo] || c.tipo, ativa: c.ativa })),
            contas_escolhidas: contasPedidas,
            planos_recebidos: planosR.map((p) => ({ id: n(p.cs_id), nome: p.nome, valor: r2(p.valor) })),
            planos_pagos: planosP.map((p) => ({ id: n(p.cs_id), nome: p.nome, valor: r2(p.valor) })),
        });
    } catch (erro) {
        console.error('Erro em fluxo_caixa_realizado:', erro);
        res.status(500).json({ message: 'Erro ao montar o fluxo de caixa realizado.' });
    }
};
