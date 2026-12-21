const { QueryTypes } = require('sequelize');
const anuncios = require('./anuncios');
const { CANAL_MERCADO_LIVRE } = require('./catalogo_envio');

/*
 * Xkey Marketplace (Plug4Market), etapa 6c: "Buscar canais" — traz para o anúncio do SAX os canais em que o SKU já está
 * à venda no painel (GET /products/{sku}: salesChannels e mercadoLivreAds), como o desktop:
 *   - por anúncio: botão "Anúncios/Canais" de TFrmProdutoFilialCanaisPlug4Market (btnAnunciosCanaisClick), que preenche a
 *     tela para o usuário gravar;
 *   - em massa: "Atualizar canais dos produtos" de TFrmParametroPlug4Market (sbAtualizarCanaisVendasProdutosClick), que
 *     grava direto, com filtro opcional de canal e a tabela de preços escolhida para os canais incluídos.
 *
 * Regras (as do desktop):
 *   - salesChannels: cada código (menos o 7, Mercado Livre) vira um canal do anúncio, com o canal de venda ativo de mesmo
 *     código (principal.canais_vendas_plug4market.CANAL_VENDA_ID), se o anúncio ainda não tem esse canal;
 *   - mercadoLivreAds: cada anúncio do Mercado Livre que ainda não está em nenhum canal do anúncio preenche o primeiro canal
 *     do Mercado Livre sem código com o mesmo tipo de listagem (gold_special = Clássico, gold_pro = Premium); sem ele, inclui
 *     o canal ativo do Mercado Livre desse tipo de listagem com o código do anúncio.
 * Diferenças conscientes:
 *   - código de canal da loja sem canal de venda ativo no SAX vira aviso (o desktop gravava um canal 0);
 *   - canal já presente com outro código de canal da loja de mesmo número não é repetido; anúncio do Mercado Livre cujo
 *     canal já está no anúncio com outro código vira aviso (o SAX não aceita o mesmo canal duas vezes no anúncio);
 *   - em massa: produtos e padronizados (o desktop só os produtos), com auditoria de cada registro alterado.
 */

const LISTAGEM_ML = { gold_special: 'CLASSICO', gold_pro: 'PREMIUM' };
const NOME_LISTAGEM = { CLASSICO: 'Clássico', PREMIUM: 'Premium', NENHUM: '' };
const TIPOS_EM_MASSA = ['produto', 'padronizado'];

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}, transaction = null) => db().query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db().query(sql, { replacements, transaction });

/** Código de canal de um item de salesChannels (a loja devolve números; o simulador antigo, objetos). */
function codigoCanal(item) {
    const v = item && typeof item === 'object' ? (item.id ?? item.salesChannelId ?? item.channelId) : item;
    const n = Number(v);
    return Number.isInteger(n) && n > 0 ? n : null;
}

/** O que a loja diz do SKU: { canais: [códigos], anunciosML: [{ id, listagem }] }. */
function daLoja(produto) {
    const p = produto && typeof produto === 'object' ? produto : {};
    const canais = [...new Set((Array.isArray(p.salesChannels) ? p.salesChannels : []).map(codigoCanal).filter(Boolean))];
    const anunciosML = (Array.isArray(p.mercadoLivreAds) ? p.mercadoLivreAds : [])
        .map((a) => ({ id: String((a && a.id) || '').trim(), listagem: LISTAGEM_ML[String((a && a.listingTypeId) || '').toLowerCase()] || 'PREMIUM' }))
        .filter((a) => a.id);
    return { canais, anunciosML };
}

/** Canal de venda ativo do SAX com o código da loja (e o tipo de listagem, no Mercado Livre); o de menor ID. */
function canalAtivo(cadastrados, codigo, listagem = null) {
    return cadastrados
        .filter((c) => c.codigo === codigo && c.ativo !== 'N' && (!listagem || c.tipo_listagem === listagem))
        .sort((a, b) => a.id - b.id)[0] || null;
}

/**
 * Junta os canais da loja aos do anúncio (puro). canaisAtuais: [{ id?, canal_id, tabela_preco_id, anuncio_ml }];
 * cadastrados: anuncios.canaisCadastrados(); tabela: tabela de preços dos canais incluídos; filtro: código de canal da
 * loja (0 = todos); ml: o tipo tem anúncio do Mercado Livre (a grade não tem).
 * Devolve { canais, incluidos: [texto], atualizados: [texto], avisos: [texto], alterado }.
 */
