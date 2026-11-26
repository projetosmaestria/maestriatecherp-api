/*
 * Comissão marketplace do pedido (SAX Web): demonstrativo do pedido e componentes por pedido para a Lucratividade.
 *
 * Como o "Comissão Marketplace..." do desktop (VENDAS/forms_consulta/uFrmDemonstrativoComissaoMarketplace.pas), com
 * as duas fontes de valores do canal (a web só LÊ as tabelas, nunca grava em comissao_marketplace):
 *
 *   (a) comissao_marketplace do pedido (desktop):
 *       - regra    : gravada pelas regras de comissão (uComissaoMarketplaceUtils.pas; TIPO_LANCAMENTO_ID 0). O valor é
 *                    sempre débito (o desktop mostra "D"), positivo na tabela.
 *       - planilha : gravada pela conciliação por planilha do desktop (CONCILIACAO_FINANCEIRO_MKTP_ID > 0), com o sinal
 *                    do tipo de lançamento (tipo_lancamento_comis_marketplace.TIPO_VALOR: DEBITO negativo, CREDITO positivo).
 *       - manual   : lançamento do Gerenciador de comissões (tipo de lançamento sem conciliação), mesmo sinal.
 *   (b) marketplace_movimento (conciliação marketplace por arquivo do SAX Web, "planilha importada na web"): movimentos do
 *       pedido pelo PEDIDO_ID (conciliado) ou por PEDIDO_EXTERNO = cad_orca.PEDIDO_PARCEIRO_PRECODE (ainda não conciliado).
 *
 * Prioridade por componente (comissão, frete, cupom...): planilha importada na web > planilha/lançamento do desktop >
 * regra. A regra que perde aparece como "previsto" para comparação; nada é somado duas vezes.
 *
 * Valores em "efeito no resultado": negativo = débito (custo), positivo = crédito.
 *
 * Correção em relação ao desktop: o custo é SUM(QUANTIDADE × CUSTO_MEDIO) dos itens (o desktop somava só o custo
 * médio unitário).
 */

const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round(n(v) * 100) / 100;
const temValor = (v) => v !== null && v !== undefined && v !== '';

/** Tipos de movimento da web que devolvem/estornam a venda (services/marketplace/mercado_livre/tipos.js, grupo debito_venda). */
const TIPOS_DEBITO_VENDA = ['devolucao', 'chargeback', 'reclamacao', 'frete_devolucao'];
/** Tipos da web que não são do resultado do pedido (saldo, saque e reservas que se anulam). */
const TIPOS_FORA = ['reserva', 'saque', 'saldo'];

/**
 * Componentes do resultado do canal. grupo: comissoes (comissões e tarifas), frete (frete cobrado pelo canal) ou outros
 * (cupom, devoluções, descontos, diferenças). desktop: TIPO em comissao_marketplace; web: coluna de marketplace_movimento.
 */
const COMPONENTES = [
    { chave: 'comissao', rotulo: 'Comissão / tarifa de venda', grupo: 'comissoes', desktop: 'PRODUTO', web: 'TARIFA_MARKETPLACE' },
    { chave: 'tarifa', rotulo: 'Tarifa do canal', grupo: 'comissoes', desktop: 'TARIFA' },
    { chave: 'comissao_ressarcimento', rotulo: 'Comissão sobre ressarcimento', grupo: 'comissoes', desktop: 'COMISSAO_RESSARCIMENTO' },
    { chave: 'parcelamento', rotulo: 'Custo do parcelamento sem juros', grupo: 'comissoes', web: 'TARIFA_PARCELAMENTO' },
    { chave: 'impostos', rotulo: 'Impostos retidos pelo canal', grupo: 'comissoes', web: 'IMPOSTOS' },
    { chave: 'frete', rotulo: 'Frete cobrado pelo canal', grupo: 'frete', desktop: 'FRETE', web: 'TARIFA_FRETE' },
    { chave: 'cupom', rotulo: 'Cupom pago pelo vendedor', grupo: 'outros', desktop: 'CUPOM', web: 'CUPOM_VENDEDOR' },
    { chave: 'desconto', rotulo: 'Desconto do canal', grupo: 'outros', desktop: 'DESCONTO' },
    { chave: 'ressarcimento', rotulo: 'Ressarcimento do canal', grupo: 'outros', desktop: 'RESSARCIMENTO' },
    { chave: 'devolucao', rotulo: 'Devoluções e reclamações', grupo: 'outros', desktop: 'DEVOLUCAO', webTipos: TIPOS_DEBITO_VENDA },
    { chave: 'cancelamento', rotulo: 'Cancelamento pelo lojista', grupo: 'outros', desktop: 'CANCELAMENTO_LOJISTA' },
    { chave: 'outros_mktp', rotulo: 'Outros movimentos do marketplace', grupo: 'outros', webOutros: true },
];

