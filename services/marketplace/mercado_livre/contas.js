const { QueryTypes } = require('sequelize');
const cripto = require('./cripto');
const oauth = require('./oauth');

/*
 * Conciliação marketplace — contas conectadas (${DB_PREFIX}_principal.marketplace_conta).
 *
 *   await contas.listar({ empresas })                    // sem os acessos (empresas: lista de filiais ou null = todas)
 *   await contas.obter(id)                               // sem os acessos
 *   await contas.gravarConexao({ empresaId, token, ... })  // depois do retorno do OAuth: insere ou reconecta
 *   await contas.desconectar(id, usuarioId)              // apaga os acessos e marca D
 *   await contas.acessoValido(id)                        // access token pronto para usar (renova se preciso)
 *
 * Os acessos são gravados criptografados (cripto.js), com o contexto "<PLATAFORMA>:<user_id>" no AAD, e nunca
 * saem desta camada. Renovação com trava (SELECT ... FOR UPDATE na linha da conta): o refresh token do Mercado
 * Livre é de uso único, então duas renovações ao mesmo tempo derrubariam a conexão; o novo é gravado na mesma
 * transação, logo depois da resposta.
 */

const PLATAFORMA = 'MERCADO_LIVRE';

class ErroConta extends Error {
    constructor(mensagem, status = 400) {
        super(mensagem);
        this.status = status;
    }
}

