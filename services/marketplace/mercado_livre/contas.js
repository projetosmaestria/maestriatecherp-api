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
// Marketplaces com conta conectada (chamado 52493: Shopee, loja = shop_id em USUARIO_EXTERNO_ID)
// e Pagar.me e Mercado Pago, ligados pela chave da API da própria empresa (services/marketplace/gateways): sem renovação.
// 'PAGAR.ME' é o valor do enum MARKETPLACE dos lotes (conciliacao_financeiro_marketplace).
const PLATAFORMAS_CHAVE = ['PAGAR.ME', 'MERCADO_PAGO'];
const PLATAFORMAS = ['MERCADO_LIVRE', 'SHOPEE', ...PLATAFORMAS_CHAVE];
const DO_MARKETPLACE = { SHOPEE: 'da Shopee', 'PAGAR.ME': 'do Pagar.me', MERCADO_PAGO: 'do Mercado Pago' };
const doMarketplace = (plataforma) => DO_MARKETPLACE[plataforma] || 'do Mercado Livre';
const porChave = (plataforma) => PLATAFORMAS_CHAVE.includes(plataforma);
const plataformaValida = (p) => (PLATAFORMAS.includes(String(p || '').toUpperCase()) ? String(p).toUpperCase() : PLATAFORMA);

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
    NOME_EXTERNO AS nome_externo, SITUACAO AS situacao, ULTIMO_ERRO AS ultimo_erro, MANUAL AS manual,
    DATE_FORMAT(TOKEN_EXPIRA_EM, '%Y-%m-%d %H:%i:%s') AS acesso_expira_em,
    DATE_FORMAT(ULTIMA_RENOVACAO, '%Y-%m-%d %H:%i:%s') AS ultima_renovacao,
    DATE_FORMAT(ULTIMA_SINCRONIZACAO, '%Y-%m-%d %H:%i:%s') AS ultima_sincronizacao,
    RELATORIO_CONFIGURADO AS relatorio_configurado, CONTA_MOVIMENTO_ID AS conta_movimento_id, CONTA_SAQUE_ID AS conta_saque_id,
    FORNECEDOR_ID AS fornecedor_id, TIPO_PAGAMENTO_ID AS tipo_pagamento_id, TOLERANCIA AS tolerancia, EMPRESAS_FATURAMENTO AS empresas_faturamento,
    DATE_FORMAT(CONECTADA_EM, '%Y-%m-%d %H:%i:%s') AS conectada_em, CONECTADA_POR AS conectada_por,
    DATE_FORMAT(DESCONECTADA_EM, '%Y-%m-%d %H:%i:%s') AS desconectada_em`;

const SITUACOES = { A: 'Conectada', R: 'Autorizar de novo', D: 'Desconectada' };

/** Códigos de empresa de uma lista ("5,7", [5, '7']...): inteiros positivos, sem repetir, em ordem. */
function listaEmpresas(valor) {
    const itens = Array.isArray(valor) ? valor : String(valor ?? '').split(/[,;\s]+/);
    return [...new Set(itens.map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0))].sort((a, b) => a - b);
}

/**
 * Empresas cujos pedidos e títulos a conta concilia (chamado 52438): a da conta e as que faturam por ela
 * (EMPRESAS_FATURAMENTO). Ex.: conta da Matriz (1) com as notas da filial de SP (5) = [1, 5].
 */
function empresasDaConta(conta) {
    if (!conta) return [];
    const principal = Number(conta.empresa_id) || 0;
    return [principal, ...listaEmpresas(conta.empresas_faturamento).filter((n) => n !== principal)].filter(Boolean);
}

const paraTela = (l) => (l ? {
    ...l, empresas_faturamento: listaEmpresas(l.empresas_faturamento).filter((n) => n !== Number(l.empresa_id)),
    situacao_texto: l.manual === 'S' ? (l.situacao === 'D' ? 'Inativa' : 'Ativa (arquivo)') : (SITUACOES[l.situacao] || l.situacao),
} : null);

async function listar({ empresas = null, incluirDesconectadas = false, plataformas = PLATAFORMAS } = {}, o = {}) {
    const { db, banco } = opcoes(o);
    if (Array.isArray(empresas) && !empresas.length) return [];
    const where = ['PLATAFORMA IN (:plataformas)'];
    if (Array.isArray(empresas)) where.push('EMPRESA_ID IN (:empresas)');
    if (!incluirDesconectadas) where.push("SITUACAO <> 'D'");
    const linhas = await db.query(`SELECT ${CAMPOS_TELA} FROM ${banco}.marketplace_conta WHERE ${where.join(' AND ')} ORDER BY EMPRESA_ID, APELIDO, ID`,
        { type: QueryTypes.SELECT, replacements: { plataformas, empresas } });
    return linhas.map(paraTela);
}

/**
 * A conta do Mercado Pago é a mesma do Mercado Livre (mesmo número): cadastrada nas duas plataformas, os movimentos dela
 * seriam conciliados duas vezes. 409 quando o número está ativo na outra.
 */
async function conferirMesmaConta(numero, plataforma, o = {}) {
    const outra = { MERCADO_PAGO: 'MERCADO_LIVRE', MERCADO_LIVRE: 'MERCADO_PAGO' }[plataforma];
    if (!outra) return;
    const { db, banco } = opcoes(o);
    const [l] = await db.query(`SELECT EMPRESA_ID AS empresa_id FROM ${banco}.marketplace_conta WHERE PLATAFORMA = :outra AND USUARIO_EXTERNO_ID = :numero AND SITUACAO <> 'D'`,
        { type: QueryTypes.SELECT, replacements: { outra, numero: String(numero) }, transaction: o.transaction });
    if (l) throw new ErroConta(`A conta ${numero} já está cadastrada como conta ${doMarketplace(outra)} na empresa ${l.empresa_id}. É a mesma carteira: use uma só, para as vendas não serem conciliadas duas vezes.`, 409);
}

/** Grava colunas de controle da conta (situação, último erro, sincronização). campos: só nomes fixos do código. */
async function marcar(id, campos, o = {}) {
    const { db, banco } = opcoes(o);
    const valores = { ...campos, ...(campos.ULTIMO_ERRO === undefined ? {} : { ULTIMO_ERRO: String(campos.ULTIMO_ERRO).slice(0, 255) }) };
    await db.query(`UPDATE ${banco}.marketplace_conta SET ${Object.keys(valores).map((c) => `${c} = :${c}`).join(', ')} WHERE ID = :id`,
        { type: QueryTypes.UPDATE, replacements: { ...valores, id: Number(id) || 0 } });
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
async function gravarConexao({ empresaId, apelido = '', token, externo, usuarioId = 0, agora = Date.now(), plataforma = PLATAFORMA }, o = {}) {
    const { db, banco } = opcoes(o);
    plataforma = plataformaValida(plataforma);
    const usuarioExternoId = String((externo && externo.id) || token.usuarioExternoId || '').trim();
    if (!usuarioExternoId) throw new ErroConta(`${{ SHOPEE: 'A Shopee', 'PAGAR.ME': 'O Pagar.me', MERCADO_PAGO: 'O Mercado Pago' }[plataforma] || 'O Mercado Livre'} não informou qual é a conta autorizada.`, 502);
    const ctx = contexto(plataforma, usuarioExternoId);
    const valores = {
        plataforma, usuarioExternoId, empresaId: Number(empresaId), apelido: String(apelido || '').trim().slice(0, 60),
        nomeExterno: String((externo && externo.apelido) || '').slice(0, 100),
        acesso: cripto.cifrar(token.acesso, ctx), renovacao: cripto.cifrar(token.renovacao, ctx),
        expira: token.expiraEm ? paraLocal(token.expiraEm) : null, escopos: token.escopos || '', porChave: porChave(plataforma) ? 1 : 0, agora: agoraLocal(agora), usuarioId: Number(usuarioId) || 0,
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
                throw new ErroConta(`Esta conta ${doMarketplace(plataforma)} já está ligada à empresa ${atual.empresa_id}. Desconecte-a lá antes de ligar a outra empresa.`, 409);
            }
            antes = await obter(atual.id, { db, banco, transaction: t });
            await db.query(`UPDATE ${banco}.marketplace_conta
                   SET ACCESS_TOKEN = :acesso, REFRESH_TOKEN = :renovacao, TOKEN_EXPIRA_EM = :expira, ESCOPOS = :escopos, SITUACAO = 'A',
                       MANUAL = IF(:porChave = 1, 'N', MANUAL), ULTIMO_ERRO = '', NOME_EXTERNO = :nomeExterno, APELIDO = IF(:apelido = '', APELIDO, :apelido),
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
 * Conta cadastrada à mão (etapa 2, sem OAuth: os movimentos vêm do arquivo importado). dados: { empresaId, numero
 * (número da conta no Mercado Pago, o do nome do arquivo), apelido, contaMovimento, contaSaque, fornecedor,
 * tipoPagamento, tolerancia, empresasFaturamento (outras empresas que faturam pela conta; undefined = mantém) }. A mesma
 * conta não fica em duas empresas (409); reativa a inativa da mesma empresa.
 * Devolve { id, novo, antes }.
 */
