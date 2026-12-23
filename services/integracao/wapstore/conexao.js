const { criarCliente, chamadaPermitida, ErroWapstore } = require('./cliente_http');
const { ErroAcesso } = require('./acesso');
const conversao = require('./conversao');

/*
 * Wapstore — "Testar conexão": só consulta (nada é gravado na loja).
 *   GET /statuses?offset=0&limit=100   situações da loja (as mesmas da lista de escolha da tela)
 *   GET /orders?offset=0&limit=50      últimos pedidos: mostra as formas de pagamento, os canais, os fretes, os vendedores e
 *                                      os cupons vistos, para a tela sugerir nas ligações
 * Devolve { ok, etapa?, motivo?, situacoes, pedidos, vistos: { pagamentos, canais, transportadoras, vendedores, cupons }, avisos }.
 */

function vistosNosPedidos(pedidos) {
    const mapas = { pagamentos: new Map(), canais: new Map(), transportadoras: new Map(), vendedores: new Map(), cupons: new Map() };
    const por = (lista, codigo, nome) => { if (codigo && !mapas[lista].has(codigo.toLowerCase())) mapas[lista].set(codigo.toLowerCase(), { codigo, nome: nome || codigo }); };
    for (const p of pedidos) {
        const forma = conversao.formaPagamento(p);
        por('pagamentos', forma, forma);
        const c = conversao.canal(p);
        por('canais', c.nome || c.parceiro);
        const e = conversao.envio(p);
        por('transportadoras', e.codigo, e.nome);
        const v = conversao.vendedor(p);
        por('vendedores', v.seller, v.nome);
        por('cupons', v.cupom, v.hash);
    }
    return Object.fromEntries(Object.entries(mapas).map(([k, m]) => [k, [...m.values()]]));
}

/** Situações da loja: [{ id, nome }]. */
async function situacoes(cliente) {
    const { itens } = await cliente.listarPaginas('statuses', {}, 'status', { maxPaginas: 10 });
    return listaDeSituacoes(itens);
}
function listaDeSituacoes(itens) {
    const mapa = new Map();
    for (const s of itens) {
        const id = Number(s && (s.id ?? s.idStatus)) || 0;
        const nome = conversao.texto(s && (s.nome || s.titulo || s.descricao));
        if (id && !mapa.has(id)) mapa.set(id, { id, nome: nome || `Situação ${id}` });
    }
    return [...mapa.values()].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}

const frase = (t) => `${t.charAt(0).toUpperCase()}${t.slice(1)}${/[.!?]$/.test(t) ? '' : '.'}`;

async function testarConexao(conf, opcoes = {}) {
    const avisos = [];
    if (!conf.urlBase) return { ok: false, etapa: 'acesso', motivo: 'Informe o endereço da API da loja.' };
    if (!chamadaPermitida(conf.urlBase, opcoes.env)) {
        return { ok: false, etapa: 'servidor', motivo: 'As chamadas à Wapstore estão desligadas neste servidor da API (liberação feita pelo suporte da MaestriaTech).' };
    }
    const cliente = criarCliente(conf, { ...opcoes, origem: 'testar', insistir: true });
    let lista;
    try {
        lista = await situacoes(cliente);
    } catch (erro) {
        if (!(erro instanceof ErroWapstore) && !(erro instanceof ErroAcesso)) throw erro;
        return { ok: false, etapa: erro instanceof ErroAcesso || [401, 403].includes(erro.status) ? 'autenticacao' : 'conexao', motivo: frase(erro.message), status: erro.status || 0 };
    }
    let lidos = [];
    let total = 0;
    try {
        const r = await cliente.listarPaginas('orders', {}, 'pedidos', { maxPaginas: 1, porPagina: 50 });
        lidos = r.itens;
        total = r.total ?? lidos.length;
    } catch (erro) {
        if (!(erro instanceof ErroWapstore)) throw erro;
        avisos.push(`Não foi possível ler os pedidos: ${erro.message}.`);
    }
    const faltam = [conf.statusPedido, conf.statusOrcamento, conf.statusCancelado, conf.statusFinal].filter((s) => s && !lista.some((x) => x.id === s));
    if (lista.length && faltam.length) avisos.push(`Situação que não existe mais na loja: código ${[...new Set(faltam)].join(', ')}.`);
    return { ok: true, situacoes: lista, pedidos: total, vistos: vistosNosPedidos(lidos), avisos };
}

module.exports = { testarConexao, situacoes, listaDeSituacoes, vistosNosPedidos };
