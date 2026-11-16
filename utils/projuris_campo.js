const conversao = require('../services/financeiro/projuris/conversao');
const http = require('../services/financeiro/projuris/cliente_http');
const { QueryTypes } = require('sequelize');
const filiais = require('./filiais_usuario');

/*
 * Campo "Código no ProJuris" dos cadastros do SAX Web (aba ProJuris do desktop): tipo de recebimento, conta movimento,
 * plano financeiro, colaborador (usuário do ProJuris), centro de custo, projeto e cliente. Coluna PROJURIS_ID de cada
 * tabela, lida pela integração (services/financeiro/projuris).
 *
 * Tipos:
 *   'numero'          coluna int (centro_custo, projeto, projeto_atividades, cad_clie): só números
 *   'texto'           coluna text com o código numérico do ProJuris (ct_mvto, plano_financeiro, cad_vend)
 *   'tipo_pagamento'  tip_rece: um dos tipos de pagamento do ProJuris (BOLETO, PIX...); aceita os textos que o desktop
 *                     já gravou (ex.: "Cartão de crédito") e grava o código
 *
 * O campo só é gravado quando vem no corpo da requisição (projuris_id): telas e chamadas que não o enviam não apagam o
 * código. Vazio grava NULL.
 */

const ROTULO = 'Código no ProJuris';
const MAX_INT = 2147483647;

/** Valor recebido → { valor, problema } (valor null = sem código). */
function validar(valor, tipo = 'numero') {
    const t = String(valor ?? '').trim();
    if (!t || t === '0') return { valor: null, problema: null };
    if (tipo === 'tipo_pagamento') {
        const codigo = conversao.tipoPagamento(t);
        return codigo ? { valor: codigo, problema: null }
            : { valor: null, problema: `${ROTULO}: escolha um dos tipos de pagamento do ProJuris (${conversao.TIPOS_PAGAMENTO.join(', ')})` };
    }
    if (!/^\d{1,10}$/.test(t) || (tipo === 'numero' && Number(t) > MAX_INT)) {
        return { valor: null, problema: `${ROTULO}: informe só números (o código do cadastro no ProJuris)` };
    }
    return { valor: tipo === 'numero' ? Number(t) : String(Number(t)), problema: null };
}

/** projuris_id do corpo → { veio, valor, problema } (veio false: não gravar, mantém o atual). */
function doCorpo(body, tipo = 'numero') {
    if (!body || !Object.prototype.hasOwnProperty.call(body, 'projuris_id')) return { veio: false, valor: null, problema: null };
    return { veio: true, ...validar(body.projuris_id, tipo) };
}

/** Alguma empresa liberada ao usuário tem a integração com o ProJuris ligada (como as abas ProJuris do desktop). */
async function integracaoAtiva(req) {
    const ativas = await http.empresasAtivas();
    if (!ativas.length) return false;
    const permitidas = await filiais.permitidas(req);
    return ativas.some((a) => permitidas === null || permitidas.includes(a.empresaId));
}

/*
 * Coluna e filtro "Código no ProJuris" das listagens: marcados com `projuris: true` nos catálogos (COLUNAS e CAMPOS) e
 * escondidos quando nenhuma empresa liberada ao usuário tem a integração ligada (a mesma regra do campo no cadastro).
 * Falha ao consultar (base sem a tabela da integração) = escondido.
 *   permitido(req) => (chave, campo) => boolean     para o `permitido` dos catálogos
 */
async function permitido(req) {
    const ativa = await integracaoAtiva(req).catch(() => false);
    return (chave, c) => ativa || !(c && c.projuris);
}

const colunaFaltando = (e) => /Unknown column|ER_BAD_FIELD_ERROR/i.test(String((e && (e.original && e.original.code)) || '') + String((e && e.message) || ''));
const limpar = (v) => (v === null || v === undefined || String(v).trim() === '' || String(v).trim() === '0' ? null : String(v).trim());

/*
 * Leitura e gravação em SQL próprio, fora dos models: a coluna veio com a integração do desktop (05/2026) e uma base
 * com o desktop antigo pode não ter; aí o cadastro continua funcionando (leitura null, gravação ignorada).
 * tabela: nome completo (ex.: `${banco}.tip_rece`); chave: coluna da chave primária.
 */
async function ler(db, tabela, chave, id, transaction) {
    try {
        const [l] = await db.query(`SELECT PROJURIS_ID AS v FROM ${tabela} WHERE ${chave} = :id LIMIT 1`, { type: QueryTypes.SELECT, replacements: { id }, transaction });
        return l ? limpar(l.v) : null;
    } catch (e) {
        if (colunaFaltando(e)) return null;
        throw e;
    }
}

async function gravar(db, tabela, chave, id, valor, transaction) {
    try {
        await db.query(`UPDATE ${tabela} SET PROJURIS_ID = :v WHERE ${chave} = :id`, { type: QueryTypes.UPDATE, replacements: { id, v: valor === undefined ? null : valor }, transaction });
        return true;
    } catch (e) {
        if (colunaFaltando(e)) { console.warn(`${tabela} sem a coluna PROJURIS_ID: o código no ProJuris não foi gravado.`); return false; }
        throw e;
    }
}

/** Códigos de vários registros (listagem/exportação): { id: código }. */
async function lerVarios(db, tabela, chave, ids) {
    const lista = [...new Set((ids || []).filter((x) => x !== null && x !== undefined))];
    if (!lista.length) return {};
    try {
        const linhas = await db.query(`SELECT ${chave} AS id, PROJURIS_ID AS v FROM ${tabela} WHERE ${chave} IN (:ids)`, { type: QueryTypes.SELECT, replacements: { ids: lista } });
        return Object.fromEntries(linhas.map((l) => [l.id, limpar(l.v)]));
    } catch (e) {
        if (colunaFaltando(e)) return {};
        throw e;
    }
}

module.exports = { ROTULO, validar, doCorpo, integracaoAtiva, permitido, ler, gravar, lerVarios, limpar };
