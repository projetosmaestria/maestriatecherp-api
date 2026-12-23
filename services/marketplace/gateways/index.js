const { QueryTypes } = require('sequelize');
const config = require('./config');
const cliente = require('./cliente');
const conexao = require('./conexao');
const conversao = require('./conversao');
const contas = require('../mercado_livre/contas');
const movimentos = require('../mercado_livre/movimentos');
const relatorio = require('../mercado_livre/relatorio_liberacoes');

/*
 * Conciliação marketplace — busca dos recebimentos do Pagar.me e do Mercado Pago (docs/conciliacao_marketplace/07_...md).
 *
 *   await gateways.sincronizar({ conta, inicio, fim, continuar, usuarioId })
 *     → { periodo, novos, existentes, total, avisos, incompleto, continuar }
 *
 * O front desiste em 60 s, então cada chamada trabalha até LIMITE_MS e devolve incompleto = true com "continuar" (texto
 * opaco), que volta na chamada seguinte. O que já veio está gravado: interromper e buscar de novo não duplica nada.
 *
 *   Pagar.me: um dia de cada vez; os recebíveis já gravados são pulados e só as cobranças dos novos são consultadas (para
 *     saber o pedido), em blocos gravados na hora. continuar = próximo dia.
 *   Mercado Pago: o relatório de liberações é gerado por ele em segundo plano. Reaproveita o já gerado para o mesmo
 *     período; senão pede um e espera. continuar = momento do pedido (para não pedir outro).
 */

const LIMITE_MS = 25000;
const BLOCO = 10; // cobranças por vez
const PAUSA_BLOCO_MS = 3200; // o Pagar.me aceita 200 consultas de cobrança por minuto
const PAUSA_RELATORIO_MS = 4000;
const DIA_MS = 24 * 3600 * 1000;
const { ErroGateway } = cliente;

let esperar = (ms) => new Promise((r) => setTimeout(r, ms));
/** Nos testes: não esperar de verdade. */
const usarEspera = (fn) => { esperar = fn; };

