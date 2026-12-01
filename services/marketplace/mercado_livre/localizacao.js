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
 */

const LOTE = 500;

async function pedidosPorNumero(numeros, { transaction, db = db_principal, prefixo } = {}) {
    const lista = [...new Set((numeros || []).map((n) => String(n || '').trim()).filter(Boolean))];
    if (!lista.length) return [];
    const P = prefixo || bancoEmpresa.prefixo();
    const pedidos = new Map();
    for (let i = 0; i < lista.length; i += LOTE) {
        const linhas = await db.query(`
            SELECT co.CODIGO AS pedido_id, TRIM(co.PEDIDO_PARCEIRO_PRECODE) AS numero, co.FILIAL AS filial, co.SITUACAO AS situacao,
                   IFNULL(co.MERCADOLIVRE_FULFILLMENT, 'N') AS fulfillment, co.CLIENTE AS cliente, co.VENDEDOR AS vendedor,
                   (SELECT cli.NOME FROM ${P}_publico.cad_clie cli WHERE cli.CODIGO = co.CLIENTE) AS cliente_nome,
                   nf.CODIGO AS nota_id,
                   r.CODIGO AS titulo_id, r.PARCELA AS parcela, DATE_FORMAT(r.VENCIMENTO, '%Y-%m-%d') AS vencimento,
                   r.VALOR AS valor, r.VALOR_PAGO AS valor_pago, r.DATA_PGTO AS data_pagamento, r.DESCONTO AS desconto,
                   r.ACRESCIMO AS acrescimo, r.FILIAL AS titulo_filial, r.DOCUMENTO AS documento
              FROM ${P}_principal.cad_orca co
              LEFT JOIN ${P}_principal.cad_nf nf ON nf.PEDIDO = co.CODIGO AND IFNULL(nf.CANCELADA, 'N') <> 'S'
              LEFT JOIN ${P}_financeiro.ct_receb r ON r.CHAVE_MVTO = nf.CODIGO
             WHERE co.PEDIDO_PARCEIRO_PRECODE IN (:numeros)
             ORDER BY co.CODIGO, r.PARCELA, r.VENCIMENTO, r.CODIGO`, // baixas-somente-leitura
        { type: QueryTypes.SELECT, replacements: { numeros: lista.slice(i, i + LOTE) }, transaction });
        for (const l of linhas) {
            if (!pedidos.has(l.pedido_id)) pedidos.set(l.pedido_id, {
                id: l.pedido_id, numero: l.numero, filial: l.filial, situacao: l.situacao, fulfillment: l.fulfillment === 'S', notas: new Set(), titulos: [],
                cliente: l.cliente, vendedor: l.vendedor, clienteNome: l.cliente_nome || '',
            });
            const p = pedidos.get(l.pedido_id);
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
    }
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
