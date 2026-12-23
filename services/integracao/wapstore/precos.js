const itens = require('./itens');
const { montar, diaLocal } = require('../tray/precos');

/*
 * Wapstore — preço dos produtos (decisão 10): PUT /products/price-batch { precos: [{ sku | idProduto e idAtributoSimples,
 * precoDe, precoPor, precoCusto, precoDefault: true, precoEspecial }] }.
 *
 * Preços pelo serviço único (services/precos: tabela da integração e índice do produto indexado; variação sem linha na tabela
 * usa a da grade); nada aqui grava preço no SAX. precoDe = preço da tabela; precoPor = promoção marcada, menor que o preço
 * e dentro da validade (o desktop só enviava a promoção SEM validade), ou o próprio preço. precoEspecial = tabela especial, se
 * houver. Preço zerado não vai (erro para o usuário). A promoção com validade sai da loja pela conferência noturna.
 */

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const moeda = (v) => String(v.toFixed(2)).replace('.', ',');

class ErroPreco extends Error {
    constructor(mensagem, { configuracao = false } = {}) { super(mensagem); this.configuracao = configuracao; }
}

function exigirTabela(conf) {
    if (!conf.tabelaPreco) throw new ErroPreco('A integração não tem a tabela de preço: escolha a tabela em "Estoque e preço" na tela da integração', { configuracao: true });
}

/** Contexto de preço dos produtos, com a linha da grade para a variação sem preço próprio. */
async function contextoProdutos(conf, produtos) {
    const ctxs = await require('../../precos').tabelas.contexto(produtos);
    await require('../magento2/precos').completarComGrade(ctxs, produtos, [conf.tabelaPreco, conf.tabelaEspecial].filter(Boolean));
    return ctxs;
}

/** Preços da loja (puro): { precoDe, precoPor, precoCusto, precoDefault, precoEspecial, promocao } ou { problema }. */
function campos(conf, ctx, { hoje = diaLocal() } = {}) {
    const m = montar(ctx, conf.tabelaPreco, { hoje });
    if (m.problema) return m;
    const e = conf.tabelaEspecial ? montar(ctx, conf.tabelaEspecial, { hoje }) : null;
    return { corpo: { precoDe: m.cheio, precoPor: m.preco, precoCusto: r2(m.custo), precoDefault: true, precoEspecial: e && !e.problema ? e.preco : 0 }, promocao: m.promocao, validade: m.validade };
}

const resumo = (p) => `preço ${moeda(p.corpo.precoDe)}${p.promocao ? `, promoção ${moeda(p.corpo.precoPor)}${p.validade ? ` até ${p.validade.split('-').reverse().join('/')}` : ''}` : ''}${p.corpo.precoEspecial ? `, especial ${moeda(p.corpo.precoEspecial)}` : ''}`;

/** Envia os preços. Devolve Map(produto → { ok, nada?, definitivo?, mensagem }). opcoes (testes): { lidos, contexto, hoje }. */
async function enviar(conf, http, produtos, opcoes = {}) {
    exigirTabela(conf);
    const lista = [...new Set(produtos.map(Number).filter((n) => n > 0))];
    const lidos = opcoes.lidos || await itens.ler(conf, 'produto', lista);
    const resultado = new Map();
    const alvos = new Map();
    for (const p of lista) {
        const a = lidos.get(p);
        if (!a || !a.integrar) { resultado.set(p, { ok: true, nada: true, mensagem: 'produto desmarcado para a Wapstore: nada a enviar' }); continue; }
        const id = itens.identificador(conf, a);
        if (id.espera) resultado.set(p, { ok: true, nada: true, mensagem: 'produto ainda sem código na loja: o preço vai com o cadastro' });
        else if (id.problema) resultado.set(p, { ok: false, definitivo: true, mensagem: `Não enviado: ${id.problema}` });
        else alvos.set(p, id);
    }
    const ctxs = alvos.size ? await (opcoes.contexto || ((ps) => contextoProdutos(conf, ps)))([...alvos.keys()]) : new Map();
    const linhas = [];
    const textos = new Map();
    for (const [p, id] of alvos) {
        const c = campos(conf, ctxs.get(p), { hoje: opcoes.hoje });
        if (c.problema) { resultado.set(p, { ok: false, definitivo: true, mensagem: `Não enviado: ${c.problema}` }); continue; }
        linhas.push({ codigo: p, corpo: { ...id, ...c.corpo } });
        textos.set(p, resumo(c));
    }
    const envio = linhas.length ? await itens.emLotes(http, 'products/price-batch', 'precos', linhas) : new Map();
    for (const l of linhas) {
        const motivo = envio.get(l.codigo);
        if (motivo && !(lidos.get(l.codigo) || {}).wapstore) { resultado.set(l.codigo, { ok: true, nada: true, mensagem: 'produto ainda sem código na loja: o preço vai com o cadastro' }); continue; }
        resultado.set(l.codigo, motivo ? { ok: false, mensagem: `Não enviado: a loja recusou o preço: ${motivo}` } : { ok: true, mensagem: `${textos.get(l.codigo)} enviado` });
    }
    return resultado;
}

module.exports = { enviar, campos, contextoProdutos, exigirTabela, diaLocal, ErroPreco };
