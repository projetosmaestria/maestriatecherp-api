const { criarCliente, chamadaPermitida, ErroMagento2 } = require('./cliente_http');
const { acessoCompleto } = require('./configuracao');

/*
 * Magento 2 — "Testar conexão": só consultas (nada é gravado na loja).
 *   GET /store/websites       sites (website_id) — a empresa escolhe o seu (normalmente 1 por empresa)
 *   GET /store/storeConfigs   lojas/visões: código, site, moeda, idioma, fuso e URL
 *   GET /inventory/sources    (opcional) existe com o MSI ligado: sugere o modo de estoque e lista as fontes
 *   GET /products/attribute-sets/sets/list  conjuntos de atributos (catálogo, etapa 6: o dos produtos novos)
 * Devolve { ok, etapa?, motivo?, websites, lojas, msi, fontes, conjuntos, avisos }.
 */

async function testarConexao(conf, opcoes = {}) {
    const avisos = [];
    if (!acessoCompleto(conf)) {
        return { ok: false, etapa: 'acesso', motivo: conf && conf.autenticacao === 'OAUTH' ? 'Informe a URL da loja e as 4 chaves OAuth da integração.' : 'Informe a URL da loja e o token de integração.' };
    }
    if (!chamadaPermitida(conf.urlRest, opcoes.env)) {
        return { ok: false, etapa: 'servidor', motivo: 'As chamadas à loja Magento estão desligadas neste servidor da API (liberação feita pelo suporte da MaestriaTech).' };
    }
    const cliente = criarCliente(conf, { ...opcoes, origem: 'testar' });
    let websites;
    try {
        websites = await cliente.chamar('GET', 'store/websites');
    } catch (erro) {
        if (!(erro instanceof ErroMagento2)) throw erro;
        return { ok: false, etapa: erro.status === 401 ? 'autenticacao' : 'conexao', motivo: `${erro.message.charAt(0).toUpperCase()}${erro.message.slice(1)}.`, status: erro.status };
    }
    let configs = [];
    try {
        configs = await cliente.chamar('GET', 'store/storeConfigs');
    } catch (erro) {
        if (!(erro instanceof ErroMagento2)) throw erro;
        avisos.push(`Não foi possível ler as configurações das lojas: ${erro.message}.`);
    }
    let fontes = [];
    let msi = false;
    try {
        const r = await cliente.chamar('GET', 'inventory/sources', { query: { 'searchCriteria[pageSize]': 50 } });
        fontes = (r && Array.isArray(r.items) ? r.items : []).map((f) => ({ codigo: f.source_code, nome: f.name, ativa: f.enabled !== false }));
        msi = true;
    } catch (erro) {
        if (!(erro instanceof ErroMagento2)) throw erro;
        if (erro.status && erro.status !== 404) avisos.push(`Não foi possível ler as fontes de estoque (MSI): ${erro.message}.`);
    }
    let conjuntos = [];
    try {
        const r = await cliente.chamar('GET', 'products/attribute-sets/sets/list', { query: { 'searchCriteria[pageSize]': 200 } });
        conjuntos = (r && Array.isArray(r.items) ? r.items : []).map((c) => ({ id: Number(c.attribute_set_id), nome: c.attribute_set_name }));
    } catch (erro) {
        if (!(erro instanceof ErroMagento2)) throw erro;
        avisos.push(`Não foi possível ler os conjuntos de atributos: ${erro.message}.`);
    }
    const listaSites = (Array.isArray(websites) ? websites : []).filter((w) => Number(w.id) !== 0)
        .map((w) => ({ id: Number(w.id), codigo: w.code, nome: w.name, loja_padrao_id: w.default_group_id }));
    const lojas = (Array.isArray(configs) ? configs : []).map((c) => ({
        id: Number(c.id), codigo: c.code, website_id: Number(c.website_id), moeda: c.base_currency_code, idioma: c.locale, fuso: c.timezone,
        url: c.base_url || c.secure_base_url,
    }));
    if (conf.websiteId && !listaSites.some((w) => w.id === conf.websiteId)) avisos.push(`O site (website) ${conf.websiteId} configurado não existe na loja.`);
    if (lojas.some((l) => l.moeda && l.moeda !== 'BRL')) avisos.push('Há loja com moeda diferente de real (BRL).');
    return { ok: true, websites: listaSites, lojas, msi, fontes, conjuntos, avisos };
}

module.exports = { testarConexao };