const ORIGENS = {
    regra: 'Regra de comissão (desktop)',
    planilha_desktop: 'Planilha conciliada no desktop',
    manual: 'Lançamento manual (desktop)',
    planilha_web: 'Planilha importada na web',
    pedido: 'Pedido',
    calculo: 'Calculado',
};

// ---------- SQL ----------

/** Efeito no resultado de uma linha de comissao_marketplace (alias cm, tipo de lançamento tl). */
const EFEITO_DESKTOP = `IF(IFNULL(cm.TIPO_LANCAMENTO_ID, 0) > 0 AND tl.ID IS NOT NULL,
    IF(tl.TIPO_VALOR = 'DEBITO', -ABS(cm.VALOR_COMISSAO), ABS(cm.VALOR_COMISSAO)), -cm.VALOR_COMISSAO)`;
const EH_PLANILHA = 'IFNULL(cm.CONCILIACAO_FINANCEIRO_MKTP_ID, 0) > 0';
const EH_MANUAL = `(IFNULL(cm.CONCILIACAO_FINANCEIRO_MKTP_ID, 0) = 0 AND IFNULL(cm.TIPO_LANCAMENTO_ID, 0) > 0 AND tl.ID IS NOT NULL)`;
const EH_REGRA = `NOT (${EH_PLANILHA} OR ${EH_MANUAL})`;
/** Parte de um movimento da web que não é tarifa/frete/impostos/cupom (o bruto da venda, o valor devolvido...). */
const RESTO_WEB = `((w.VALOR_CREDITO - w.VALOR_DEBITO) - (w.TARIFA_MARKETPLACE + w.TARIFA_FRETE + w.TARIFA_PARCELAMENTO + w.IMPOSTOS + w.CUPOM_VENDEDOR))`;
const lista = (l) => l.map((t) => `'${t}'`).join(', ');

/**
 * Componentes do desktop por pedido: r_<c> (regra), p_<c> (planilha), m_<c> (manual); NULL quando não há linha.
 * pedidos: condição SQL sobre cm.PEDIDO_ID (ex.: "cm.PEDIDO_ID = :pedido" ou "cm.PEDIDO_ID IN (SELECT ...)").
 */
function sqlDesktop({ pri, pedidos, tipos = true }) {
    const tl = tipos ? `LEFT JOIN ${pri}.tipo_lancamento_comis_marketplace tl ON tl.ID = cm.TIPO_LANCAMENTO_ID` : 'LEFT JOIN (SELECT NULL AS ID, NULL AS TIPO_VALOR) tl ON 1 = 0';
    const campos = [];
    for (const c of COMPONENTES.filter((x) => x.desktop)) {
        const tipo = `cm.TIPO = '${c.desktop}'`;
        campos.push(`SUM(IF(${EH_REGRA} AND ${tipo}, ${EFEITO_DESKTOP}, NULL)) AS r_${c.chave}`);
        campos.push(`SUM(IF(${EH_PLANILHA} AND ${tipo}, ${EFEITO_DESKTOP}, NULL)) AS p_${c.chave}`);
        campos.push(`SUM(IF(${EH_MANUAL} AND ${tipo}, ${EFEITO_DESKTOP}, NULL)) AS m_${c.chave}`);
    }
    return `SELECT cm.PEDIDO_ID AS pedido, COUNT(*) AS d_linhas, ${campos.join(',\n        ')}
      FROM ${pri}.comissao_marketplace cm
      ${tl}
     WHERE ${pedidos}
     GROUP BY cm.PEDIDO_ID`;
}