const contexto = (plataforma, usuarioExternoId) => `${plataforma}:${usuarioExternoId}`;
const agoraLocal = (ms = Date.now()) => new Date(ms - 3 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
const paraLocal = (d) => agoraLocal(d instanceof Date ? d.getTime() : new Date(d).getTime());

function opcoes(o = {}) {
    return {
        db: o.db || require('../../../databases/sq_principal'),
        banco: o.banco || `${require('../../../utils/banco_empresa').prefixo()}_principal`,
    };
}

const CAMPOS_TELA = `
    ID AS id, EMPRESA_ID AS empresa_id, PLATAFORMA AS plataforma, USUARIO_EXTERNO_ID AS usuario_externo_id, APELIDO AS apelido,
    NOME_EXTERNO AS nome_externo, SITUACAO AS situacao, ULTIMO_ERRO AS ultimo_erro,
    DATE_FORMAT(TOKEN_EXPIRA_EM, '%Y-%m-%d %H:%i:%s') AS acesso_expira_em,
    DATE_FORMAT(ULTIMA_RENOVACAO, '%Y-%m-%d %H:%i:%s') AS ultima_renovacao,
    DATE_FORMAT(ULTIMA_SINCRONIZACAO, '%Y-%m-%d %H:%i:%s') AS ultima_sincronizacao,
    RELATORIO_CONFIGURADO AS relatorio_configurado, CONTA_MOVIMENTO_ID AS conta_movimento_id, CONTA_SAQUE_ID AS conta_saque_id,
    FORNECEDOR_ID AS fornecedor_id, TIPO_PAGAMENTO_ID AS tipo_pagamento_id, TOLERANCIA AS tolerancia,
    DATE_FORMAT(CONECTADA_EM, '%Y-%m-%d %H:%i:%s') AS conectada_em, CONECTADA_POR AS conectada_por,
    DATE_FORMAT(DESCONECTADA_EM, '%Y-%m-%d %H:%i:%s') AS desconectada_em`;

const SITUACOES = { A: 'Conectada', R: 'Autorizar de novo', D: 'Desconectada' };
const paraTela = (l) => (l ? { ...l, situacao_texto: SITUACOES[l.situacao] || l.situacao } : null);

async function listar({ empresas = null, incluirDesconectadas = false } = {}, o = {}) {
    const { db, banco } = opcoes(o);
    if (Array.isArray(empresas) && !empresas.length) return [];
    const where = ['PLATAFORMA = :plataforma'];
    if (Array.isArray(empresas)) where.push('EMPRESA_ID IN (:empresas)');
    if (!incluirDesconectadas) where.push("SITUACAO <> 'D'");
    const linhas = await db.query(`SELECT ${CAMPOS_TELA} FROM ${banco}.marketplace_conta WHERE ${where.join(' AND ')} ORDER BY EMPRESA_ID, APELIDO, ID`,
        { type: QueryTypes.SELECT, replacements: { plataforma: PLATAFORMA, empresas } });
    return linhas.map(paraTela);
}

async function obter(id, o = {}) {
    const { db, banco } = opcoes(o);
    const [l] = await db.query(`SELECT ${CAMPOS_TELA} FROM ${banco}.marketplace_conta WHERE ID = :id`,
        { type: QueryTypes.SELECT, replacements: { id: Number(id) || 0 }, transaction: o.transaction });
    return paraTela(l || null);
}

/**
 * Grava a conexão autorizada. token: saída de oauth.trocarCodigo; externo: { id, apelido } de /users/me.
 * A mesma conta do marketplace só fica numa empresa (409 se já estiver ligada a outra).
 * Devolve { id, novo, antes }.
 */
async function gravarConexao({ empresaId, apelido = '', token, externo, usuarioId = 0, agora = Date.now() }, o = {}) {
    const { db, banco } = opcoes(o);
    const usuarioExternoId = String((externo && externo.id) || token.usuarioExternoId || '').trim();
    if (!usuarioExternoId) throw new ErroConta('O Mercado Livre não informou qual é a conta autorizada.', 502);
    const ctx = contexto(PLATAFORMA, usuarioExternoId);
    const valores = {
        plataforma: PLATAFORMA, usuarioExternoId, empresaId: Number(empresaId), apelido: String(apelido || '').trim().slice(0, 60),
        nomeExterno: String((externo && externo.apelido) || '').slice(0, 100),
        acesso: cripto.cifrar(token.acesso, ctx), renovacao: cripto.cifrar(token.renovacao, ctx),
        expira: paraLocal(token.expiraEm), escopos: token.escopos || '', agora: agoraLocal(agora), usuarioId: Number(usuarioId) || 0,
    };
    const t = o.transaction || await db.transaction();
    try {
        const [atual] = await db.query(`SELECT ID AS id, EMPRESA_ID AS empresa_id, SITUACAO AS situacao FROM ${banco}.marketplace_conta
             WHERE PLATAFORMA = :plataforma AND USUARIO_EXTERNO_ID = :usuarioExternoId FOR UPDATE`,
        { type: QueryTypes.SELECT, replacements: valores, transaction: t });
        let id;
        let antes = null;
        if (atual) {
            if (Number(atual.empresa_id) !== valores.empresaId) {
                throw new ErroConta(`Esta conta do Mercado Livre já está ligada à empresa ${atual.empresa_id}. Desconecte-a lá antes de ligar a outra empresa.`, 409);
            }
            antes = await obter(atual.id, { db, banco, transaction: t });
            await db.query(`UPDATE ${banco}.marketplace_conta
                   SET ACCESS_TOKEN = :acesso, REFRESH_TOKEN = :renovacao, TOKEN_EXPIRA_EM = :expira, ESCOPOS = :escopos, SITUACAO = 'A',
                       ULTIMO_ERRO = '', NOME_EXTERNO = :nomeExterno, APELIDO = IF(:apelido = '', APELIDO, :apelido),
                       ULTIMA_RENOVACAO = :agora, CONECTADA_EM = :agora, CONECTADA_POR = :usuarioId, DESCONECTADA_EM = NULL, DESCONECTADA_POR = 0,
                       ATUALIZADO_EM = :agora, ATUALIZADO_POR = :usuarioId
                 WHERE ID = :id`, { type: QueryTypes.UPDATE, replacements: { ...valores, id: atual.id }, transaction: t });
            id = atual.id;
        } else {
            [id] = await db.query(`INSERT INTO ${banco}.marketplace_conta
                   (EMPRESA_ID, PLATAFORMA, USUARIO_EXTERNO_ID, APELIDO, NOME_EXTERNO, ACCESS_TOKEN, REFRESH_TOKEN, TOKEN_EXPIRA_EM, ESCOPOS, SITUACAO,
                    ULTIMA_RENOVACAO, CONECTADA_EM, CONECTADA_POR, ATUALIZADO_EM, ATUALIZADO_POR)
                VALUES (:empresaId, :plataforma, :usuarioExternoId, :apelido, :nomeExterno, :acesso, :renovacao, :expira, :escopos, 'A',
                    :agora, :agora, :usuarioId, :agora, :usuarioId)`, { type: QueryTypes.INSERT, replacements: valores, transaction: t });
        }
        if (!o.transaction) await t.commit();
        return { id, novo: !atual, antes };
    } catch (erro) {
        if (!o.transaction) await t.rollback();
        throw erro;
    }
}

async function desconectar(id, usuarioId = 0, o = {}) {
    const { db, banco } = opcoes(o);
    await db.query(`UPDATE ${banco}.marketplace_conta
           SET ACCESS_TOKEN = NULL, REFRESH_TOKEN = NULL, TOKEN_EXPIRA_EM = NULL, SITUACAO = 'D', ULTIMO_ERRO = '',
               DESCONECTADA_EM = :agora, DESCONECTADA_POR = :usuarioId, ATUALIZADO_EM = :agora, ATUALIZADO_POR = :usuarioId
         WHERE ID = :id`, { type: QueryTypes.UPDATE, replacements: { id: Number(id) || 0, usuarioId: Number(usuarioId) || 0, agora: agoraLocal() }, transaction: o.transaction });
}

/**
 * Decide se renova e faz a renovação (sem banco). linha: { PLATAFORMA, USUARIO_EXTERNO_ID, ACCESS_TOKEN, REFRESH_TOKEN,
 * TOKEN_EXPIRA_EM, SITUACAO }. Devolve { acesso, gravar } — gravar = colunas a atualizar (null se não renovou).
 * Lança ErroConta (com .reautorizar) quando a conta precisa ser autorizada de novo.
 */
async function renovarSeNecessario(linha, { agora = Date.now(), renovar = oauth.renovar, env = process.env } = {}) {
    if (!linha) throw new ErroConta('Conta do marketplace não encontrada.', 404);
    if (linha.SITUACAO === 'D') throw new ErroConta('Esta conta do marketplace está desconectada. Conecte-a de novo.', 409);
    const ctx = contexto(linha.PLATAFORMA, linha.USUARIO_EXTERNO_ID);
    let acesso;
    let renovacao;
    try {
        acesso = cripto.decifrar(linha.ACCESS_TOKEN, ctx, env);
        renovacao = cripto.decifrar(linha.REFRESH_TOKEN, ctx, env);
    } catch (erro) {
        const e = new ErroConta(erro.message, 409);
        e.reautorizar = true;
        throw e;
    }
    // TOKEN_EXPIRA_EM está em hora de Brasília (DATETIME sem fuso)
    const expira = linha.TOKEN_EXPIRA_EM ? new Date(`${String(linha.TOKEN_EXPIRA_EM).replace(' ', 'T').slice(0, 19)}-03:00`) : null;
    if (acesso && linha.SITUACAO === 'A' && !oauth.precisaRenovar(expira, agora)) {
        // Chave trocada: regrava com a atual sem renovar
        const recifrar = cripto.precisaRecifrar(linha.ACCESS_TOKEN, env) || cripto.precisaRecifrar(linha.REFRESH_TOKEN, env);
        return { acesso, gravar: recifrar ? { ACCESS_TOKEN: cripto.cifrar(acesso, ctx, env), REFRESH_TOKEN: cripto.cifrar(renovacao, ctx, env) } : null };
    }
    let novo;
    try {
        novo = await renovar(renovacao, { agora, env });
    } catch (erro) {
        if (erro && erro.reautorizar) {
            const e = new ErroConta(erro.message, 409);
            e.reautorizar = true;
            throw e;
        }
        throw erro;
    }
    return {
        acesso: novo.acesso,
        gravar: {
            ACCESS_TOKEN: cripto.cifrar(novo.acesso, ctx, env), REFRESH_TOKEN: cripto.cifrar(novo.renovacao, ctx, env),
            TOKEN_EXPIRA_EM: paraLocal(novo.expiraEm), ESCOPOS: novo.escopos || '', SITUACAO: 'A', ULTIMO_ERRO: '', ULTIMA_RENOVACAO: agoraLocal(agora),
        },
    };
}

/** Access token pronto para usar, renovando com trava quando preciso. */
async function acessoValido(id, o = {}) {
    const { db, banco } = opcoes(o);
    const t = await db.transaction();
    try {
        const [linha] = await db.query(`SELECT ID, PLATAFORMA, USUARIO_EXTERNO_ID, ACCESS_TOKEN, REFRESH_TOKEN, SITUACAO,
                   DATE_FORMAT(TOKEN_EXPIRA_EM, '%Y-%m-%d %H:%i:%s') AS TOKEN_EXPIRA_EM
              FROM ${banco}.marketplace_conta WHERE ID = :id FOR UPDATE`,
        { type: QueryTypes.SELECT, replacements: { id: Number(id) || 0 }, transaction: t });
        let r;
        try {
            r = await renovarSeNecessario(linha, o);
        } catch (erro) {
            if (erro.reautorizar && linha) {
                await db.query(`UPDATE ${banco}.marketplace_conta SET SITUACAO = 'R', ULTIMO_ERRO = :erro WHERE ID = :id`,
                    { type: QueryTypes.UPDATE, replacements: { id: linha.ID, erro: String(erro.message).slice(0, 255) }, transaction: t });
                await t.commit();
            } else await t.rollback();
            throw erro;
        }
        if (r.gravar) {
            const campos = Object.keys(r.gravar);
            await db.query(`UPDATE ${banco}.marketplace_conta SET ${campos.map((c) => `${c} = :${c}`).join(', ')} WHERE ID = :id`,
                { type: QueryTypes.UPDATE, replacements: { ...r.gravar, id: linha.ID }, transaction: t });
        }
        await t.commit();
        return r.acesso;
    } catch (erro) {
        if (!t.finished) await t.rollback().catch(() => null);
        throw erro;
    }
}

module.exports = { listar, obter, gravarConexao, desconectar, renovarSeNecessario, acessoValido, contexto, ErroConta, PLATAFORMA, SITUACOES };
