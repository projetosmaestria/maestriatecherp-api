/*
 * Magento 2 — preço dos produtos ligados (etapa 4; levantamento, decisão 11).
 *
 * Tabelas: as da integração (principal.integracao_magento2_tabela_preco, lista do desktop). A 1ª sem grupo de cliente é o
 * preço base; as com grupo viram preço por grupo (tier price, quantidade 1, todos os sites — como o desktop).
 * Valores: SEMPRE pelo serviço único de preços (services/precos: tabelas.contexto lê prod_tabprecos e o índice do
 * produto indexado, calculo.aplicarIndice) — nada aqui grava preço no SAX.
 *
 * Regras (o desktop mandava a promoção como preço e o special_from_date = agora a cada envio; defeito 9):
 *   preço base       POST /V1/products/base-prices { prices: [{ sku, price, store_id: 0 }] } (em lote); preço zerado não vai.
 *   promoção         marcada como promocional, maior que zero e dentro da validade → POST /V1/products/special-price com
 *                    price_to = validade 23:59:59 (sem validade: sem data final) e price_from mantido quando a loja já tem
 *                    a mesma promoção (senão, hoje 00:00:00). Promoção que acabou ou mudou: a anterior sai por
 *                    POST /V1/products/special-price-delete (lida antes por /special-price-information).
 *   grupo de cliente POST /V1/products/tier-prices (acrescenta/atualiza; nunca PUT, que apaga os outros preços por
 *                    quantidade do SKU — defeito 9 e decisão 11). O Magento pede o CÓDIGO do grupo: grupo numérico é
 *                    trocado pelo código (GET /V1/customerGroups/{id}). Promoção sem validade vale no grupo, como o desktop.
 * Respostas em lote do Magento: 200 com a lista dos itens recusados ({ message, parameters }); cada recusa vira erro do
 * produto daquele SKU.
 */

const LOTE = 100;
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const texto = (v) => String(v ?? '').trim();
const sn = (v) => texto(v).toUpperCase() === 'S';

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

/**
 * Preços de um produto numa tabela (puro). ctx = precos.tabelas.contexto(produto). Devolve null sem linha na tabela.
 * { preco, promocao, validade, promocaoAtiva, promocaoSemValidade }
 */
function precoDaTabela(ctx, tabela, { hoje = hojeLocal() } = {}) {
    if (!ctx) return null;
    const calculo = require('../../precos').calculo;
    const l = (ctx.linhas || []).find((x) => Number(x.TABELA) === Number(tabela));
    if (!l) return null;
    const indexado = !!(ctx.produto && ctx.produto.indexado);
    const preco = r2(calculo.aplicarIndice(l.PRECO, ctx.indice, indexado, 'aplicar'));
    const promocao = r2(calculo.aplicarIndice(l.PROMOCAO, ctx.indice, indexado, 'aplicar'));
    const validade = dataIso(l.VALID_PROM);
    const marcada = sn(l.PROMOCIONAL_MARCADO) && promocao > 0;
    return {
        preco, promocao, validade,
        promocaoAtiva: marcada && (!validade || validade >= hoje),
        promocaoSemValidade: marcada && !validade,
    };
}

/** O que enviar por SKU (puro). config = { base: tabela|null, grupos: [{ tabela, grupo(código) }] }. */
function montar(ctx, skus, config, { hoje = hojeLocal() } = {}) {
    const problemas = [];
    const base = [];
    const especiais = [];
    const grupos = [];
    let semPromocao = false;
    if (config.base) {
        const p = precoDaTabela(ctx, config.base, { hoje });
        if (!p) problemas.push(`o produto não tem preço na tabela ${config.base}`);
        else if (!(p.preco > 0)) problemas.push(`o preço do produto na tabela ${config.base} está zerado`);
        else {
            skus.forEach((sku) => base.push({ sku, price: p.preco, store_id: 0 }));
            if (p.promocaoAtiva && p.promocao < p.preco) skus.forEach((sku) => especiais.push({ sku, price: p.promocao, store_id: 0, price_to: p.validade ? `${p.validade} 23:59:59` : '' }));
            else semPromocao = true;
        }
    }
    for (const g of config.grupos || []) {
        const p = precoDaTabela(ctx, g.tabela, { hoje });
        if (!p || !(p.preco > 0)) { problemas.push(`o produto não tem preço na tabela ${g.tabela} (grupo ${g.grupo})`); continue; }
        const valor = p.promocaoSemValidade ? p.promocao : p.preco;
        skus.forEach((sku) => grupos.push({ sku, price: valor, price_type: 'fixed', website_id: 0, customer_group: g.grupo, quantity: 1 }));
    }
    return { problemas, base, especiais, grupos, semPromocao };
}

/**
 * Preço de grade (etapa 6): a variação sem linha numa tabela da integração usa a linha da grade (grade_tabprecos, pelo
 * contexto de grade do serviço de preços). O cadastro de grades copia o preço para as variações; a linha da grade cobre
 * a variação que ainda não recebeu a cópia. opcoes (testes): gradesDe(produtos) → Map(produto → grade), contextoGrade(grade).
 */
