const { comum } = require('./painel_vendas');
const dev = require('./devolucoes_bi');

const { pri } = comum;

/*
 * Base do faturamento nos painéis de BI de vendas ("Tudo / Só produtos / Só serviços"), com as mesmas regras do
 * painel de vendas (painel_vendas.js, base=produtos) e da análise de serviços (analise_servicos.js):
 *   tudo      — total da nota (cad_nf.TOTAL_NF: produtos, serviços, frete e impostos); uma linha por nota;
 *   produtos  — itens de produto faturados (mvto_produtos TIPO 'F', ENT_SAI 'S', não cancelados), TOTAL - VALOR_DESCONTO;
 *   servicos  — itens de serviço (mvto_servicos não cancelados), TOTAL - VALOR_DESCONTO.
 * Com produtos/serviços há uma linha por item: conte notas e clientes com COUNT(DISTINCT ...).
 * As devoluções de venda (devolucoes_bi.js, transação D/E com alias "t") entram com o sinal trocado: valor, receita e
 * custo já vêm líquidos das devoluções; o FROM das notas deve usar dev.TRANSACAO() no lugar de GERAR_BI = 'S'.
 */

const BASES = ['tudo', 'produtos', 'servicos'];
const ROTULOS = { tudo: 'Tudo (total das notas)', produtos: 'Só produtos', servicos: 'Só serviços' };

const normalizar = (valor) => (BASES.includes(valor) ? valor : 'tudo');

/** JOIN dos itens da base (vazio em "tudo"); vai antes do WHERE do FROM das notas (alias nf). */
function juncao(base) {
    if (base === 'produtos') {
        return `
      JOIN ${pri()}.mvto_produtos mp ON mp.CHAVE_MVTO = nf.CODIGO AND mp.TIPO = 'F' AND ${dev.ITEM_DO_LADO()} AND IFNULL(mp.CANCELADA, 'N') <> 'S'`;
    }
    if (base === 'servicos') {
        return `
      JOIN ${pri()}.mvto_servicos ms ON ms.CHAVE_MVTO = nf.CODIGO AND IFNULL(ms.CANCELADA, 'N') <> 'S'`;
    }
    return '';
}

/** Valor faturado de cada linha. */
function valorBruto(base) {
    if (base === 'produtos') return '(mp.TOTAL - mp.VALOR_DESCONTO)';
    if (base === 'servicos') return '(ms.TOTAL - ms.VALOR_DESCONTO)';
    return 'nf.TOTAL_NF';
}

/** Valor faturado de cada linha, líquido das devoluções (devolução com sinal negativo). */
const valor = (base) => dev.assinado(valorBruto(base));

/**
 * Receita e custo (custo médio dos itens) para a margem, coerentes com a base:
 *   tudo: produtos e serviços menos os descontos da nota × custo dos itens de produto e de serviço da nota;
 *   produtos / servicos: os mesmos itens da base.
 * Também devolve "servicos_receita" e "servicos_com_custo" para avisar quando os serviços não têm custo lançado.
 */
function margemCampos(base) {
    const custoServicos = `(SELECT IFNULL(SUM(ms2.QUANTIDADE * ms2.CUSTO_MEDIO), 0) FROM ${pri()}.mvto_servicos ms2
                             WHERE ms2.CHAVE_MVTO = nf.CODIGO AND IFNULL(ms2.CANCELADA, 'N') <> 'S')`;
    const servicosComCusto = `(SELECT COUNT(*) FROM ${pri()}.mvto_servicos ms3
                                WHERE ms3.CHAVE_MVTO = nf.CODIGO AND IFNULL(ms3.CANCELADA, 'N') <> 'S' AND ms3.CUSTO_MEDIO > 0)`;
    const s = (expr) => dev.assinado(expr);
    if (base === 'produtos') {
        return `IFNULL(SUM(${s('(mp.TOTAL - mp.VALOR_DESCONTO)')}), 0) AS receita, IFNULL(SUM(${s('(mp.QUANTIDADE * mp.CUSTO_MEDIO)')}), 0) AS custo,
                0 AS servicos_receita, 0 AS servicos_com_custo`;
    }
    if (base === 'servicos') {
        return `IFNULL(SUM(${s('(ms.TOTAL - ms.VALOR_DESCONTO)')}), 0) AS receita, IFNULL(SUM(${s('(ms.QUANTIDADE * ms.CUSTO_MEDIO)')}), 0) AS custo,
                IFNULL(SUM(${s('(ms.TOTAL - ms.VALOR_DESCONTO)')}), 0) AS servicos_receita, IFNULL(SUM(ms.CUSTO_MEDIO > 0), 0) AS servicos_com_custo`;
    }
    return `IFNULL(SUM(${s('(nf.TOTAL_PRODUTOS - nf.DESC_PROD + nf.TOTAL_SERVICOS - nf.DESC_SERV)')}), 0) AS receita,
            IFNULL(SUM(${s(`((SELECT IFNULL(SUM(mp2.QUANTIDADE * mp2.CUSTO_MEDIO), 0) FROM ${pri()}.mvto_produtos mp2
                         WHERE mp2.CHAVE_MVTO = nf.CODIGO AND mp2.TIPO = 'F' AND IFNULL(mp2.CANCELADA, 'N') <> 'S') + ${custoServicos})`)}), 0) AS custo,
            IFNULL(SUM(${s('(nf.TOTAL_SERVICOS - nf.DESC_SERV)')}), 0) AS servicos_receita, IFNULL(SUM(${servicosComCusto}), 0) AS servicos_com_custo`;
}

module.exports = { BASES, ROTULOS, normalizar, juncao, valor, valorBruto, margemCampos };