/**
 * Componentes da web por pedido: w_<c>, w_bruto (venda), w_credito (líquido recebido), w_linhas.
 * pedidos: condição SQL sobre o código do pedido (alias "o2.CODIGO").
 */
function sqlWeb({ pri, pedidos }) {
    const campos = [];
    for (const c of COMPONENTES) {
        if (c.web) campos.push(`SUM(w.${c.web}) AS w_${c.chave}`);
        else if (c.webTipos) campos.push(`SUM(IF(w.TIPO IN (${lista(c.webTipos)}), ${RESTO_WEB}, NULL)) AS w_${c.chave}`);
        else if (c.webOutros) campos.push(`SUM(IF(w.TIPO NOT IN (${lista(['venda', ...TIPOS_DEBITO_VENDA])}), ${RESTO_WEB}, NULL)) AS w_${c.chave}`);
    }
    const colunas = 'm.TIPO, m.VALOR_CREDITO, m.VALOR_DEBITO, m.TARIFA_MARKETPLACE, m.TARIFA_FRETE, m.TARIFA_PARCELAMENTO, m.IMPOSTOS, m.CUPOM_VENDEDOR, m.SITUACAO';
    const filtro = `m.FONTE = 'LIBERACAO' AND m.TIPO NOT IN (${lista(TIPOS_FORA)})`;
    return `SELECT w.pedido, COUNT(*) AS w_linhas, SUM(IF(w.TIPO = 'venda', ${RESTO_WEB}, NULL)) AS w_bruto,
        SUM(w.VALOR_CREDITO - w.VALOR_DEBITO) AS w_credito, SUM(w.SITUACAO = 'C') AS w_conciliados,
        ${campos.join(',\n        ')}
      FROM (
        SELECT o2.CODIGO AS pedido, ${colunas}
          FROM ${pri}.marketplace_movimento m JOIN ${pri}.cad_orca o2 ON o2.CODIGO = m.PEDIDO_ID
         WHERE ${filtro} AND ${pedidos}
        UNION ALL
        SELECT o2.CODIGO AS pedido, ${colunas}
          FROM ${pri}.marketplace_movimento m JOIN ${pri}.cad_orca o2 ON o2.PEDIDO_PARCEIRO_PRECODE = m.PEDIDO_EXTERNO
         WHERE ${filtro} AND m.PEDIDO_ID IS NULL AND m.PEDIDO_EXTERNO <> '' AND ${pedidos}
      ) w
     GROUP BY w.pedido`;
}

/**
 * Valor contado de cada componente, em SQL (mesma prioridade de valorContado): web > desktop (planilha + manual) > regra.
 * a: alias da linha que tem as colunas r_/p_/m_/w_ (desktop e web já juntos).
 */
function sqlContado(c, a = 'mk') {
    const opcoes = [];
    if (c.web || c.webTipos || c.webOutros) opcoes.push(`${a}.w_${c.chave}`);
    if (c.desktop) {
        opcoes.push(`IF(${a}.p_${c.chave} IS NULL AND ${a}.m_${c.chave} IS NULL, NULL, IFNULL(${a}.p_${c.chave}, 0) + IFNULL(${a}.m_${c.chave}, 0))`);
        opcoes.push(`${a}.r_${c.chave}`);
    }
    return `IFNULL(COALESCE(${opcoes.join(', ')}), 0)`;
}