async function completarComGrade(ctxs, produtos, tabelas, opcoes = {}) {
    const faltam = produtos.filter((p) => {
        const ctx = ctxs.get(p);
        return tabelas.some((t) => !((ctx && ctx.linhas) || []).some((l) => Number(l.TABELA) === Number(t)));
    });
    if (!faltam.length || !tabelas.length) return;
    const gradesDe = opcoes.gradesDe || (async (ps) => {
        const { QueryTypes } = require('sequelize');
        const linhas = await require('../../../databases/sq_principal').query(`SELECT CODIGO AS p, GRADE AS g FROM ${require('../../../utils/banco_empresa').banco('publico')}.cad_prod
            WHERE CODIGO IN (:ps) AND IFNULL(GRADE, 0) > 0`, { type: QueryTypes.SELECT, replacements: { ps } });
        return new Map(linhas.map((l) => [Number(l.p), Number(l.g)]));
    });
    const contextoGrade = opcoes.contextoGrade || ((g) => require('../../precos').grade.contexto(g));
    const grades = await gradesDe(faltam);
    const cache = new Map();
    for (const p of faltam) {
        const g = grades.get(p);
        if (!g) continue;
        if (!cache.has(g)) cache.set(g, await contextoGrade(g));
        const cg = cache.get(g);
        if (!cg) continue;
        const ctx = ctxs.get(p) || { produto: cg.produto, indice: cg.indice, linhas: [] };
        const linhas = [...(ctx.linhas || [])];
        for (const l of cg.linhas || []) if (!linhas.some((x) => Number(x.TABELA) === Number(l.TABELA))) linhas.push(l);
        ctxs.set(p, { ...ctx, linhas, indice: ctx.indice ?? cg.indice });
    }
}

/** Código do grupo de cliente (numérico → GET customerGroups/{id}); cache por chamada. */
async function codigoDoGrupo(http, grupo, cache) {
    const g = texto(grupo);
    if (!/^\d+$/.test(g)) return g;
    if (cache.has(g)) return cache.get(g);
    let codigo = null;
    try {
        const r = await http.chamar('GET', `customerGroups/${g}`);
        codigo = r && r.code ? String(r.code) : null;
    } catch (e) { codigo = null; }
    cache.set(g, codigo);
    return codigo;
}

/** Recusas de um envio em lote ({ message, parameters }[]) → Map(sku → mensagem). */
function recusasPorSku(resposta, lista) {
    const mapa = new Map();
    const cliente = require('./cliente_http');
    for (const f of Array.isArray(resposta) ? resposta : []) {
        const params = Array.isArray(f && f.parameters) ? f.parameters.map(String) : Object.values((f && f.parameters) || {}).map(String);
        // As respostas em lote trazem os parâmetros em lista com marcadores nomeados (%sku, %fieldName...): troca na ordem
        let k = 0;
        let msg = cliente.mensagemDoMagento(f) || String((f && f.message) || 'recusado');
        msg = msg.replace(/%[A-Za-z_]+/g, (m) => (k < params.length ? params[k++] : m));
        const item = lista.find((i) => params.includes(String(i.sku)));
        if (item && /does not exist/i.test(String(f && f.message))) msg = `o SKU ${item.sku} não existe na loja`;
        if (item) mapa.set(item.sku, msg); else lista.forEach((i) => { if (!mapa.has(i.sku)) mapa.set(i.sku, msg); });
    }
    return mapa;
}

async function emLotes(http, rota, lista) {
    const recusas = new Map();
    for (let k = 0; k < lista.length; k += LOTE) {
        const lote = lista.slice(k, k + LOTE);
        try {
            const r = await http.chamar('POST', rota, { corpo: { prices: lote } });
            for (const [sku, msg] of recusasPorSku(r, lote)) recusas.set(sku, msg);
        } catch (erro) {
            lote.forEach((i) => recusas.set(i.sku, erro.message));
        }
    }
    return recusas;
}

/**
 * Envia os preços. Devolve Map(produto → { ok, mensagem }). opcoes (testes): { contexto(produtos) → Map, tabelas, skus, hoje }.
 */
