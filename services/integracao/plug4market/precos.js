const { QueryTypes } = require('sequelize');

/*
 * Xkey Marketplace (Plug4Market) — preço enviado ao marketplace (etapa 3), como o desktop
 * (uIntegracaoPlug4Market.integrarPrecoProduto).
 *
 * Valores: SEMPRE pelo serviço único de preços (services/precos: tabelas.contexto lê prod_tabprecos e o índice do produto
 * indexado; calculo.aplicarIndice) — nada aqui grava preço no SAX (trava scripts/verificar_precos.js).
 *
 * Para cada anúncio do produto (publico.produto_plug4market_anuncio; "integrar" desligado encerra, como o desktop):
 *   tabela      a do anúncio (TABELA_PRECO_ID) ou, sem ela, a da integração ("Tabela de preços do produto");
 *   price       preço da tabela (preço zerado ou sem linha na tabela não é enviado: erro para o usuário);
 *   promoção    marcada como promocional, maior que zero e com validade de hoje em diante → salePrice, saleDateStart
 *               (agora) e saleDateEnd (validade);
 *   canais      os canais do anúncio (publico.produto_plug4market_canais → canais_vendas_plug4market), menos o Mercado
 *               Livre (canal 7, como o desktop): { id, price, sellerId (Seller ID do Mercado Livre da integração),
 *               listingType (tipo de anúncio do canal, se não for NENHUM), forSale { salePrice, saleDateStart,
 *               saleDateEnd } } com o preço da tabela do canal no anúncio (sem tabela no canal: a do anúncio — decisão
 *               da web, o desktop mandava 0);
 *   PUT /products/{sku} { productId (ou o SKU da grade, com sku = SKU do anúncio), price, salePrice..., salesChannels }.
 * Diferença consciente: o desktop chamava PUT /products/0 quando o anúncio não tinha SKU; aqui o anúncio sem SKU é pulado.
 */

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const texto = (v) => String(v ?? '').trim();
const sn = (v) => texto(v).toUpperCase() === 'S';
const CANAL_MERCADO_LIVRE = 7;
const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}) => db().query(sql, { type: QueryTypes.SELECT, replacements });

function dataIso(v) {
    if (!v) return '';
    if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
    const t = texto(v).slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(t) && t > '1900-01-01' ? t : '';
}
function hojeLocal(agora = new Date()) {
    const p = (n) => String(n).padStart(2, '0');
    return `${agora.getFullYear()}-${p(agora.getMonth() + 1)}-${p(agora.getDate())}`;
}
function agoraIso(agora = new Date()) {
    const p = (n) => String(n).padStart(2, '0');
    return `${hojeLocal(agora)}T${p(agora.getHours())}:${p(agora.getMinutes())}:${p(agora.getSeconds())}Z`;
}

/** Preço de um produto numa tabela (puro). ctx = precos.tabelas.contexto(produto). null sem linha. */
function precoDaTabela(ctx, tabela, { hoje = hojeLocal() } = {}) {
    if (!ctx || !(Number(tabela) > 0)) return null;
    const calculo = require('../../precos').calculo;
    const l = (ctx.linhas || []).find((x) => Number(x.TABELA) === Number(tabela));
    if (!l) return null;
    const indexado = !!(ctx.produto && ctx.produto.indexado);
    const preco = r2(calculo.aplicarIndice(l.PRECO, ctx.indice, indexado, 'aplicar'));
    const promocao = r2(calculo.aplicarIndice(l.PROMOCAO, ctx.indice, indexado, 'aplicar'));
    const validade = dataIso(l.VALID_PROM);
    return { preco, promocao, validade, promocaoAtiva: sn(l.PROMOCIONAL_MARCADO) && promocao > 0 && !!validade && validade >= hoje };
}

/** Promoção no formato do marketplace (ou null). */
function promocaoDe(p, { agora = new Date() } = {}) {
    if (!p || !p.promocaoAtiva) return null;
    return { salePrice: p.promocao, saleDateStart: agoraIso(agora), saleDateEnd: `${p.validade}T23:59:59Z` };
}

/**
 * Corpo do PUT de um anúncio (puro). Devolve { corpo } ou { problema }.
 * opcoes: { conf, anuncio, ctx, canais: [{ canal_venda_id, tabela_preco_id, tipo_listagem }], grade, hoje, agora }.
 */