async function gravarManual({ id = null, empresaId, numero, apelido = '', contaMovimento = null, contaSaque = null, fornecedor = null, tipoPagamento = null, tolerancia = null, empresasFaturamento, usuarioId = 0, plataforma = PLATAFORMA }, o = {}) {
    const { db, banco } = opcoes(o);
    const valores = {
        plataforma: plataformaValida(plataforma), numero: String(numero || '').trim(), empresaId: Number(empresaId), apelido: String(apelido || '').trim().slice(0, 60),
        contaMovimento: Number(contaMovimento) || null, contaSaque: Number(contaSaque) || null, fornecedor: Number(fornecedor) || null,
        tipoPagamento: Number(tipoPagamento) || null, tolerancia: tolerancia === null || tolerancia === undefined || tolerancia === '' ? null : Math.round(Number(tolerancia) * 100) / 100,
        agora: agoraLocal(), usuarioId: Number(usuarioId) || 0,
        manterEmpresas: empresasFaturamento === undefined ? 1 : 0,
        empresasFaturamento: listaEmpresas(empresasFaturamento).filter((n) => n !== Number(empresaId)).join(',').slice(0, 100),
    };
    await conferirMesmaConta(valores.numero, valores.plataforma, { db, banco, transaction: o.transaction });
    const t = o.transaction || await db.transaction();
    try {
        const [mesma] = await db.query(`SELECT ID AS id, EMPRESA_ID AS empresa_id, SITUACAO AS situacao, MANUAL AS manual FROM ${banco}.marketplace_conta
             WHERE PLATAFORMA = :plataforma AND USUARIO_EXTERNO_ID = :numero FOR UPDATE`, { type: QueryTypes.SELECT, replacements: valores, transaction: t });
        let alvo = id ? Number(id) : null;
        if (mesma && Number(mesma.id) !== alvo) {
            if (Number(mesma.empresa_id) !== valores.empresaId) {
                throw new ErroConta(`A conta ${valores.numero} ${doMarketplace(valores.plataforma)} já está cadastrada na empresa ${mesma.empresa_id}. A mesma conta não pode ficar em duas empresas.`, 409);
            }
            if (alvo || mesma.situacao !== 'D') throw new ErroConta(`A conta ${valores.numero} já está cadastrada nesta empresa.`, 409);
            alvo = Number(mesma.id); // reativa
        }
        let antes = null;
        if (alvo) {
            antes = await obter(alvo, { db, banco, transaction: t });
            if (!antes) throw new ErroConta('Conta do marketplace não encontrada.', 404);
            if (antes.manual !== 'S' && antes.usuario_externo_id !== valores.numero) throw new ErroConta(`O número de uma conta conectada ${doMarketplace(antes.plataforma)} não pode ser alterado.`, 409);
            if (antes.usuario_externo_id !== valores.numero || Number(antes.empresa_id) !== valores.empresaId) {
                const [uso] = await db.query(`SELECT COUNT(*) AS qtd FROM ${banco}.marketplace_movimento WHERE CONTA_ID = :id`, { type: QueryTypes.SELECT, replacements: { id: alvo }, transaction: t });
                if (Number(uso && uso.qtd) > 0) throw new ErroConta('A conta já tem movimentos importados: o número e a empresa não podem mais ser alterados (cadastre outra conta).', 409);
            }
            await db.query(`UPDATE ${banco}.marketplace_conta
                   SET USUARIO_EXTERNO_ID = :numero, EMPRESA_ID = :empresaId, APELIDO = :apelido, CONTA_MOVIMENTO_ID = :contaMovimento, CONTA_SAQUE_ID = :contaSaque,
                       FORNECEDOR_ID = :fornecedor, TIPO_PAGAMENTO_ID = :tipoPagamento, TOLERANCIA = :tolerancia,
                       EMPRESAS_FATURAMENTO = IF(:manterEmpresas = 1, EMPRESAS_FATURAMENTO, :empresasFaturamento),
                       SITUACAO = IF(MANUAL = 'S', 'A', SITUACAO), DESCONECTADA_EM = IF(MANUAL = 'S', NULL, DESCONECTADA_EM),
                       ATUALIZADO_EM = :agora, ATUALIZADO_POR = :usuarioId
                 WHERE ID = :id`, { type: QueryTypes.UPDATE, replacements: { ...valores, id: alvo }, transaction: t });
        } else {
            [alvo] = await db.query(`INSERT INTO ${banco}.marketplace_conta
                   (EMPRESA_ID, PLATAFORMA, USUARIO_EXTERNO_ID, APELIDO, SITUACAO, MANUAL, CONTA_MOVIMENTO_ID, CONTA_SAQUE_ID, FORNECEDOR_ID, TIPO_PAGAMENTO_ID,
                    TOLERANCIA, EMPRESAS_FATURAMENTO, CONECTADA_EM, CONECTADA_POR, ATUALIZADO_EM, ATUALIZADO_POR)
                VALUES (:empresaId, :plataforma, :numero, :apelido, 'A', 'S', :contaMovimento, :contaSaque, :fornecedor, :tipoPagamento,
                    :tolerancia, :empresasFaturamento, :agora, :usuarioId, :agora, :usuarioId)`, { type: QueryTypes.INSERT, replacements: valores, transaction: t });
        }
        if (!o.transaction) await t.commit();
        return { id: alvo, novo: !antes, antes };
    } catch (erro) {
        if (!o.transaction) await t.rollback();
        throw erro;
    }
}

