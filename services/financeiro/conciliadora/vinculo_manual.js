const { QueryTypes } = require('sequelize');
const db_financeiro = require('../../../databases/sq_financeiro');
const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Conciliadora — vínculo manual de um pagamento a um lançamento de cartão (fase 3).
 *
 * Mesma tabela do desktop (${DB_PREFIX}_principal.conciliacao_manual_conciliadora: CONCILIADORA_ID único,
 * MOVIMENTO_CARTAO_ID): o vínculo feito na web aparece no desktop e vice-versa. O desktop apaga o vínculo
 * quando concilia o pagamento.
 */

const P = () => bancoEmpresa.prefixo();
const FIN = () => `${P()}_financeiro`;
const PRI = () => `${P()}_principal`;
const consultar = (sql, replacements, transaction) => db_financeiro.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const texto = (v) => String(v ?? '').trim();

async function existeTabela() {
    const [r] = await consultar(`
        SELECT COUNT(*) AS n FROM information_schema.TABLES
         WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'conciliacao_manual_conciliadora'
    `, { banco: PRI() });
    return Number(r.n) > 0;
}

// Lançamentos de cartão com título e cartão da conta (as mesmas junções da localização)
const SELECT_LANCAMENTO = () => `
    SELECT cm.CODIGO AS id, cm.CONTA AS conta_id, conta.NOME AS conta, conta.FILIAL AS filial,
           cartao.NOME AS cartao, MIN(cr.CODIGO) AS conta_receber_id, MIN(cr.DOCUMENTO) AS documento,
           cm.VALOR_BRUTO AS valor_bruto, cm.VALOR_LIQ AS valor_liquido, cm.DOC_CARTAO AS nsu, cm.AUTORIZACAO_CARTAO AS autorizacao,
           cm.PARCELA AS parcela, cm.BAIXADO AS baixado,
           DATE_FORMAT(cm.DATA_LANCAMENTO, '%Y-%m-%d') AS data_lancamento, DATE_FORMAT(cm.DATA_CREDITO, '%Y-%m-%d') AS data_credito
      FROM ${FIN()}.cartao_mvtos cm
     INNER JOIN ${FIN()}.contas_cartoes cc ON cc.CARTAO = cm.CODIGO
     INNER JOIN ${FIN()}.ct_cartao cartao ON cartao.CONTA = cm.CONTA AND cartao.CARTAO = cm.CARTAO
     INNER JOIN ${FIN()}.ct_mvto conta ON conta.CODIGO = cartao.CONTA
      LEFT JOIN ${FIN()}.ct_receb cr ON cr.CODIGO = cc.CT_RECEB`;
const GROUP = ' GROUP BY cm.CODIGO, cm.CONTA, conta.NOME, conta.FILIAL, cartao.NOME, cm.VALOR_BRUTO, cm.VALOR_LIQ, cm.DOC_CARTAO, cm.AUTORIZACAO_CARTAO, cm.PARCELA, cm.BAIXADO, cm.DATA_LANCAMENTO, cm.DATA_CREDITO';

const paraTela = (l) => ({
    id: l.id, conta_id: l.conta_id, conta: texto(l.conta), filial: l.filial, cartao: texto(l.cartao),
    conta_receber_id: l.conta_receber_id || 0, documento: texto(l.documento), valor_bruto: Number(l.valor_bruto) || 0,
    valor_liquido: Number(l.valor_liquido) || 0, nsu: texto(l.nsu), autorizacao: texto(l.autorizacao), parcela: Number(l.parcela) || 0,
    baixado: l.baixado === 'S', data_lancamento: l.data_lancamento, data_credito: l.data_credito,
});

async function lancamento(id, transaction) {
    const [l] = await consultar(`${SELECT_LANCAMENTO()} WHERE cm.CODIGO = :id ${GROUP}`, { id: Number(id) || 0 }, transaction);
    return l ? paraTela(l) : null;
}

const semZeros = (v) => (/^\d+$/.test(v) ? v.replace(/^0+(?=\d)/, '') : v);
const centavos = (v) => Math.round(Number(v || 0) * 100);
const dias = (a, b) => (a && b ? Math.abs((new Date(a) - new Date(b)) / 86400000) : 999);

/**
 * Lançamentos em aberto que podem ser deste pagamento.
 *   Sem texto: sugestões (mesmo NSU sem os zeros à esquerda, mesma autorização, ou valor próximo com a venda
 *   até 45 dias de distância), das mais parecidas para as menos.
 *   Com texto: NSU, autorização ou documento começando pelo texto, ou valor bruto ("150,00"), dos mais recentes
 *   para os mais antigos.
 */
