const { QueryTypes } = require('sequelize');
const db_principal = require('../../../databases/sq_principal');
const bancoEmpresa = require('../../../utils/banco_empresa');
const titulo = require('../../financeiro/baixa/titulo');

/*
 * Conciliação marketplace — busca no SAX os pedidos e títulos dos números do marketplace (só leitura), no formato
 * que casamento.casar() espera.
 *
 * Mesmo caminho do SAX desktop (uLeituraArquivoMarketPlace.pas): cad_orca.PEDIDO_PARCEIRO_PRECODE → cad_nf.PEDIDO →
 * ct_receb.CHAVE_MVTO, mas com todas as parcelas (o desktop só olha a parcela 1) e sem as notas canceladas.
 * Saldo do título: valor + acréscimo − desconto (o título em aberto tem VALOR_PAGO zero; baixado = regra única
 * de services/financeiro/baixa/titulo.js).
 * Base DP (11/11/2026): os pedidos do Full (MERCADOLIVRE_FULFILLMENT = 'S') não têm título a receber — o casamento
 * avisa à parte (FULL_SEM_TITULO).
 *
 * Pedidos da Xkey Marketplace (Plug4Market, 02/12/2026): o desktop e a API gravam em PEDIDO_PARCEIRO_PRECODE o
 * orderIdCustom (código secundário do pedido no canal) e só usam o saleChannelOrderId quando o orderIdCustom vem vazio;
 * o arquivo do Mercado Livre traz o saleChannelOrderId (ORDER_ID). Os números não achados em PEDIDO_PARCEIRO_PRECODE
 * são procurados no saleChannelOrderId que os dois gravam em OBSERVACOES ("... saleChannelOrderId: <n> saleChannelName: ...").
 * Cada pedido devolve em "numeros" todos os números da lista com que foi achado ("numero" é o primeiro).
 */

const LOTE = 500;

const COLUNAS = (P) => `co.CODIGO AS pedido_id, co.FILIAL AS filial, co.SITUACAO AS situacao,
                   IFNULL(co.MERCADOLIVRE_FULFILLMENT, 'N') AS fulfillment, co.CLIENTE AS cliente, co.VENDEDOR AS vendedor,
                   (SELECT cli.NOME FROM ${P}_publico.cad_clie cli WHERE cli.CODIGO = co.CLIENTE) AS cliente_nome,
                   nf.CODIGO AS nota_id,
                   r.CODIGO AS titulo_id, r.PARCELA AS parcela, DATE_FORMAT(r.VENCIMENTO, '%Y-%m-%d') AS vencimento,
                   r.VALOR AS valor, r.VALOR_PAGO AS valor_pago, r.DATA_PGTO AS data_pagamento, r.DESCONTO AS desconto,
                   r.ACRESCIMO AS acrescimo, r.FILIAL AS titulo_filial, r.DOCUMENTO AS documento`;

const JUNCOES = (P) => `LEFT JOIN ${P}_principal.cad_nf nf ON nf.PEDIDO = co.CODIGO AND IFNULL(nf.CANCELADA, 'N') <> 'S'
              LEFT JOIN ${P}_financeiro.ct_receb r ON r.CHAVE_MVTO = nf.CODIGO`;

/** saleChannelOrderId gravado em OBSERVACOES pela importação da Plug4Market (até o espaço ou a quebra de linha). */
const CANAL = `SUBSTRING_INDEX(SUBSTRING_INDEX(SUBSTRING_INDEX(SUBSTRING_INDEX(co.OBSERVACOES, 'saleChannelOrderId: ', -1), ' ', 1), CHAR(13), 1), CHAR(10), 1)`;

/** Linhas pelo PEDIDO_PARCEIRO_PRECODE (índice IDX_PEDIDO_PARCEIRO_PRECODE). */
const porParceiro = (P, numeros, db, transaction) => db.query(`
            SELECT TRIM(co.PEDIDO_PARCEIRO_PRECODE) AS numero, ${COLUNAS(P)}
              FROM ${P}_principal.cad_orca co
              ${JUNCOES(P)}
             WHERE co.PEDIDO_PARCEIRO_PRECODE IN (:numeros)
             ORDER BY co.CODIGO, r.PARCELA, r.VENCIMENTO, r.CODIGO`, // baixas-somente-leitura
{ type: QueryTypes.SELECT, replacements: { numeros }, transaction });

