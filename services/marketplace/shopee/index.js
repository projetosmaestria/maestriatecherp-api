const { QueryTypes } = require('sequelize');
const config = require('./config');
const cliente = require('./cliente');
const oauth = require('./oauth');
const repasses = require('./repasses');
const conversao = require('./conversao');
const contas = require('../mercado_livre/contas');
const movimentos = require('../mercado_livre/movimentos');

/*
 * Conciliação marketplace — Shopee (chamado 52493). Documentação: docs/conciliacao_marketplace/06_shopee_api.md.
 *
 * A loja é conectada pela Shopee Open Platform (oauth.js) e fica em marketplace_conta com PLATAFORMA = 'SHOPEE' e o
 * shop_id em USUARIO_EXTERNO_ID (acessos cifrados, renovação em contas.acessoValido). Os repasses viram movimentos da
 * fonte LIBERACAO (origem API), e a conciliação (tela, baixa, devolução, avulsos, estorno) é a mesma do Mercado Livre
 * (mercado_livre/conciliacao.js).
 *
 *   await shopee.sincronizar({ conta, inicio, fim, usuarioId })   // busca e grava; idempotente (movimentos.js)
 */

const MAX_DIAS = 92;
const DIA_MS = 24 * 3600 * 1000;

class ErroSincronizacao extends Error {
    constructor(mensagem, status = 422) {
        super(mensagem);
        this.status = status;
    }
}

const hojeLocal = (agora = Date.now()) => new Date(agora - 3 * 3600 * 1000).toISOString().slice(0, 10);
const diaValido = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));

/** Confere o período pedido (no máximo 92 dias, até hoje). Devolve { inicio, fim }. */
function periodo({ inicio, fim }, agora = Date.now()) {
    const hoje = hojeLocal(agora);
    const f = fim || hoje;
    if (!diaValido(f)) throw new ErroSincronizacao('Informe as datas no formato AAAA-MM-DD.');
    const i = inicio || new Date(Date.parse(`${f}T00:00:00Z`) - 6 * DIA_MS).toISOString().slice(0, 10);
    if (!diaValido(i)) throw new ErroSincronizacao('Informe as datas no formato AAAA-MM-DD.');
    if (f < i) throw new ErroSincronizacao('A data final é anterior à inicial.');
    if (f > hoje) throw new ErroSincronizacao('A data final não pode ser depois de hoje.');
    const dias = Math.round((Date.parse(`${f}T00:00:00Z`) - Date.parse(`${i}T00:00:00Z`)) / DIA_MS) + 1;
    if (dias > MAX_DIAS) throw new ErroSincronizacao(`Busque no máximo ${MAX_DIAS} dias por vez.`);
    return { inicio: i, fim: f };
}

async function emTransacao(fn) {
    const db = require('../../../databases/sq_principal');
    const t = await db.transaction();
    try {
        const r = await fn(t, db);
        await t.commit();
        return r;
    } catch (erro) {
        await t.rollback().catch(() => null);
        throw erro;
    }
}

async function marcarConta(conta, { erro = '' } = {}) {
    const db = require('../../../databases/sq_principal');
    const banco = `${require('../../../utils/banco_empresa').prefixo()}_principal`;
    const agora = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
    await db.query(`UPDATE ${banco}.marketplace_conta SET ULTIMO_ERRO = :erro${erro ? '' : ', ULTIMA_SINCRONIZACAO = :agora'} WHERE ID = :id`,
        { type: QueryTypes.UPDATE, replacements: { id: conta.id, erro: String(erro).slice(0, 255), agora } }).catch(() => null);
}

/**
 * Busca os repasses da loja no período e grava os movimentos que ainda não existem.
 * Devolve { periodo, pedidos, total, novos, existentes, avisos }.
 */
async function sincronizar({ conta, inicio, fim, usuarioId = 0, agora = Date.now() }) {
    if (!conta || conta.plataforma !== 'SHOPEE') throw new ErroSincronizacao('Esta conta não é de uma loja da Shopee.', 409);
    if (conta.situacao !== 'A') throw new ErroSincronizacao('A loja da Shopee não está conectada: conecte-a de novo.', 409);
    const p = periodo({ inicio, fim }, agora);
    try {
        const acesso = await contas.acessoValido(conta.id);
        const loja = { acesso, shopId: conta.usuario_externo_id };
        const liberados = await repasses.liberacoes(loja, p);
        const detalhes = new Map((await repasses.detalhes(loja, liberados.map((x) => x.order_sn))).map((d) => [String(d.order_sn), d]));
        const avisos = [];
        const lista = [];
        for (const l of liberados) {
            const d = detalhes.get(String(l.order_sn));
            if (!d) avisos.push(`Pedido ${l.order_sn}: a Shopee não devolveu o detalhe do repasse (entrou só o valor liberado).`);
            lista.push(...conversao.movimentosDoPedido(l, d));
        }
        try {
            lista.push(...conversao.movimentosDaCarteira(await repasses.carteira(loja, p)));
        } catch (erro) {
            if (!(erro instanceof cliente.ErroShopee) || erro.reautorizar) throw erro;
            avisos.push(`Extrato da carteira não lido (${erro.message}): saques e ajustes ficam de fora.`);
        }
        const r = await emTransacao((t) => movimentos.gravar({
            contaId: conta.id, empresaId: conta.empresa_id, fonte: 'LIBERACAO', origem: 'API', usuarioId, movimentos: lista,
            arquivo: { nome: `shopee-${conta.usuario_externo_id}-${p.inicio}-${p.fim}`, conteudo: JSON.stringify(lista), inicio: `${p.inicio} 00:00:00`, fim: `${p.fim} 23:59:59`, avisos },
        }, t));
        await marcarConta(conta);
        return { periodo: p, pedidos: liberados.length, total: r.total, novos: r.novos, existentes: r.existentes, avisos };
    } catch (erro) {
        if (erro instanceof cliente.ErroShopee || erro instanceof contas.ErroConta) await marcarConta(conta, { erro: erro.message });
        throw erro;
    }
}

module.exports = { config, cliente, oauth, repasses, conversao, sincronizar, periodo, ErroSincronizacao, ErroShopee: cliente.ErroShopee, MAX_DIAS };