async function buscarCandidatos({ filiais, pagamento, busca = '', offset = 0, limit = 20 }) {
    if (!filiais.length) return { data: [], total: 0 };
    const base = `${SELECT_LANCAMENTO()} WHERE conta.FILIAL IN (:filiais) AND cm.BAIXADO = 'N'`;
    const termo = texto(busca);
    if (termo) {
        const valor = /^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+(,\d{1,2})?$/.test(termo) ? Number(termo.replace(/\./g, '').replace(',', '.')) : null;
        // Pelo começo (usa os índices de NSU e autorização); o NSU também sem os zeros à esquerda
        const filtro = `AND (cm.DOC_CARTAO LIKE :like OR cm.DOC_CARTAO LIKE :likeZeros OR cm.AUTORIZACAO_CARTAO LIKE :like OR cr.DOCUMENTO LIKE :like
                        ${valor !== null ? 'OR cm.VALOR_BRUTO = :valor' : ''})`;
        const like = `${termo.replace(/[\\%_]/g, '\\$&')}%`;
        const r = { filiais, like, likeZeros: `0%${like}`, valor, offset: Number(offset) || 0, limit: Math.min(Number(limit) || 20, 50) };
        const [{ total }] = await consultar(`SELECT COUNT(*) AS total FROM (${base} ${filtro} ${GROUP}) x`, r);
        const linhas = await consultar(`${base} ${filtro} ${GROUP} ORDER BY cm.DATA_LANCAMENTO DESC, cm.CODIGO DESC LIMIT :offset, :limit`, r);
        return { data: linhas.map(paraTela), total: Number(total) };
    }

    const nsu = semZeros(texto(pagamento.nsu));
    const variantes = /^\d+$/.test(nsu) ? Array.from({ length: Math.max(1, 21 - nsu.length) }, (_, i) => '0'.repeat(i) + nsu) : [nsu || '\u0000'];
    const valor = Number(pagamento.valor_bruto) || 0;
    const folga = Math.max(1, valor * 0.05);
    const venda = pagamento.data_venda || pagamento.data_pagamento;
    const linhas = await consultar(`${base}
        AND (cm.DOC_CARTAO IN (:variantes) OR cm.AUTORIZACAO_CARTAO = :aut
             OR (cm.VALOR_BRUTO BETWEEN :minimo AND :maximo AND cm.DATA_LANCAMENTO BETWEEN DATE_SUB(:venda, INTERVAL 45 DAY) AND DATE_ADD(:venda, INTERVAL 45 DAY)))
        ${GROUP} LIMIT 300`, {
        filiais, variantes, aut: texto(pagamento.autorizacao) || '\u0000', minimo: valor - folga, maximo: valor + folga, venda: venda || '1900-01-01',
    });
    const parcela = Number(pagamento.parcela) || 1;
    const pontos = (l) => (semZeros(texto(l.nsu)) === nsu && nsu ? 40 : 0)
        + (texto(l.autorizacao).toLowerCase() === texto(pagamento.autorizacao).toLowerCase() && pagamento.autorizacao ? 30 : 0)
        + (Number(l.parcela) === parcela ? 10 : 0)
        + (centavos(l.valor_bruto) === centavos(valor) ? 15 : Math.max(0, 10 - Math.abs(Number(l.valor_bruto) - valor)))
        + Math.max(0, 10 - dias(l.data_lancamento, venda) / 3);
    const ordenadas = linhas.map((l) => ({ l, p: pontos(l) })).sort((a, b) => b.p - a.p).map((x) => paraTela(x.l));
    const inicio = Number(offset) || 0;
    return { data: ordenadas.slice(inicio, inicio + (Number(limit) || 20)), total: ordenadas.length };
}

/** Vínculos manuais dos lançamentos informados: { [movimento]: conciliadora_id }. */
async function vinculosDosLancamentos(ids) {
    if (!ids.length || !(await existeTabela())) return {};
    const linhas = await consultar(`
        SELECT MOVIMENTO_CARTAO_ID AS mov, CONCILIADORA_ID AS registro FROM ${PRI()}.conciliacao_manual_conciliadora WHERE MOVIMENTO_CARTAO_ID IN (:ids)
    `, { ids });
    return Object.fromEntries(linhas.map((l) => [l.mov, texto(l.registro)]));
}

async function vinculoDoPagamento(conciliadoraId, transaction) {
    const [l] = await consultar(`
        SELECT ID AS id, MOVIMENTO_CARTAO_ID AS mov, CONCILIADORA_ID AS registro
          FROM ${PRI()}.conciliacao_manual_conciliadora WHERE CONCILIADORA_ID = :id
    `, { id: conciliadoraId }, transaction);
    return l || null;
}

/** Grava (ou troca) o vínculo; devolve { id, antes }. */
async function gravar(conciliadoraId, movimento, transaction) {
    const antes = await vinculoDoPagamento(conciliadoraId, transaction);
    if (antes) {
        await db_financeiro.query(`UPDATE ${PRI()}.conciliacao_manual_conciliadora SET MOVIMENTO_CARTAO_ID = :mov WHERE ID = :id`,
            { replacements: { mov: movimento, id: antes.id }, transaction });
        return { id: antes.id, antes };
    }
    const [id] = await db_financeiro.query(`INSERT INTO ${PRI()}.conciliacao_manual_conciliadora (MOVIMENTO_CARTAO_ID, CONCILIADORA_ID) VALUES (:mov, :registro)`,
        { replacements: { mov: movimento, registro: conciliadoraId }, transaction });
    return { id, antes: null };
}

async function remover(id, transaction) {
    await db_financeiro.query(`DELETE FROM ${PRI()}.conciliacao_manual_conciliadora WHERE ID = :id`, { replacements: { id }, transaction });
}

module.exports = { existeTabela, lancamento, buscarCandidatos, vinculosDosLancamentos, vinculoDoPagamento, gravar, remover };
