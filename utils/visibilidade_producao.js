const { QueryTypes } = require('sequelize');
const dbProducao = require('../databases/sq_producao');
const filiais = require('./filiais_usuario');
const helper = require('./helper.util');

/*
 * Quais ordens de produção (producoes) o usuário vê, como no desktop:
 *   - só as das empresas liberadas (Colaboradores > Liberação de filial), em toda tela do PPCP;
 *   - na consulta de ordens de produção, sem a permissão 400.12 (Visualiza todas as produções), só as que ele
 *     mesmo criou (PRODUCAO_USUARIO_ID), como u_dm_ordem_producao.pas.
 * Supervisor e acesso restrito veem todas.
 *
 *   await condicao(req, 'p')                 ' AND p.FILIAL IN (1,3)' (empresas)
 *   await condicao(req, 'p', { proprias: true })   ... e, sem 400.12, ' AND p.PRODUCAO_USUARIO_ID = 7'
 *   await liberada(req, producaoId, opcoes)  true/false para uma OP
 *   await operacoesLiberadas(req, [ids])     true se todas as operações (operacao_producao.ID) existem e são de OPs visíveis
 */

async function condicao(req, alias = 'p', { proprias = false } = {}) {
    let sql = await filiais.condicao(req, `${alias}.FILIAL`);
    if (proprias && !(await helper.verificarPermissao('400.12', req.userId))) {
        sql += ` AND ${alias}.PRODUCAO_USUARIO_ID = ${Number(req.userId) || 0}`;
    }
    return sql;
}

async function liberada(req, producaoId, opcoes = {}) {
    const id = Number(producaoId);
    if (!Number.isInteger(id) || id <= 0) return false;
    const linhas = await dbProducao.query(`SELECT 1 ok FROM producoes p WHERE p.CODIGO = :id ${await condicao(req, 'p', opcoes)}`,
        { replacements: { id }, type: QueryTypes.SELECT });
    return linhas.length > 0;
}

async function operacoesLiberadas(req, ids) {
    const lista = [...new Set((ids || []).map(Number).filter((id) => Number.isInteger(id) && id > 0))];
    if (!lista.length) return false;
    const cond = await condicao(req, 'p');
    const [r] = await dbProducao.query(`SELECT COUNT(*) qtd FROM operacao_producao op JOIN producoes p ON p.CODIGO = op.PRODUCAO
        WHERE op.ID IN (:lista) ${cond}`, { replacements: { lista }, type: QueryTypes.SELECT });
    return Number(r.qtd) === lista.length;
}

module.exports = { condicao, liberada, operacoesLiberadas };