async function enviar(conf, http, produtos, opcoes = {}) {
    const resultado = new Map();
    const lista = [...new Set(produtos.map(Number).filter((n) => n > 0))];
    const tabelas = opcoes.tabelas || (await require('./configuracao').tabelasPreco(conf.id));
    const baseLinha = tabelas.find((t) => !t.grupo);
    const cache = new Map();
    const grupos = [];
    const avisosGrupo = [];
    for (const t of tabelas.filter((x) => x.grupo)) {
        const codigo = await codigoDoGrupo(http, t.grupo, cache);
        if (codigo) grupos.push({ tabela: t.tabela, grupo: codigo });
        else avisosGrupo.push(`grupo de cliente ${t.grupo} não existe na loja (tabela ${t.tabela})`);
    }
    if (!baseLinha && !grupos.length) {
        const e = new Error(avisosGrupo.length ? `Nenhuma tabela de preços da integração pôde ser enviada: ${avisosGrupo.join('; ')}` : 'A integração não tem tabela de preços: escolha a tabela do preço base em "Preço enviado à loja"');
        e.configuracao = true;
        throw e;
    }
    const config = { base: baseLinha ? baseLinha.tabela : null, grupos };
    const skus = opcoes.skus || (await require('./estoque').skusLigados(conf.empresaId, lista));
    const contexto = opcoes.contexto || ((ps) => require('../../precos').tabelas.contexto(ps));
    const ctxs = lista.length ? await contexto(lista) : new Map();
    await completarComGrade(ctxs, lista, [config.base, ...grupos.map((g) => g.tabela)].filter(Boolean), opcoes);
    const envio = { base: [], especiais: [], grupos: [] };
    const skuProduto = new Map();
    const semPromocao = [];
    for (const produto of lista) {
        const s = skus.get(produto) || [];
        if (!s.length) { resultado.set(produto, { ok: true, nada: true, mensagem: 'produto sem SKU ligado ou desmarcado para a loja nesta empresa: nada a enviar' }); continue; }
        s.forEach((sku) => skuProduto.set(sku, [...(skuProduto.get(sku) || []), produto]));
        const m = montar(ctxs.get(produto), s, config, { hoje: opcoes.hoje });
        if (m.problemas.length) { resultado.set(produto, { ok: false, mensagem: `Preço não enviado: ${m.problemas.join('; ')}` }); continue; }
        envio.base.push(...m.base); envio.especiais.push(...m.especiais); envio.grupos.push(...m.grupos);
        if (m.semPromocao) semPromocao.push(...s);
        resultado.set(produto, { ok: true, mensagem: '' });
    }
    const recusa = (sku, msg) => (skuProduto.get(sku) || []).forEach((p) => resultado.set(p, { ok: false, mensagem: `a loja recusou o preço do SKU ${sku}: ${msg}` }));
    for (const [sku, msg] of await emLotes(http, 'products/base-prices', envio.base)) recusa(sku, msg);

    // Promoção: lê as atuais, apaga as que mudaram ou acabaram e grava as novas (price_from mantido quando igual)
    const comPromocao = envio.especiais.map((e) => e.sku);
    const consultarSkus = [...new Set([...comPromocao, ...semPromocao])];
    let atuais = [];
    for (let k = 0; k < consultarSkus.length; k += LOTE) {
        try {
            const r = await http.chamar('POST', 'products/special-price-information', { corpo: { skus: consultarSkus.slice(k, k + LOTE) } });
            atuais.push(...(Array.isArray(r) ? r : []));
        } catch (erro) { consultarSkus.slice(k, k + LOTE).forEach((sku) => recusa(sku, `promoção não conferida: ${erro.message}`)); }
    }
    atuais = atuais.filter((a) => Number(a.store_id || 0) === 0);
    const apagar = [];
    const gravar = [];
    for (const e of envio.especiais) {
        const igual = atuais.find((a) => a.sku === e.sku && Math.abs(Number(a.price) - e.price) < 0.005 && texto(a.price_to) === texto(e.price_to));
        atuais.filter((a) => a.sku === e.sku && a !== igual).forEach((a) => apagar.push(a));
        if (!igual) gravar.push({ ...e, price_from: `${opcoes.hoje || hojeLocal()} 00:00:00`, ...(e.price_to ? {} : { price_to: undefined }) });
    }
    atuais.filter((a) => semPromocao.includes(a.sku)).forEach((a) => apagar.push(a));
    if (apagar.length) {
        for (const [sku, msg] of await emLotes(http, 'products/special-price-delete', apagar.map((a) => ({ sku: a.sku, price: a.price, store_id: a.store_id || 0, price_from: a.price_from, price_to: a.price_to })))) recusa(sku, `promoção anterior não removida: ${msg}`);
    }
    const semVazios = gravar.map((g) => Object.fromEntries(Object.entries(g).filter(([, v]) => v !== undefined && v !== '')));
    for (const [sku, msg] of await emLotes(http, 'products/special-price', semVazios)) recusa(sku, `promoção: ${msg}`);
    for (const [sku, msg] of await emLotes(http, 'products/tier-prices', envio.grupos)) recusa(sku, `preço do grupo: ${msg}`);

    const promo = new Set(comPromocao);
    for (const [p, r] of resultado) {
        if (!r.ok || r.nada) continue;
        const s = skus.get(p) || [];
        const partes = [config.base ? `preço base da tabela ${config.base}` : null, s.some((x) => promo.has(x)) ? 'promoção' : null, grupos.length ? `${grupos.length} grupo(s) de cliente` : null].filter(Boolean);
        r.mensagem = `${partes.join(', ')} enviado(s)${avisosGrupo.length ? ` (${avisosGrupo.join('; ')})` : ''}`;
    }
    return resultado;
}

module.exports = { enviar, completarComGrade, montar, precoDaTabela, codigoDoGrupo, recusasPorSku, hojeLocal };
