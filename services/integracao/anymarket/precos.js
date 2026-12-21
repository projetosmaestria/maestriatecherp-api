/*
 * AnyMarket — preço dos produtos ligados (decisão 11).
 *
 * Pendência PRECO_PRODUTO no formato do desktop: ID_OBJETO = produto (prioridade 11). Quem põe na fila: o serviço único
 * de preços (services/precos/extensoes.js aoGravarPreco, quando a tabela gravada é a "Tabela de preço do produto" da
 * integração, e aoGravarCusto, para os produtos com o preço pelo custo) e o "enviar agora" de Produtos > Mais ações.
 *
 * Valores SEMPRE pelo serviço único de preços (services/precos: tabelas.contexto lê prod_tabprecos e o índice do produto
 * indexado; calculo.aplicarIndice) — nada aqui grava preço no SAX. Tabela: TABELA_PRECO_PRODUTO_ID da integração.
 *
 * Como o preço vai depende de "Controle de preço" do produto (ou da grade) na empresa (CONTROLE_PRECO, o
 * definitionPriceScope da AnyMarket):
 *   SKU              PATCH /v2/products/{produto}/skus/{sku} (merge-patch) { price: preço "de", sellPrice: preço "por" }.
 *                    Códigos como o catálogo grava (etapa 2): variação de grade = id do produto da grade
 *                    (grade_anymarket_ids, tipo ID) + id do SKU (produto_anymarket_ids, tipo ID); produto simples (ou
 *                    código que falta) = procurado na AnyMarket pelo partnerId do SKU (código tipo SKU ou, sem ele, o
 *                    código do produto): GET /v2/products?sku=. SKU que não está na AnyMarket = erro definitivo.
 *   SKU_MARKETPLACE  GET /v2/skus/marketplaces?partnerID={sku} e PUT /v2/skus/marketplaces/prices
 *                    [{ id do anúncio, price, discountPrice }] em todos os anúncios do SKU.
 *   COST             o preço sai do custo na AnyMarket: vai junto com o estoque (PUT stocks cost); aqui nada é enviado.
 *
 * Preço "por": a promoção da tabela quando marcada como promocional, maior que zero, menor que o preço e dentro da
 * validade (sem validade = vale sempre); senão o próprio preço. O desktop mandava a promoção mesmo vencida.
 */

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const texto = (v) => String(v ?? '').trim();
const sn = (v) => texto(v).toUpperCase() === 'S';

class ErroPreco extends Error {
    constructor(mensagem, { configuracao = false } = {}) { super(mensagem); this.configuracao = configuracao; }
}

function hojeLocal(agora = new Date()) {
    const p = (n) => String(n).padStart(2, '0');
    return `${agora.getFullYear()}-${p(agora.getMonth() + 1)}-${p(agora.getDate())}`;
}
function dataIso(v) {
    if (!v) return '';
    if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
    const t = texto(v).slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(t) && t > '1900-01-01' ? t : '';
}

/** Preço "de" e "por" (puro). ctx = precos.tabelas.contexto(produto). Devolve { de, por, validade } ou { problema }. */
function montar(ctx, tabela, { hoje = hojeLocal() } = {}) {
    if (!ctx) return { problema: 'produto não encontrado no MaestriaTech' };
    const calculo = require('../../precos').calculo;
    const l = (ctx.linhas || []).find((x) => Number(x.TABELA) === Number(tabela));
    if (!l) return { problema: `o produto não tem preço na tabela ${tabela}` };
    const indexado = !!(ctx.produto && ctx.produto.indexado);
    const de = r2(calculo.aplicarIndice(l.PRECO, ctx.indice, indexado, 'aplicar'));
    if (!(de > 0)) return { problema: `o preço do produto na tabela ${tabela} está zerado` };
    const promocao = r2(calculo.aplicarIndice(l.PROMOCAO, ctx.indice, indexado, 'aplicar'));
    const validade = dataIso(l.VALID_PROM);
    const ativa = sn(l.PROMOCIONAL_MARCADO) && promocao > 0 && promocao < de && (!validade || validade >= hoje);
    return { de, por: ativa ? promocao : de, validade: ativa ? validade : '' };
}

const valor = (v) => String(Number(v).toFixed(2)).replace('.', ',');
const descricao = (m) => `preço ${valor(m.de)}${m.por < m.de ? ` por ${valor(m.por)}${m.validade ? ` até ${m.validade.split('-').reverse().join('/')}` : ''}` : ''}`;

/** Produto e SKU da AnyMarket: { produtoId, skuId } ou null (não está na AnyMarket). */
async function localizarSku(http, l, produto) {
    if (l.grade && l.gradeIds[0] && l.ids[0]) return { produtoId: l.gradeIds[0], skuId: l.ids[0] };
    const partner = l.skus[0] || String(produto);
    const r = await http.chamar('GET', 'products', { query: { sku: partner, limit: 5 } });
    for (const p of (Array.isArray(r) ? r : (r && r.content) || [])) {
        const s = (p.skus || []).find((x) => texto(x.partnerId) === partner);
        if (s) return { produtoId: p.id, skuId: s.id };
    }
    return null;
}

