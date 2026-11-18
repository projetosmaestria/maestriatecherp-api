/*
 * Devoluções de venda nos painéis de vendas do CRM e BI (SAX Web).
 *
 * Os painéis somam as notas não canceladas das transações com "Gerar BI" (transacoes.GERAR_BI = 'S'). As devoluções
 * de venda do período são descontadas, como no relatório "Vendas/Custos/Lucros - Produtos" do desktop
 * (RelVendaCustoLucroProd.pas): a lista de transações do relatório traz as de venda e as de devolução de venda
 * (`TIPO = "D" And ENT_SAI = "E"`) e as somas trocam o sinal pela transação (`If(T.ENT_SAI = "S", X, X * (-1))`).
 *
 * Critério: devolução de venda = transação TIPO 'D' (devolução) com ENT_SAI 'E' (entrada), com ou sem "Gerar BI"
 * (as transações de devolução costumam ficar sem a marca, que serve para as de venda). Não entram as outras
 * entradas (TIPO 'O': retornos de industrialização, demonstração, conserto...), nem a devolução de compra (D/S).
 * A devolução é descontada na data dela (nf.DATA_EMISSAO, a mesma coluna das vendas no painel), mesmo que a venda
 * seja de outro período. Notas, clientes, positivação e "última venda" contam só as notas de venda.
 *
 * Todas as expressões usam o alias da transação da nota (padrão "t").
 */

const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round(n(v) * 100) / 100;
const q4 = (v) => Number(n(v).toFixed(4));

/** A transação da nota é devolução de venda. */
const DEVOLUCAO = (t = 't') => `(${t}.TIPO = 'D' AND ${t}.ENT_SAI = 'E')`;
/** Transações que entram nos painéis: as de venda com "Gerar BI" e as devoluções de venda. */
const TRANSACAO = (t = 't') => `(${t}.GERAR_BI = 'S' OR ${DEVOLUCAO(t)})`;
/** -1 na devolução, 1 na venda. */
const SINAL = (t = 't') => `IF(${DEVOLUCAO(t)}, -1, 1)`;
/** Valor/quantidade com o sinal da transação (venda soma, devolução subtrai). */
const assinado = (expr, t = 't') => `(${SINAL(t)} * ${expr})`;
/** Só nas notas de venda (para COUNT(DISTINCT), MIN e MAX). */
const soVenda = (expr, t = 't') => `IF(${DEVOLUCAO(t)}, NULL, ${expr})`;
/** Só nas notas de devolução (positivo), 0 nas de venda. */
const daDevolucao = (expr, t = 't') => `IF(${DEVOLUCAO(t)}, ${expr}, 0)`;
/** Item de produto do lado certo da nota: saída na venda, entrada na devolução. */
const ITEM_DO_LADO = (mp = 'mp', t = 't') => `${mp}.ENT_SAI = IF(${DEVOLUCAO(t)}, 'E', 'S')`;

/** Colunas do resumo das devoluções (dev_notas, dev_valor e, se houver, dev_quantidade). */
function camposDevolucao({ valor, quantidade = null, nota = 'nf.CODIGO', t = 't' }) {
    const partes = [
        `COUNT(DISTINCT IF(${DEVOLUCAO(t)}, ${nota}, NULL)) AS dev_notas`,
        `IFNULL(SUM(${daDevolucao(valor, t)}), 0) AS dev_valor`,
    ];
    if (quantidade) partes.push(`IFNULL(SUM(${daDevolucao(quantidade, t)}), 0) AS dev_quantidade`);
    return partes.join(', ');
}

/** { notas, valor, quantidade } a partir das colunas de camposDevolucao (valores positivos). */
function resumoDevolucao(linha = {}) {
    const saida = { notas: n(linha.dev_notas), valor: r2(linha.dev_valor) };
    if (linha.dev_quantidade !== undefined) saida.quantidade = q4(linha.dev_quantidade);
    return saida;
}

/**
 * Separa as linhas de um ranking pelo líquido: entram as com valor positivo (vendas maiores que as devoluções); as
 * que ficaram zeradas ou negativas (só devolução no período, ou devolução maior que a venda) saem do ranking, da
 * curva ABC e das posições, mas continuam no total do painel. Devolve { ranking, fora: { itens, faturado, quantidade } }.
 */
function separarRanking(linhas, campo = 'faturado', campoQuantidade = 'quantidade') {
    const ranking = [];
    const fora = { itens: 0, faturado: 0, quantidade: 0 };
    for (const l of linhas || []) {
        if (n(l[campo]) > 0) { ranking.push(l); continue; }
        fora.itens++;
        fora.faturado += n(l[campo]);
        fora.quantidade += n(l[campoQuantidade]);
    }
    fora.faturado = r2(fora.faturado);
    fora.quantidade = q4(fora.quantidade);
    return { ranking, fora };
}

module.exports = { DEVOLUCAO, TRANSACAO, SINAL, assinado, soVenda, daDevolucao, ITEM_DO_LADO, camposDevolucao, resumoDevolucao, separarRanking };