function montarCorpo({ conf, anuncio, ctx, canais = [], grade = '', hoje = hojeLocal(), agora = new Date() }) {
    const tabela = Number(anuncio.tabela_preco_id) || Number(conf.codigos && conf.codigos.tabela_preco_produto_id) || 0;
    if (!tabela) return { problema: 'sem tabela de preços: escolha a tabela no anúncio ou em "Tabela de preços do produto" da integração' };
    const p = precoDaTabela(ctx, tabela, { hoje });
    if (!p) return { problema: `o produto não tem preço na tabela ${tabela}` };
    if (!(p.preco > 0)) return { problema: `o preço do produto na tabela ${tabela} está zerado` };
    const corpo = grade ? { productId: grade, sku: anuncio.sku } : { productId: anuncio.sku };
    corpo.price = p.preco;
    const promo = promocaoDe(p, { agora });
    if (promo) Object.assign(corpo, promo);
    const lista = [];
    for (const c of canais) {
        if (Number(c.canal_venda_id) === CANAL_MERCADO_LIVRE) continue;
        const tabCanal = Number(c.tabela_preco_id) || tabela;
        const pc = precoDaTabela(ctx, tabCanal, { hoje });
        if (!pc || !(pc.preco > 0)) return { problema: `o produto não tem preço na tabela ${tabCanal} (canal ${c.canal_venda_id})` };
        const item = { id: Number(c.canal_venda_id), price: pc.preco };
        if (texto(conf.sellerIdMercadoLivre)) item.sellerId = texto(conf.sellerIdMercadoLivre);
        if (texto(c.tipo_listagem) && texto(c.tipo_listagem).toUpperCase() !== 'NENHUM') item.listingType = texto(c.tipo_listagem).toUpperCase();
        const pr = promocaoDe(pc, { agora });
        if (pr) item.forSale = pr;
        lista.push(item);
    }
    if (lista.length) corpo.salesChannels = lista;
    return { corpo, tabela };
}

/** Canais de venda do anúncio. */
async function canaisDoAnuncio(anuncioId) {
    return consultar(`SELECT c.CANAL_VENDA_ID AS canal_venda_id, NULLIF(pc.TABELA_PRECO_ID, 0) AS tabela_preco_id, c.TIPO_LISTAGEM AS tipo_listagem
          FROM ${B('publico')}.produto_plug4market_canais pc
          JOIN ${B('principal')}.canais_vendas_plug4market c ON c.ID = pc.CANAL_VENDA_ID
         WHERE pc.ANUNCIO_ID = :anuncio ORDER BY pc.ID`, { anuncio: Number(anuncioId) });
}

const jaIntegrado = (erro) => /cadastrado na plataforma/i.test(String(erro && erro.message));

/** Envia o preço de um produto a todos os anúncios dele. Devolve { ok, nada?, mensagem }. opcoes (testes): anuncios, ctx, canais, skuGrade. */
async function enviarItem(conf, http, produto, opcoes = {}) {
    if (!conf.flags || !conf.flags.integrar_preco) return { ok: true, nada: true, mensagem: 'envio do preço desligado na integração' };
    const estoque = require('./estoque');
    const lista = estoque.anunciosValidos(opcoes.anuncios || await estoque.anuncios(conf.empresaId, produto));
    if (!lista.length) return { ok: true, nada: true, mensagem: `produto ${produto} sem anúncio com SKU ligado ao MaestriaTech Marketplace nesta empresa: nada a enviar` };
    const ctx = opcoes.ctx !== undefined ? opcoes.ctx : await require('../../precos').tabelas.contexto(Number(produto));
    if (!ctx) return { ok: true, nada: true, mensagem: `produto ${produto} não existe mais: nada a enviar` };
    const grade = opcoes.skuGrade !== undefined ? opcoes.skuGrade : await estoque.skuDaGrade(conf, produto);
    const enviados = [];
    for (const a of lista) {
        const canais = opcoes.canais || await canaisDoAnuncio(a.id);
        const m = montarCorpo({ conf, anuncio: a, ctx, canais, grade, hoje: opcoes.hoje, agora: opcoes.agora });
        if (m.problema) return { ok: false, mensagem: `Não foi possível enviar o preço do produto ${produto} (SKU ${a.sku}): ${m.problema}` };
        try {
            await http.chamar('PUT', `products/${encodeURIComponent(a.sku)}`, { corpo: m.corpo });
            enviados.push(`${a.sku}: ${m.corpo.price.toFixed(2).replace('.', ',')}${m.corpo.salePrice ? ` (promoção ${m.corpo.salePrice.toFixed(2).replace('.', ',')})` : ''}`);
        } catch (erro) {
            if (jaIntegrado(erro)) { enviados.push(`${a.sku}: já integrado pela grade`); continue; }
            const motivo = erro.status === 404 ? `o SKU ${a.sku} não existe no MaestriaTech Marketplace` : erro.message;
            return { ok: false, mensagem: `Não foi possível enviar o preço do produto ${produto}: ${motivo}` };
        }
    }
    return { ok: true, mensagem: `preço enviado (${enviados.join('; ')})` };
}

module.exports = { precoDaTabela, promocaoDe, montarCorpo, canaisDoAnuncio, enviarItem, CANAL_MERCADO_LIVRE };