const diaValido = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`))
    && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;
const maisDias = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DIA_MS).toISOString().slice(0, 10);
const diaLocal = (v) => {
    const ms = v instanceof Date ? v.getTime() : Date.parse(v);
    return Number.isFinite(ms) ? new Date(ms - 3 * 3600 * 1000).toISOString().slice(0, 10) : '';
};

function periodo({ inicio, fim }, plataforma, agora = Date.now()) {
    const { maxDias, nome } = config.PLATAFORMAS[plataforma];
    const hoje = diaLocal(new Date(agora));
    const f = fim || hoje;
    const i = inicio || (diaValido(f) ? maisDias(f, -6) : '');
    if (!diaValido(f) || !diaValido(i)) throw new ErroGateway('Informe as datas no formato AAAA-MM-DD.');
    if (f < i) throw new ErroGateway('A data final é anterior à inicial.');
    if (f > hoje) throw new ErroGateway('A data final não pode ser depois de hoje.');
    if (Math.round((Date.parse(f) - Date.parse(i)) / DIA_MS) + 1 > maxDias) throw new ErroGateway(`Busque no máximo ${maxDias} dias por vez no ${nome}.`);
    return { inicio: i, fim: f };
}

const banco = () => ({ db: require('../../../databases/sq_principal'), P: `${require('../../../utils/banco_empresa').prefixo()}_principal` });

async function emTransacao(fn) {
    const t = await banco().db.transaction();
    try {
        const r = await fn(t);
        await t.commit();
        return r;
    } catch (erro) {
        await t.rollback().catch(() => null);
        throw erro;
    }
}

// ---------------------------------------------------------------- Pagar.me

async function jaGravados(conta, ids) {
    const { db, P } = banco();
    const achados = new Set();
    for (let i = 0; i < ids.length; i += 500) {
        const linhas = await db.query(`SELECT PAGAMENTO_ID AS id FROM ${P}.marketplace_movimento WHERE CONTA_ID = :c AND FONTE = 'LIBERACAO' AND PAGAMENTO_ID IN (:ids)`,
            { type: QueryTypes.SELECT, replacements: { c: conta.id, ids: ids.slice(i, i + 500) } });
        linhas.forEach((l) => achados.add(String(l.id)));
    }
    return achados;
}

/** Grupos das vendas já gravadas de cada cobrança (para o estorno da parcela cair na venda dela). */
async function gruposAnteriores(conta, cobrancas) {
    const { db, P } = banco();
    const linhas = await db.query(`SELECT DISTINCT REFERENCIA_EXTERNA AS cobranca, GRUPO AS grupo FROM ${P}.marketplace_movimento
         WHERE CONTA_ID = :c AND FONTE = 'LIBERACAO' AND TIPO = 'venda' AND REFERENCIA_EXTERNA IN (:l)`, { type: QueryTypes.SELECT, replacements: { c: conta.id, l: cobrancas } });
    const mapa = new Map();
    linhas.forEach((l) => mapa.set(l.cobranca, [...(mapa.get(l.cobranca) || []), l.grupo]));
    return mapa;
}

async function buscarPagarme({ conta, acesso, p, continuar, usuarioId, fimMs }) {
    const local = config.ler('PAGAR.ME').local;
    const r = { total: 0, novos: 0, existentes: 0, avisos: [] };
    let dia = diaValido(continuar) && continuar >= p.inicio && continuar <= p.fim ? continuar : p.inicio;
    for (; dia <= p.fim; dia = maisDias(dia, 1)) {
        if (Date.now() >= fimMs) return { ...r, continuar: dia };
        const recebiveis = await cliente.recebiveisDoDia(acesso, { recebedor: conta.usuario_externo_id, dia });
        const gravados = await jaGravados(conta, recebiveis.map((x) => String(x.id)));
        const novos = recebiveis.filter((x) => !gravados.has(String(x.id)));
        r.existentes += gravados.size;
        r.total += gravados.size;
        const porCobranca = new Map();
        for (const x of novos) porCobranca.set(String(x.charge_id || ''), [...(porCobranca.get(String(x.charge_id || '')) || []), x]);
        const ids = [...porCobranca.keys()];
        for (let i = 0; i < ids.length; i += BLOCO) {
            if (i && Date.now() >= fimMs) return { ...r, continuar: dia }; // ao menos um bloco por chamada: sempre anda
            const bloco = ids.slice(i, i + BLOCO);
            const comecou = Date.now();
            const cobrancas = await Promise.all(bloco.map((id) => (id ? cliente.cobranca(acesso, id) : null)));
            const anteriores = await gruposAnteriores(conta, bloco);
            const lista = bloco.flatMap((id, n) => conversao.movimentosDaCobranca(cobrancas[n], porCobranca.get(id), { anteriores: anteriores.get(id) || [] }));
            const g = await emTransacao((t) => movimentos.gravar({ contaId: conta.id, empresaId: conta.empresa_id, fonte: 'LIBERACAO', origem: 'API', usuarioId, movimentos: lista }, t));
            r.novos += g.novos;
            r.total += g.total;
            r.existentes += g.existentes;
            const sobra = PAUSA_BLOCO_MS - (Date.now() - comecou);
            if (!local && sobra > 0 && i + BLOCO < ids.length) await esperar(sobra);
        }
    }
    return { ...r, continuar: '' };
}

// ---------------------------------------------------------------- Mercado Pago

/** Relatório pronto do mesmo período. desde: só os criados a partir deste momento. */
function relatorioDoPeriodo(lista, p, desde) {
    return lista.find((x) => {
        if (diaLocal(x.inicio) !== p.inicio || diaLocal(x.fim) !== p.fim) return false;
        if (/^(pending|processing|in_process|error|failed)/i.test(x.situacao)) return false;
        const criado = Date.parse(x.criadoEm);
        return Number.isFinite(criado) && criado >= desde;
    }) || null;
}

async function buscarMercadoPago({ conta, acesso, p, continuar, usuarioId, fimMs, agora }) {
    const conciliacao = require('../mercado_livre/conciliacao');
    const o = { rede: cliente.REDE };
    const inicio = new Date(`${p.inicio}T00:00:00-03:00`);
    const fimDoDia = new Date(`${p.fim}T23:59:59-03:00`);
    const fim = fimDoDia.getTime() > agora ? new Date(agora) : fimDoDia;
    const pedidoEm = /^\d{13}$/.test(String(continuar || '')) ? Number(continuar) : 0;
    try {
        let pronto;
        let pediu = pedidoEm;
        if (pedidoEm) pronto = relatorioDoPeriodo(await relatorio.listar(acesso, o), p, pedidoEm - 60000);
        else {
            // Período fechado: serve qualquer um gerado depois do fim dele. Até hoje: só o dos últimos 15 minutos
            pronto = relatorioDoPeriodo(await relatorio.listar(acesso, o), p, fimDoDia.getTime() > agora ? agora - 15 * 60000 : fimDoDia.getTime());
            if (!pronto) {
                pediu = Date.now();
                await relatorio.criar(acesso, { inicio, fim }, o);
            }
        }
        while (!pronto) {
            if (Date.now() + PAUSA_RELATORIO_MS >= fimMs) return { total: 0, novos: 0, existentes: 0, avisos: [], continuar: String(pediu) };
            await esperar(PAUSA_RELATORIO_MS);
            pronto = relatorioDoPeriodo(await relatorio.listar(acesso, o), p, pediu - 60000);
        }
        const buffer = await relatorio.baixar(acesso, pronto.arquivo, o);
        try {
            const r = await conciliacao.importar(conta, { buffer, nome: pronto.arquivo, usuarioId, confirmarOutraConta: true, origem: 'API' });
            // Os pendentes do período são trocados pelos do relatório novo (as decisões ficam): só conta como novo o que não existia
            const novos = Math.max(0, r.novos - (r.substituidos || 0));
            return { total: r.total, novos, existentes: r.total - novos, avisos: r.avisos || [], continuar: '' };
        } catch (erro) {
            if (erro instanceof conciliacao.ErroConciliacao && /nenhum movimento|está vazio/.test(erro.message)) {
                return { total: 0, novos: 0, existentes: 0, avisos: ['O relatório do Mercado Pago não tem nenhuma liberação neste período.'], continuar: '' };
            }
            throw erro;
        }
    } catch (erro) {
        throw cliente.traduzir(erro, 'MERCADO_PAGO');
    }
}

// ----------------------------------------------------------------

async function sincronizar({ conta, inicio, fim, continuar = '', usuarioId = 0, agora = Date.now(), limiteMs = LIMITE_MS }) {
    const plataforma = conta && conta.plataforma;
    if (!config.ehGateway(plataforma)) throw new ErroGateway('Esta conta não é do Pagar.me nem do Mercado Pago.', 409);
    const { nome } = config.PLATAFORMAS[plataforma];
    if (conta.manual === 'S') throw new ErroGateway(`Esta conta do ${nome} foi cadastrada sem credencial: conecte-a em Contas e parâmetros ou importe o arquivo.`, 409);
    if (conta.situacao !== 'A') throw new ErroGateway(`A conta do ${nome} não está conectada: informe a credencial de novo em Contas e parâmetros.`, 409);
    const p = periodo({ inicio, fim }, plataforma, agora);
    cliente.exigirConfigurado(plataforma);
    const fimMs = Date.now() + limiteMs;
    try {
        const acesso = await contas.acessoValido(conta.id);
        const r = await (plataforma === 'PAGAR.ME' ? buscarPagarme : buscarMercadoPago)({ conta, acesso, p, continuar, usuarioId, fimMs, agora });
        if (!r.continuar) await contas.marcar(conta.id, { ULTIMO_ERRO: '', ULTIMA_SINCRONIZACAO: contas.agoraLocal() });
        return { ...r, periodo: p, incompleto: !!r.continuar };
    } catch (erro) {
        if (erro instanceof ErroGateway) {
            await contas.marcar(conta.id, { ULTIMO_ERRO: erro.message, ...(erro.codigo === 'credencial' ? { SITUACAO: 'R' } : {}) }).catch(() => null);
        }
        throw erro;
    }
}

module.exports = { config, conexao, conversao, sincronizar, periodo, relatorioDoPeriodo, usarEspera, ErroGateway };