/**
 * Expressões por pedido para a Lucratividade (alias mk = componentes; o = cad_orca do pedido):
 *   comissoes: soma dos componentes do grupo "comissoes"
 *   frete: frete do pedido no marketplace como no quadro FRETE do desktop = frete cobrado do cliente (VALOR_FRETE)
 *          − frete cobrado pelo canal − frete a pagar (VALOR_FRETE_API − canal, quando positivo)
 *   outros: grupo "outros" + diferença entre o bruto do marketplace e o valor do pedido
 *   marketplace: "1" quando o pedido é de marketplace ou tem valores do canal
 */
function sqlEfeitos(a = 'mk', o = 'o') {
    const grupo = (g) => COMPONENTES.filter((c) => c.grupo === g).map((c) => sqlContado(c, a)).join(' + ');
    const venda = `(IFNULL(${o}.TOTAL_PRODUTOS, 0) - IFNULL(${o}.DESC_PROD, 0) + IFNULL(${o}.TOTAL_IPI, 0) + IFNULL(${o}.VALOR_FRETE, 0))`;
    const freteCanal = sqlContado(COMPONENTES.find((c) => c.chave === 'frete'), a);
    const tem = `(IFNULL(${o}.MARKETPLACE, 'N') = 'S' OR ${a}.pedido IS NOT NULL)`;
    return {
        tem,
        comissoes: `IF(${tem}, ${grupo('comissoes')}, 0)`,
        frete: `IF(${tem}, IFNULL(${o}.VALOR_FRETE, 0) + ${freteCanal}
            - IF(IFNULL(${o}.VALOR_FRETE_API, 0) > 0, GREATEST(${o}.VALOR_FRETE_API + ${freteCanal}, 0), 0), 0)`,
        outros: `IF(${tem}, ${grupo('outros')} + IF(${a}.w_bruto IS NULL, 0, ${a}.w_bruto - ${venda}), 0)`,
    };
}

/**
 * Tabela derivada com os componentes do desktop e da web por pedido (alias mk), para LEFT JOIN pelo pedido.
 * pedidosCm/pedidosWeb: condições sobre cm.PEDIDO_ID e o2.CODIGO; web/tipos: se as tabelas existem no banco.
 */
function sqlComponentes({ pri, pedidosCm, pedidosWeb, web = true, tipos = true }) {
    const d = sqlDesktop({ pri, pedidos: pedidosCm, tipos });
    const colsD = ['d_linhas', ...COMPONENTES.filter((c) => c.desktop).flatMap((c) => [`r_${c.chave}`, `p_${c.chave}`, `m_${c.chave}`])];
    const colsW = ['w_linhas', 'w_bruto', 'w_credito', 'w_conciliados', ...COMPONENTES.filter((c) => c.web || c.webTipos || c.webOutros).map((c) => `w_${c.chave}`)];
    if (!web) {
        return `(SELECT d.*, ${colsW.map((c) => `NULL AS ${c}`).join(', ')} FROM (${d}) d)`;
    }
    const w = sqlWeb({ pri, pedidos: pedidosWeb });
    // FULL OUTER JOIN (MySQL não tem): pedidos com desktop (e talvez web) + pedidos só com web
    return `(SELECT d.pedido, ${colsD.map((c) => `d.${c}`).join(', ')}, ${colsW.map((c) => `w.${c}`).join(', ')}
        FROM (${d}) d LEFT JOIN (${w}) w ON w.pedido = d.pedido
      UNION ALL
      SELECT w.pedido, ${colsD.map((c) => `NULL AS ${c}`).join(', ')}, ${colsW.map((c) => `w.${c}`).join(', ')}
        FROM (${w}) w LEFT JOIN (${d}) d ON d.pedido = w.pedido
       WHERE d.pedido IS NULL)`;
}

// ---------- demonstrativo (JS) ----------