/** Parâmetros por tipo da conta (marketplace_parametro, CONTA_ID = conta): substitui os tipos enviados. */
async function gravarParametros(conta, tipos, usuarioId = 0, o = {}) {
    const { db, banco } = opcoes(o);
    const t = o.transaction || await db.transaction();
    try {
        for (const [tipo, p] of Object.entries(tipos)) {
            const valores = {
                empresa: conta.empresa_id, conta: conta.id, tipo, plano: Number(p.plano) || null, centro: Number(p.centro) || null,
                fornecedor: Number(p.fornecedor) || null, tipoPagamento: Number(p.tipo_pagamento) || null, agora: agoraLocal(), usuario: Number(usuarioId) || 0,
            };
            await db.query(`INSERT INTO ${banco}.marketplace_parametro (EMPRESA_ID, CONTA_ID, TIPO, PLANO_FINANCEIRO_ID, CENTRO_CUSTO_ID, FORNECEDOR_ID, TIPO_PAGAMENTO_ID, ATUALIZADO_EM, ATUALIZADO_POR)
                VALUES (:empresa, :conta, :tipo, :plano, :centro, :fornecedor, :tipoPagamento, :agora, :usuario)
                ON DUPLICATE KEY UPDATE PLANO_FINANCEIRO_ID = VALUES(PLANO_FINANCEIRO_ID), CENTRO_CUSTO_ID = VALUES(CENTRO_CUSTO_ID), FORNECEDOR_ID = VALUES(FORNECEDOR_ID),
                    TIPO_PAGAMENTO_ID = VALUES(TIPO_PAGAMENTO_ID), ATUALIZADO_EM = VALUES(ATUALIZADO_EM), ATUALIZADO_POR = VALUES(ATUALIZADO_POR)`,
            { type: QueryTypes.INSERT, replacements: valores, transaction: t });
        }
        if (!o.transaction) await t.commit();
    } catch (erro) {
        if (!o.transaction) await t.rollback();
        throw erro;
    }
}

