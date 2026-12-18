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

/**
 * Por que cada título a pagar não pode ser excluído (DELETE /contas_pagar e estorno do pagamento de comissões):
 * Map código → [motivos]. Baixado, com lançamento em conta, gerado por faturamento ou enviado ao banco numa remessa de
 * pagamento (pagamento_titulo RE/AG; o gatilho de ct_pagar também recusa). Título que não existe: "não encontrado".
 */
async function bloqueiosExclusao(codigos, transaction) {
    const lista = [...new Set((codigos || []).map(Number).filter((c) => c > 0))];
    const mapa = new Map();
    if (!lista.length) return mapa;
    const db = (transaction && transaction.sequelize) || db_financeiro;
    const ler = (sql) => db.query(sql, { type: QueryTypes.SELECT, replacements: { lista }, transaction });
    const titulos = await ler(`SELECT p.CODIGO AS codigo, p.VALOR_PAGO AS valor_pago, IF(p.DATA_PGTO > '1900-01-01', DATE_FORMAT(p.DATA_PGTO, '%Y-%m-%d'), '') AS data_pagamento,
        p.CHAVE_MVTO AS chave_mvto, n.NUMERO_NF AS numero_nf
        FROM ${P()}_financeiro.ct_pagar p LEFT JOIN ${P()}_principal.cad_nf n ON n.CODIGO = p.CHAVE_MVTO AND p.CHAVE_MVTO > 0 WHERE p.CODIGO IN (:lista)`);
    // baixas-somente-leitura: só confere se há lançamento em conta
    const comLancamento = new Set((await ler(`SELECT DISTINCT CT_PAGAR_RECEB AS codigo FROM ${P()}_financeiro.contas_mvtos WHERE PAGAR_RECEB = 'P' AND CT_PAGAR_RECEB IN (:lista)`)).map((l) => Number(l.codigo)));
    // Base sem as tabelas da remessa de pagamento (a mesma API atende todos os clientes): nenhum em remessa
    const emRemessa = new Set((await ler(`SELECT PAGAR_ID AS codigo FROM ${P()}_financeiro.pagamento_titulo WHERE SITUACAO IN ('RE', 'AG') AND PAGAR_ID IN (:lista)`).catch(() => [])).map((l) => Number(l.codigo)));
    for (const c of lista) {
        const t = titulos.find((x) => Number(x.codigo) === c);
        const motivos = [];
        if (!t) motivos.push('não encontrado');
        else {
            if (baixado(t)) motivos.push('está baixado (estorne a baixa em Pagamentos)');
            if (comLancamento.has(c)) motivos.push('tem lançamento em conta');
            if (emRemessa.has(c)) motivos.push('foi enviado ao banco numa remessa de pagamento');
            if (Number(t.chave_mvto) > 0) motivos.push(`foi gerado pelo faturamento ${t.numero_nf ? `nº ${t.numero_nf}` : t.chave_mvto} (exclua ou altere pelo faturamento)`);
        }
        if (motivos.length) mapa.set(c, motivos);
    }
    return mapa;
}

/**
 * Linhas que só existem por causa do título (rateio, históricos, alçada pendente e remessa não enviada): saem junto
 * com ele, para não sobrar órfão (revisão do banco de 18/12/2026). A trilha da alçada fica, como histórico. Base sem
 * as tabelas da alçada ou da remessa (a mesma API atende todos os clientes): a tabela que não existe é ignorada.
 */
const FILHOS = [
    { tabela: 'ct_rateio', condicao: 'PAGAR_ID IN (:lista) AND IFNULL(RECEBER_ID, 0) = 0' },
    { tabela: 'historico_pagar', condicao: 'PAGAR_ID IN (:lista)' },
    { tabela: 'aprovacao_pendencia', condicao: 'PAGAR_ID IN (:lista)' },
    { tabela: 'aprovacao_titulo', condicao: 'PAGAR_ID IN (:lista)' },
    { tabela: 'pagamento_titulo', condicao: "PAGAR_ID IN (:lista) AND SITUACAO NOT IN ('RE', 'AG')" },
];

async function apagarFilhos(db, lista, transaction) {
    for (const f of FILHOS) {
        await db.query(`DELETE FROM ${P()}_financeiro.${f.tabela} WHERE ${f.condicao}`, { replacements: { lista }, transaction })
            .catch((erro) => { if (!/doesn't exist|ER_NO_SUCH_TABLE/i.test(String((erro && erro.message) || ''))) throw erro; });
    }
}

/**
 * Exclui títulos a pagar já conferidos por bloqueiosExclusao, na transação de quem chama. A quantidade excluída precisa
 * bater; erro do gatilho de ct_pagar (remessa, SQLSTATE 45000) sobe para quem chama responder 409.
 */
async function excluir(codigos, transaction) {
    const lista = [...new Set((codigos || []).map(Number).filter((c) => c > 0))];
    if (!lista.length) return 0;
    const db = (transaction && transaction.sequelize) || db_financeiro;
    await apagarFilhos(db, lista, transaction);
    const [, meta] = await db.query(`DELETE FROM ${P()}_financeiro.ct_pagar WHERE CODIGO IN (:lista)`, { replacements: { lista }, transaction });
    const excluidos = meta && meta.affectedRows !== undefined ? meta.affectedRows : Number(meta) || 0;
    if (excluidos !== lista.length) throw new Error('A quantidade excluída não confere; nada foi excluído.');
    return excluidos;
}

module.exports = { complementos, aprovar, baixado, agoraLocal, ascii, bloqueiosExclusao, excluir };