/** Componente contado: { valor, origem, previsto, ignorado } a partir da linha mk (r_/p_/m_/w_). null = sem valor. */
function valorContado(c, mk = {}) {
    const w = (c.web || c.webTipos || c.webOutros) && temValor(mk[`w_${c.chave}`]) ? r2(mk[`w_${c.chave}`]) : null;
    const p = c.desktop && temValor(mk[`p_${c.chave}`]) ? r2(mk[`p_${c.chave}`]) : null;
    const m = c.desktop && temValor(mk[`m_${c.chave}`]) ? r2(mk[`m_${c.chave}`]) : null;
    const r = c.desktop && temValor(mk[`r_${c.chave}`]) ? r2(mk[`r_${c.chave}`]) : null;
    const desktop = p === null && m === null ? null : r2(n(p) + n(m));
    const origemDesktop = p !== null ? 'planilha_desktop' : 'manual';
    if (w !== null) {
        return { valor: w, origem: 'planilha_web', previsto: r, ignorado: desktop !== null ? { valor: desktop, origem: origemDesktop } : null };
    }
    if (desktop !== null) return { valor: desktop, origem: origemDesktop, previsto: r, ignorado: null };
    if (r !== null) return { valor: r, origem: 'regra', previsto: null, ignorado: null };
    return null;
}

const dc = (v) => (v < 0 ? 'D' : 'C');

/**
 * Monta o demonstrativo do pedido.
 *   pedido: { codigo, total_produtos, desc_prod, total_ipi, valor_frete, valor_frete_api, marketplace ('S'/'N') ... }
 *   mk: componentes do pedido (linha de sqlComponentes; {} se não houver)
 *   custo: SUM(QUANTIDADE × CUSTO_MEDIO) dos itens do pedido
 */