/**
 * Decide se renova e faz a renovação (sem banco). linha: { PLATAFORMA, USUARIO_EXTERNO_ID, ACCESS_TOKEN, REFRESH_TOKEN,
 * TOKEN_EXPIRA_EM, SITUACAO }. Devolve { acesso, gravar } — gravar = colunas a atualizar (null se não renovou).
 * Lança ErroConta (com .reautorizar) quando a conta precisa ser autorizada de novo.
 */
/** Renovação do acesso conforme o marketplace da conta (a da Shopee precisa da loja). */
function renovacaoDa(linha) {
    if (linha.PLATAFORMA === 'SHOPEE') {
        const shopee = require('../shopee/oauth');
        return (renovacao, x) => shopee.renovar(renovacao, { ...x, shopId: linha.USUARIO_EXTERNO_ID });
    }
    return oauth.renovar;
}

async function renovarSeNecessario(linha, { agora = Date.now(), renovar = null, env = process.env } = {}) {
    if (!linha) throw new ErroConta('Conta do marketplace não encontrada.', 404);
    if (linha.SITUACAO === 'D') throw new ErroConta('Esta conta do marketplace está desconectada. Conecte-a de novo.', 409);
    const ctx = contexto(linha.PLATAFORMA, linha.USUARIO_EXTERNO_ID);
    if (porChave(linha.PLATAFORMA)) {
        // Chave da API: vale até ser trocada no serviço. Recusada (situação R), só com uma chave nova
        if (linha.SITUACAO !== 'A') throw new ErroConta(`A credencial da conta ${doMarketplace(linha.PLATAFORMA)} foi recusada: informe outra em Contas e parâmetros.`, 409);
        let chave;
        try { chave = cripto.decifrar(linha.ACCESS_TOKEN, ctx, env); } catch (erro) { throw Object.assign(new ErroConta(erro.message, 409), { reautorizar: true }); }
        if (!chave) throw new ErroConta(`A conta ${doMarketplace(linha.PLATAFORMA)} está sem credencial: conecte-a em Contas e parâmetros.`, 409);
        return { acesso: chave, gravar: cripto.precisaRecifrar(linha.ACCESS_TOKEN, env) ? { ACCESS_TOKEN: cripto.cifrar(chave, ctx, env) } : null };
    }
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
        novo = await (renovar || renovacaoDa(linha))(renovacao, { agora, env });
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

module.exports = { listar, obter, marcar, conferirMesmaConta, agoraLocal, doMarketplace, porChave, PLATAFORMAS_CHAVE, empresasDaConta, listaEmpresas, gravarConexao, gravarManual, gravarParametros, desconectar, renovarSeNecessario, acessoValido, contexto, ErroConta, PLATAFORMA, PLATAFORMAS, SITUACOES };