function mesclar({ canaisAtuais = [], loja, cadastrados, tabela = 0, filtro = 0, ml = true }) {
    const porId = new Map(cadastrados.map((c) => [c.id, c]));
    const canais = canaisAtuais.map((c) => ({ id: c.id || null, canal_id: Number(c.canal_id) || 0, tabela_preco_id: Number(c.tabela_preco_id) || 0, anuncio_ml: String(c.anuncio_ml || '').trim() }));
    const codigoDe = (c) => (porId.get(c.canal_id) || {}).codigo || null;
    const nome = (c) => (c && c.descricao) || `canal ${c && c.id}`;
    const incluidos = [];
    const atualizados = [];
    const avisos = [];
    for (const codigo of loja.canais) {
        if (codigo === CANAL_MERCADO_LIVRE) continue;
        if (filtro && filtro !== codigo) continue;
        if (canais.some((c) => codigoDe(c) === codigo)) continue;
        const cad = canalAtivo(cadastrados, codigo);
        if (!cad) { avisos.push(`O canal ${codigo} da MaestriaTech Marketplace não tem canal de venda ativo no MaestriaTech (Parâmetros > Integrações > MaestriaTech Marketplace > Canais de venda).`); continue; }
        canais.push({ id: null, canal_id: cad.id, tabela_preco_id: Number(tabela) || Number(cad.tabela_preco_id) || 0, anuncio_ml: '' });
        incluidos.push(nome(cad));
    }
    if (ml && (!filtro || filtro === CANAL_MERCADO_LIVRE)) {
        for (const ad of loja.anunciosML) {
            if (canais.some((c) => c.anuncio_ml.toLowerCase() === ad.id.toLowerCase())) continue;
            const livre = canais.find((c) => {
                const cad = porId.get(c.canal_id);
                return cad && cad.codigo === CANAL_MERCADO_LIVRE && !c.anuncio_ml && cad.tipo_listagem === ad.listagem;
            });
            const tipoNome = NOME_LISTAGEM[ad.listagem];
            if (livre) {
                livre.anuncio_ml = ad.id;
                atualizados.push(`${nome(porId.get(livre.canal_id))}: anúncio ${ad.id}`);
                continue;
            }
            const cad = canalAtivo(cadastrados, CANAL_MERCADO_LIVRE, ad.listagem);
            if (!cad) { avisos.push(`O anúncio ${ad.id} (${tipoNome}) do Mercado Livre não tem canal de venda ativo do Mercado Livre ${tipoNome} no MaestriaTech.`); continue; }
            const ja = canais.find((c) => c.canal_id === cad.id);
            if (ja) { avisos.push(`O anúncio ${ad.id} (${tipoNome}) do Mercado Livre não foi incluído: o canal ${nome(cad)} já está no anúncio com o código ${ja.anuncio_ml}.`); continue; }
            canais.push({ id: null, canal_id: cad.id, tabela_preco_id: Number(tabela) || Number(cad.tabela_preco_id) || 0, anuncio_ml: ad.id });
            incluidos.push(`${nome(cad)}: anúncio ${ad.id}`);
        }
    }
    return { canais, incluidos, atualizados, avisos, alterado: incluidos.length > 0 || atualizados.length > 0 };
}

/** Lê o SKU na loja; null quando a loja não o conhece (404). */
async function produtoDaLoja(cliente, sku) {
    try {
        return await cliente.chamar('GET', `products/${encodeURIComponent(sku)}`);
    } catch (erro) {
        if (erro && erro.status === 404) return null;
        throw erro;
    }
}

/** Anúncios com SKU da empresa (em massa): [{ tipo, anuncio_id, registro, sku }]. */
async function anunciosComSku(empresa, tipos = TIPOS_EM_MASSA, transaction = null) {
    const saida = [];
    for (const tipo of tipos) {
        const t = anuncios.TIPOS[tipo];
        const linhas = await consultar(`SELECT ID AS id, ${t.coluna} AS registro, TRIM(PLUG4MARKET_ID) AS sku FROM ${B('publico')}.${t.anuncio}
             WHERE EMPRESA_ID = :empresa AND TRIM(IFNULL(PLUG4MARKET_ID, '')) <> '' ORDER BY ${t.coluna}, ID`, { empresa: Number(empresa) }, transaction);
        for (const l of linhas) saida.push({ tipo, anuncio_id: Number(l.id), registro: Number(l.registro), sku: l.sku });
    }
    return saida;
}

/** Canais gravados de um anúncio. */
async function canaisDoAnuncio(tipo, anuncioId, transaction = null) {
    const t = anuncios.TIPOS[tipo];
    const linhas = await consultar(`SELECT ID AS id, CANAL_VENDA_ID AS canal_id, IFNULL(TABELA_PRECO_ID, 0) AS tabela_preco_id,
            ${t.ml ? "TRIM(IFNULL(PLUG4MARKET_ANNOUNCEMENT_ID, ''))" : "''"} AS anuncio_ml
          FROM ${B('publico')}.${t.canais} WHERE ANUNCIO_ID = :anuncioId ORDER BY ID`, { anuncioId }, transaction);
    return linhas.map((l) => ({ id: Number(l.id), canal_id: Number(l.canal_id), tabela_preco_id: Number(l.tabela_preco_id) || 0, anuncio_ml: l.anuncio_ml || '' }));
}

/** Grava o resultado de mesclar(): inclui os canais novos e o código do Mercado Livre dos preenchidos (só acrescenta). */
async function aplicar(tipo, anuncioId, antes, depois, transaction) {
    const t = anuncios.TIPOS[tipo];
    const P = B('publico');
    const anterior = new Map(antes.map((c) => [c.id, c]));
    for (const c of depois) {
        if (!c.id) {
            await executar(`INSERT INTO ${P}.${t.canais} (ANUNCIO_ID, CANAL_VENDA_ID, TABELA_PRECO_ID${t.ml ? ', PLUG4MARKET_ANNOUNCEMENT_ID' : ''})
                    VALUES (:anuncioId, :canal, :tabela${t.ml ? ', :ml' : ''})`, { anuncioId, canal: c.canal_id, tabela: c.tabela_preco_id || null, ml: c.anuncio_ml || null }, transaction);
        } else if (t.ml && (anterior.get(c.id) || {}).anuncio_ml !== c.anuncio_ml) {
            await executar(`UPDATE ${P}.${t.canais} SET PLUG4MARKET_ANNOUNCEMENT_ID = :ml WHERE ID = :id`, { ml: c.anuncio_ml || null, id: c.id }, transaction);
        }
    }
}

module.exports = { LISTAGEM_ML, TIPOS_EM_MASSA, codigoCanal, daLoja, canalAtivo, mesclar, produtoDaLoja, anunciosComSku, canaisDoAnuncio, aplicar };