function montarDemonstrativo({ pedido = {}, mk = {}, custo = 0 }) {
    mk = mk || {};
    const venda = r2(n(pedido.total_produtos) - n(pedido.desc_prod) + n(pedido.total_ipi));
    const freteCliente = r2(pedido.valor_frete);
    const quadroPedido = [];
    if (venda > 0) quadroPedido.push({ descricao: 'Valor de venda', origem: 'pedido', origem_rotulo: ORIGENS.pedido, dc: 'C', valor: venda });
    if (freteCliente > 0) quadroPedido.push({ descricao: 'Frete', origem: 'pedido', origem_rotulo: ORIGENS.pedido, dc: 'C', valor: freteCliente });
    const totalPedido = r2(quadroPedido.reduce((s, l) => s + l.valor, 0));

    const detalhes = [];
    const fontes = { regra: 0, planilha_desktop: 0, manual: 0, planilha_web: 0 };
    let freteCanal = 0;
    const cupom = valorContado(COMPONENTES.find((c) => c.chave === 'cupom'), mk);
    const bruto = temValor(mk.w_bruto) ? r2(mk.w_bruto) : null;
    const diferencaBruta = bruto === null ? null : r2(bruto - (venda + freteCliente));
    // Cupom do vendedor já dado como desconto no pedido: o bruto do marketplace é maior que o pedido exatamente no cupom
    const cupomNoPedido = cupom && cupom.origem === 'planilha_web' && cupom.valor !== 0 && diferencaBruta !== null && Math.abs(diferencaBruta + cupom.valor) < 0.01;

    for (const c of COMPONENTES) {
        const v = valorContado(c, mk);
        if (!v) continue;
        if (v.valor === 0 && v.previsto === null && !v.ignorado) continue;
        fontes[v.origem]++;
        if (c.chave === 'frete') freteCanal = v.valor;
        const linha = {
            componente: c.chave, grupo: c.grupo, descricao: c.rotulo, origem: v.origem, origem_rotulo: ORIGENS[v.origem],
            valor: v.valor, dc: dc(v.valor), conta: true, previsto: v.previsto, observacao: '',
        };
        if (v.previsto !== null) {
            fontes.regra++;
            const dif = r2(Math.abs(v.valor) - Math.abs(v.previsto));
            linha.observacao = `Previsto pela regra: ${moeda(Math.abs(v.previsto))}${dif ? ` (${moeda(Math.abs(dif))} ${dif > 0 ? 'a mais' : 'a menos'} que o previsto)` : ''}`;
        }
        if (v.ignorado) {
            fontes[v.ignorado.origem]++;
            linha.observacao = [linha.observacao, `${ORIGENS[v.ignorado.origem]}: ${moeda(Math.abs(v.ignorado.valor))} (não somado: vale a planilha importada na web)`].filter(Boolean).join(' · ');
        }
        if (c.chave === 'cupom' && cupomNoPedido) {
            linha.conta = false;
            linha.observacao = 'Já descontado no valor de venda do pedido (não somado)';
        }
        detalhes.push(linha);
    }
    if (diferencaBruta !== null && !cupomNoPedido) {
        const dif = r2(diferencaBruta);
        if (dif !== 0) {
            detalhes.push({
                componente: 'diferenca', grupo: 'outros', descricao: 'Diferença entre o valor do marketplace e o do pedido', origem: 'planilha_web',
                origem_rotulo: ORIGENS.planilha_web, valor: dif, dc: dc(dif), conta: true, previsto: null,
                observacao: `Bruto no marketplace ${moeda(bruto)} × pedido ${moeda(venda + freteCliente)}`,
            });
        }
    }

    // Quadro FRETE do desktop: frete real (VALOR_FRETE_API), canal (frete cobrado pelo canal) e empresa (o restante)
    const freteApi = r2(pedido.valor_frete_api);
    let quadroFrete = null;
    if (freteApi > 0) {
        const canal = r2(-freteCanal) || 0;
        const empresa = r2(freteApi - canal);
        quadroFrete = { real: freteApi, canal, empresa: Math.abs(empresa), empresa_dc: empresa > 0 ? 'C' : 'D' };
        if (empresa > 0) {
            detalhes.push({
                componente: 'frete_pagar', grupo: 'frete', descricao: 'Frete para pagamento', origem: 'calculo', origem_rotulo: ORIGENS.calculo,
                valor: -empresa, dc: 'D', conta: true, previsto: null, observacao: `Frete real ${moeda(freteApi)} menos o cobrado pelo canal ${moeda(canal)}`,
            });
        }
    }

    const custoTotal = r2(custo);
    detalhes.push({
        componente: 'custo', grupo: 'custo', descricao: 'Custo médio dos produtos', origem: 'pedido', origem_rotulo: ORIGENS.pedido,
        valor: -Math.abs(custoTotal), dc: 'D', conta: true, previsto: null, observacao: 'Quantidade × custo médio de cada item',
    });

    const totalDetalhes = r2(detalhes.filter((l) => l.conta).reduce((s, l) => s + l.valor, 0));
    const resultado = r2(totalPedido + totalDetalhes);
    const somaGrupo = (g) => r2(detalhes.filter((l) => l.conta && l.grupo === g).reduce((s, l) => s + l.valor, 0));
    const temDados = !!(n(mk.d_linhas) || n(mk.w_linhas));
    return {
        quadro_pedido: quadroPedido, total_pedido: totalPedido,
        detalhes, total_detalhes: totalDetalhes,
        frete: quadroFrete,
        resumo: {
            venda, frete_cliente: freteCliente, comissoes: somaGrupo('comissoes'), frete: somaGrupo('frete'), outros: somaGrupo('outros'),
            custo: -Math.abs(custoTotal), resultado, margem: venda ? r2((resultado / venda) * 100) : null,
            recebido_marketplace: temValor(mk.w_credito) ? r2(mk.w_credito) : null,
        },
        fontes, tem_dados: temDados,
        marketplace: String(pedido.marketplace || '').toUpperCase() === 'S',
    };
}

function moeda(v) {
    return `R$ ${n(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

module.exports = {
    COMPONENTES, ORIGENS, TIPOS_DEBITO_VENDA, TIPOS_FORA,
    sqlDesktop, sqlWeb, sqlComponentes, sqlContado, sqlEfeitos, valorContado, montarDemonstrativo,
};