/** Linhas pelo saleChannelOrderId dos pedidos da Plug4Market (só os números que o PEDIDO_PARCEIRO_PRECODE não achou). */
async function porCanal(P, numeros, db, transaction) {
    try {
        return await db.query(`
            SELECT c.numero, ${COLUNAS(P)}
              FROM (SELECT co.CODIGO, ${CANAL} AS numero
                      FROM ${P}_principal.cad_orca co
                     WHERE co.PLUG4MARKET = 'S' AND co.OBSERVACOES LIKE '%saleChannelOrderId: %') c
              JOIN ${P}_principal.cad_orca co ON co.CODIGO = c.CODIGO
              ${JUNCOES(P)}
             WHERE c.numero IN (:numeros)
             ORDER BY co.CODIGO, r.PARCELA, r.VENCIMENTO, r.CODIGO`, // baixas-somente-leitura
        { type: QueryTypes.SELECT, replacements: { numeros }, transaction });
    } catch (erro) {
        // base antiga sem a coluna PLUG4MARKET: não tem pedido da Plug4Market para procurar
        if (/PLUG4MARKET/i.test(String(erro && erro.message))) return [];
        throw erro;
    }
}

async function pedidosPorNumero(numeros, { transaction, db = db_principal, prefixo } = {}) {
    const lista = [...new Set((numeros || []).map((n) => String(n || '').trim()).filter(Boolean))];
    if (!lista.length) return [];
    const P = prefixo || bancoEmpresa.prefixo();
    const pedidos = new Map();
    const juntar = (linhas) => {
        for (const l of linhas) {
            const numero = String(l.numero || '').trim();
            if (!pedidos.has(l.pedido_id)) pedidos.set(l.pedido_id, {
                id: l.pedido_id, numero, numeros: [], filial: l.filial, situacao: l.situacao, fulfillment: l.fulfillment === 'S', notas: new Set(), titulos: [],
                cliente: l.cliente, vendedor: l.vendedor, clienteNome: l.cliente_nome || '',
            });
            const p = pedidos.get(l.pedido_id);
            if (numero && !p.numeros.includes(numero)) p.numeros.push(numero);
            if (l.nota_id) p.notas.add(l.nota_id);
            if (l.titulo_id && !p.titulos.some((t) => t.id === l.titulo_id)) {
                const baixado = titulo.baixado(l);
                const saldo = Math.round(((Number(l.valor) || 0) + (Number(l.acrescimo) || 0) - (Number(l.desconto) || 0)) * 100) / 100;
                p.titulos.push({
                    id: l.titulo_id, parcela: l.parcela, vencimento: l.vencimento, valor: Number(l.valor) || 0, saldo: baixado ? 0 : saldo,
                    baixado, filial: l.titulo_filial, documento: l.documento, notaId: l.nota_id,
                });
            }
        }
    };
    for (let i = 0; i < lista.length; i += LOTE) juntar(await porParceiro(P, lista.slice(i, i + LOTE), db, transaction));
    const achados = new Set([...pedidos.values()].flatMap((p) => p.numeros));
    const faltam = lista.filter((n) => !achados.has(n));
    for (let i = 0; i < faltam.length; i += LOTE) juntar(await porCanal(P, faltam.slice(i, i + LOTE), db, transaction));
    return [...pedidos.values()].map((p) => ({ ...p, notas: [...p.notas] }));
}

/**
 * Títulos a receber escolhidos à mão (vínculo manual da venda sem pedido no SAX), no mesmo formato de pedidosPorNumero
 * (saldo = valor + acréscimo − desconto; baixado pela regra única).
 */
async function titulosPorCodigo(codigos, { transaction, db = db_principal, prefixo } = {}) {
    const lista = [...new Set((codigos || []).map(Number).filter((n) => n > 0))];
    if (!lista.length) return [];
    const P = prefixo || bancoEmpresa.prefixo();
    const linhas = await db.query(`
        SELECT r.CODIGO AS titulo_id, r.PARCELA AS parcela, DATE_FORMAT(r.VENCIMENTO, '%Y-%m-%d') AS vencimento, r.VALOR AS valor,
               r.VALOR_PAGO AS valor_pago, r.DATA_PGTO AS data_pagamento, r.DESCONTO AS desconto, r.ACRESCIMO AS acrescimo, r.FILIAL AS filial,
               TRIM(r.DOCUMENTO) AS documento, r.CLIENTE AS cliente, (SELECT cli.NOME FROM ${P}_publico.cad_clie cli WHERE cli.CODIGO = r.CLIENTE) AS cliente_nome
          FROM ${P}_financeiro.ct_receb r WHERE r.CODIGO IN (:codigos) ORDER BY r.PARCELA, r.VENCIMENTO, r.CODIGO`, // baixas-somente-leitura
    { type: QueryTypes.SELECT, replacements: { codigos: lista }, transaction });
    return linhas.map((l) => {
        const baixado = titulo.baixado(l);
        const saldo = Math.round(((Number(l.valor) || 0) + (Number(l.acrescimo) || 0) - (Number(l.desconto) || 0)) * 100) / 100;
        return {
            id: l.titulo_id, parcela: l.parcela, vencimento: l.vencimento, valor: Number(l.valor) || 0, saldo: baixado ? 0 : saldo, baixado,
            filial: l.filial, documento: l.documento, cliente: l.cliente, clienteNome: l.cliente_nome || '',
        };
    });
}

module.exports = { pedidosPorNumero, titulosPorCodigo };