async function enviarSku(http, l, m, produto) {
    const achado = await localizarSku(http, l, produto);
    if (!achado) {
        return { ok: false, definitivo: true, mensagem: `Não enviado: o SKU ${l.skus[0] || produto} não está na AnyMarket (envie o produto pelo catálogo ou confira o código em Produtos > Mais ações > AnyMarket)` };
    }
    const { produtoId, skuId } = achado;
    try {
        await http.chamar('PATCH', `products/${encodeURIComponent(produtoId)}/skus/${encodeURIComponent(skuId)}`, { corpo: { price: m.de, sellPrice: m.por }, tipoConteudo: 'application/merge-patch+json' });
    } catch (erro) {
        if ([400, 404, 422].includes(erro.status)) return { ok: false, definitivo: true, mensagem: `Não enviado: a AnyMarket recusou o preço do SKU ${skuId}: ${erro.message}` };
        throw erro;
    }
    return { ok: true, mensagem: `${descricao(m)} enviado ao SKU ${skuId}` };
}

async function enviarAnuncios(http, l, m, produto) {
    const codigos = l.skus.length ? l.skus : [String(produto)];
    const anuncios = [];
    for (const partner of codigos) {
        const r = await http.chamar('GET', 'skus/marketplaces', { query: { partnerID: partner } });
        (Array.isArray(r) ? r : (r && r.content) || []).forEach((a) => { if (a && a.id) anuncios.push(a.id); });
    }
    if (!anuncios.length) return { ok: true, nada: true, mensagem: `o SKU ${codigos.join(', ')} não tem anúncios na AnyMarket: nada a enviar` };
    let resposta;
    try {
        resposta = await http.chamar('PUT', 'skus/marketplaces/prices', { corpo: anuncios.map((id) => ({ id, price: m.de, discountPrice: m.por })) });
    } catch (erro) {
        if ([400, 422].includes(erro.status)) return { ok: false, definitivo: true, mensagem: `Não enviado: a AnyMarket recusou o preço dos anúncios: ${erro.message}` };
        throw erro;
    }
    const falhas = (Array.isArray(resposta) ? resposta : []).filter((x) => x && texto(x.errorMsg));
    if (falhas.length) {
        const parcial = falhas.length < anuncios.length ? ` (os demais ${anuncios.length - falhas.length} anúncio(s) receberam o preço)` : '';
        return { ok: false, definitivo: !parcial, mensagem: `Não enviado: ${falhas.map((f) => `anúncio ${f.id}: ${texto(f.errorMsg)}`).join('; ')}${parcial}` };
    }
    return { ok: true, mensagem: `${descricao(m)} enviado a ${anuncios.length} anúncio(s)` };
}

/**
 * Envia os preços. Devolve Map(produto → { ok, nada?, definitivo?, mensagem }). opcoes (testes): { contexto(produtos) →
 * Map, ligados (Map de estoque.ligados), hoje }.
 */
async function enviar(conf, http, produtos, opcoes = {}) {
    if (!conf.tabelaPrecoProduto) throw new ErroPreco('A integração não tem a tabela de preço do produto: escolha a tabela na aba Dados da tela da integração', { configuracao: true });
    const lista = [...new Set(produtos.map(Number).filter((n) => n > 0))];
    const ligados = opcoes.ligados || (await require('./estoque').ligados(conf.empresaId, lista));
    const resultado = new Map();
    const enviaveis = [];
    for (const p of lista) {
        const l = ligados.get(p);
        if (!l) resultado.set(p, { ok: true, nada: true, mensagem: 'produto desmarcado para a AnyMarket nesta empresa: nada a enviar' });
        else if (l.controle === 'COST') resultado.set(p, { ok: true, nada: true, mensagem: 'preço controlado pelo custo: vai junto com o estoque' });
        else enviaveis.push(p);
    }
    const contexto = opcoes.contexto || ((ps) => require('../../precos').tabelas.contexto(ps));
    const ctxs = enviaveis.length ? await contexto(enviaveis) : new Map();
    for (const produto of enviaveis) {
        const m = montar(ctxs.get(produto), conf.tabelaPrecoProduto, { hoje: opcoes.hoje });
        if (m.problema) { resultado.set(produto, { ok: false, definitivo: true, mensagem: `Não enviado: ${m.problema}` }); continue; }
        const l = ligados.get(produto);
        try {
            resultado.set(produto, l.controle === 'SKU_MARKETPLACE' ? await enviarAnuncios(http, l, m, produto) : await enviarSku(http, l, m, produto));
        } catch (erro) {
            resultado.set(produto, { ok: false, mensagem: `Não enviado: ${erro.message}` });
        }
    }
    return resultado;
}

module.exports = { enviar, montar, hojeLocal, ErroPreco };
