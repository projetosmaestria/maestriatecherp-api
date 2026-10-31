const { QueryTypes } = require('sequelize');
const db_financeiro = require('../../databases/sq_financeiro');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Contas a pagar: dados complementares da listagem/consulta e aprovação do pagamento.
 *
 * A aprovação usa as colunas do SAX desktop (LIBERADO_PAGAMENTO 'N'/'S' e APROVADOR_ID) mais
 * DATA_APROVACAO (scripts_banco/script_faturamento_app_whatsapp.sql). DATA_APROVACAO é gravada e lida por SQL
 * no horário local do servidor, como o desktop, sem a conversão de fuso do Sequelize.
 */

const P = () => bancoEmpresa.prefixo();

function agoraLocal() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** Texto só com caracteres ASCII (o HISTORICO é BLOB lido em latin1 pelo desktop e em UTF-8 pelo web). */
function ascii(texto) {
    return String(texto ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\x20-\x7E]/g, '');
}

/**
 * Complementos de cada título: fornecedor (nome e chave PIX), faturamento de origem (CHAVE_MVTO),
 * situação da aprovação, aprovador e data da aprovação. Devolve um Map codigo → dados.
 */
async function complementos(codigos, transaction) {
    const lista = [...new Set((codigos || []).map(Number).filter((c) => c > 0))];
    if (!lista.length) return new Map();
    const db = (transaction && transaction.sequelize) || db_financeiro;
    const linhas = await db.query(`
        SELECT p.CODIGO AS codigo, p.CHAVE_MVTO AS chave_mvto, p.LIBERADO_PAGAMENTO AS liberado_pagamento,
               p.APROVADOR_ID AS aprovador_id, DATE_FORMAT(p.DATA_APROVACAO, '%Y-%m-%d %H:%i:%s') AS data_aprovacao,
               v.NOME AS aprovador_nome, v.APELIDO AS aprovador_apelido,
               n.CODIGO AS nf_codigo, n.NUMERO_NF AS nf_numero, n.SERIE AS nf_serie,
               IF(f.NOME_FANTASIA REGEXP '[0-9A-Za-z]', TRIM(f.NOME_FANTASIA), f.RAZAO_SOCIAL) AS fornecedor_nome,
               f.RAZAO_SOCIAL AS fornecedor_razao, f.CHAVE_PIX AS chave_pix
          FROM ${P()}_financeiro.ct_pagar p
          LEFT JOIN ${P()}_publico.cad_vend v ON v.CODIGO = p.APROVADOR_ID AND p.APROVADOR_ID > 0
          LEFT JOIN ${P()}_principal.cad_nf n ON n.CODIGO = p.CHAVE_MVTO AND p.CHAVE_MVTO > 0
          LEFT JOIN ${P()}_publico.cad_forn f ON f.CODIGO = p.FORNECEDOR
         WHERE p.CODIGO IN (:lista)
    `, { type: QueryTypes.SELECT, replacements: { lista }, transaction });  // nomes completos: serve qualquer conexão

    const mapa = new Map();
    for (const l of linhas) {
        mapa.set(Number(l.codigo), {
            fornecedor_nome: l.fornecedor_nome || '',
            fornecedor_razao_social: l.fornecedor_razao || '',
            chave_pix: (l.chave_pix || '').trim(),
            cad_nf: l.nf_codigo ? Number(l.nf_codigo) : null,
            numero_nf: l.nf_codigo ? String(l.nf_numero) : null,
            liberado_pagamento: l.liberado_pagamento === 'S' ? 'S' : 'N',
            aprovado: l.liberado_pagamento === 'S',
            aprovador: l.aprovador_id > 0 ? { codigo: Number(l.aprovador_id), nome: (l.aprovador_nome || '').trim() || l.aprovador_apelido || '' } : null,
            data_aprovacao: l.data_aprovacao || null,
        });
    }
    return mapa;
}

/**
 * Aprova (aprovado = true) ou retira a aprovação de títulos.
 * historico: texto acrescentado ao HISTORICO de cada título (opcional, ASCII).
 */
async function aprovar({ codigos, aprovado, usuarioId, historico = '', transaction }) {
    const lista = [...new Set((codigos || []).map(Number).filter((c) => c > 0))];
    if (!lista.length) return 0;
    const acrescimo = historico ? ascii(historico) : '';
    // Nomes de tabela completos: a transação pode ser de outra conexão (ex.: sq_principal no webhook)
    const db = (transaction && transaction.sequelize) || db_financeiro;
    const [, afetados] = await db.query(`
        UPDATE ${P()}_financeiro.ct_pagar
           SET LIBERADO_PAGAMENTO = :liberado,
               APROVADOR_ID = :aprovador,
               DATA_APROVACAO = :data
               ${acrescimo ? `, HISTORICO = CONCAT(IF(HISTORICO IS NULL OR HISTORICO = '', '', CONCAT(HISTORICO, '\\r\\n')), :acrescimo)` : ''}
         WHERE CODIGO IN (:lista)
    `, {
        type: QueryTypes.UPDATE,
        replacements: {
            lista,
            liberado: aprovado ? 'S' : 'N',
            aprovador: aprovado ? (Number(usuarioId) || null) : null,
            data: aprovado ? agoraLocal() : null,
            acrescimo,
        },
        transaction,
    });
    return afetados;
}

/** Título baixado: valor pago ou data de pagamento válida. */
function baixado(titulo) {
    const data = String(titulo.data_pagamento || titulo.DATA_PGTO || '').substring(0, 10);
    const pago = parseFloat(titulo.valor_pago ?? titulo.VALOR_PAGO) || 0;
    return pago > 0 || (/^\d{4}-\d{2}-\d{2}$/.test(data) && data > '1900-01-01');
}

module.exports = { complementos, aprovar, baixado, agoraLocal, ascii };
