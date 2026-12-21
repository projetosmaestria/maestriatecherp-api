const { QueryTypes } = require('sequelize');

/*
 * Xkey Marketplace (Plug4Market), etapa 6b — catálogo enviado pela web (empresas com PROCESSADO_POR = 'WEB'), como o
 * desktop (uIntegracaoPlug4Market.pas):
 *
 *   PRODUTO / PADRONIZADO (integrarProduto / integrarPadronizado): para cada anúncio da empresa
 *     (produto|padronizado_plug4market_anuncio), POST /products (anúncio sem SKU: a web gera o SKU e grava no anúncio) ou
 *     PUT /products/{sku} com o cadastro completo:
 *       productId / productName  SKU e nome do anúncio; produto de grade: SKU da grade (anúncio da grade na empresa ou,
 *                                sem ele, a regra "SKU do produto" da integração) e nome de e-commerce da grade, com
 *                                flavor/color/size/voltage/gender pelos códigos da característica de grade na empresa
 *                                (item_caracte_grade_plug4market) e metafields Altura/Largura/Comprimento + Campo extra;
 *       name (descrição do cadastro), sku, categoryId (categoria principal do subgrupo ou, sem ela, do grupo),
 *       customCategory (categorias personalizadas do subgrupo/grupo na empresa: objeto com uma, lista com várias),
 *       active (Ativo no painel), brand, description (campo da integração: Informações HTML, Aplicação, Observação 1/2/3;
 *       vazio = descrição de e-commerce ou descrição), weight (peso × fator da integração), height/width/length
 *       (características de Altura/Largura/Comprimento da integração), warranty, ean (código de barras com 13 dígitos),
 *       stock + crossDockingDays (mesma regra do envio de estoque: estoque.js), origin (nacional/importado), ncm,
 *       salesChannels (canais do anúncio menos o Mercado Livre: id, price, sellerId, listingType, forSale) e price/
 *       salePrice/saleDateStart/saleDateEnd (só com "Integrar preço"; o padronizado manda sempre o valor total).
 *   ANUNCIO_PRODUTO / ANUNCIO_PADRONIZADO (integrarAnuncioProduto / integrarAnuncioPadronizado): só os canais do Mercado
 *     Livre (7) de cada anúncio com SKU. Sem o anúncio do Mercado Livre gravado no canal: POST /products/announcements
 *     { saleChannel: 7, announcements: [{ saleChannel, price, sku, productId, productName, description, sellerId,
 *     listingType }] } e o id devolvido em GET /products/{sku} (mercadoLivreAds, pelo tipo de listagem: CLASSICO =
 *     gold_special, PREMIUM = gold_pro) é gravado no canal; com ele: PUT /products/{sku}/announcements { productId,
 *     announcementId, saleChannel, price, productName, description, sellerId, listingType }. O padronizado vai como
 *     produto simples, com productId = SKU do anúncio (decisão de 19/12/2026).
 *   FOTO_PRODUTO / FOTO_PADRONIZADO (integrarFotoProduto / integrarFotoPadronizado): PUT /products/{sku} { productId (ou o
 *     SKU da grade, com sku), images } com as fotos marcadas para a Xkey Marketplace, na ordem do cadastro, pelo ENDEREÇO
 *     PÚBLICO da API (API_URL_PUBLICA + /cnpj/<cnpj> + /produto/foto/arquivo/<código> ou /padronizado_cadastro/foto/<código>)
 *     — a web não usa FTP (decisão de 28/11/2026): com "Fotos dos produtos" em FTP a pendência para com a explicação.
 *
 * Diferenças conscientes em relação ao desktop (decisões de 19/12/2026):
 *   - anúncio com "Ativo" desligado é pulado sem parar os demais (o desktop parava no primeiro);
 *   - SKU informado na web que ainda não existe na loja (PUT 404): o produto é criado com esse SKU (POST);
 *   - o SKU gerado não repete o de outro anúncio de produto ou padronizado da empresa (sufixo A, B, C...);
 *   - sem preço na tabela (com "Integrar preço"): erro para o usuário em vez de enviar 0;
 *   - canal sem tabela de preços usa a do anúncio (como o envio de preço da web).
 * O registro sem anúncio nenhum na empresa só é criado na loja quando tem a linha da empresa (o desktop criava o anúncio
 * com SKU gerado); sem ela, nada a enviar.
 */

const CANAL_MERCADO_LIVRE = 7;
const LISTAGENS_ML = { CLASSICO: 'gold_special', PREMIUM: 'gold_pro' };
const CAMPOS_GRADE = { SABOR: 'flavor', COR: 'color', TAMANHO: 'size', VOLTAGEM: 'voltage', GENERO: 'gender' };
const COLUNAS_DESCRICAO = { INFORMACAO_HTML: 'informacao_html', INFORMACAO: 'aplicacao', OBSERVACAO_1: 'obs1', OBSERVACAO_2: 'obs2', OBSERVACAO_3: 'obs3' };
const ORIGENS_NACIONAIS = ['0', '3', '4', '5', '8'];
const TIPOS = {
    produto: { nome: 'produto', artigo: 'o produto', fotoUrl: '/produto/foto/arquivo/' },
    padronizado: { nome: 'serviço padronizado', artigo: 'o serviço padronizado', fotoUrl: '/padronizado_cadastro/foto/' },
};

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const r5 = (v) => Math.round((Number(v) || 0) * 100000) / 100000;
const texto = (v) => String(v ?? '').trim();
const semSku = (v) => ['', '0'].includes(texto(v));
const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}) => db().query(sql, { type: QueryTypes.SELECT, replacements });
const executar = (sql, replacements = {}) => db().query(sql, { replacements });
const enc = (s) => encodeURIComponent(String(s));
const jaIntegrado = (erro) => /cadastrado na plataforma/i.test(String(erro && erro.message));

class ErroCatalogo extends Error {
    constructor(mensagem, { definitivo = false, aguardar = false } = {}) { super(mensagem); this.definitivo = definitivo; this.aguardar = aguardar; }
}

/** Número de uma característica ("10,5" → 10.5; vazio ou inválido → 0), como o StrToFloat2 do desktop. */
function numero(v) {
    const t = texto(v).replace(/\s/g, '');
    if (!t) return 0;
    const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
    return Number.isFinite(n) ? n : 0;
}

/** "0.00###" do desktop: duas casas no mínimo, até cinco. */
function medida(v) {
    const n = r5(v);
    let s = n.toFixed(5).replace(/0+$/, '');
    if (/\.\d$/.test(s)) s += '0';
    if (s.endsWith('.')) s += '00';
    return `${s} cm`;
}

/** Letra do sufixo do SKU (0 → A, 25 → Z, 26 → AA), como o numeroToLetra do desktop. */
function letra(n) {
    let s = '';
    let x = Number(n) + 1;
    while (x > 0) { const r = (x - 1) % 26; s = String.fromCharCode(65 + r) + s; x = Math.trunc((x - 1) / 26); }
    return s;
}

// ------------------------------------------------------------------------------------------------ leitura

/** Cadastro do produto ou padronizado (com marca, NCM, grupo e subgrupo), ou null. */
async function dadosDoItem(tipo, id) {
    const P = B('publico');
    const sql = tipo === 'padronizado'
        ? `SELECT p.CODIGO AS codigo, TRIM(p.DESCRICAO) AS descricao, TRIM(IFNULL(p.DESCRICAO_ECOMMERCE, '')) AS descricao_ecommerce,
                IFNULL(p.INFORMACAO_HTML, '') AS informacao_html, IFNULL(p.APLICACAO, '') AS aplicacao, IFNULL(p.OBSERVACOES1, '') AS obs1,
                IFNULL(p.OBSERVACOES2, '') AS obs2, IFNULL(p.OBSERVACOES3, '') AS obs3, IFNULL(p.PESO, 0) AS peso, IFNULL(p.GARANTIA, 0) AS garantia,
                TRIM(IFNULL(p.NUM_FABRICANTE, '')) AS ean, TRIM(IFNULL(p.ORIGEM, '0')) AS origem, TRIM(IFNULL(cf.NCM, '')) AS ncm,
                TRIM(IFNULL(m.DESCRICAO, '')) AS marca, IFNULL(p.GRUPO_ID, 0) AS grupo, TRIM(IFNULL(g.PLUG4MARKET_ID, '')) AS categoria_grupo,
                sg.ID AS subgrupo, TRIM(IFNULL(sg.PLUG4MARKET_ID, '')) AS categoria_subgrupo, 0 AS grade, IFNULL(p.VALOR_TOTAL, 0) AS valor_total,
                TRIM(IFNULL(p.NUM_ORIGINAL, '')) AS num_original, TRIM(IFNULL(p.OUTRO_COD, '')) AS outro_codigo
             FROM ${P}.cad_padr p
             LEFT JOIN ${P}.class_fiscal cf ON cf.CODIGO = p.CLASSIFICACAO_FISCAL_ID
             LEFT JOIN ${P}.cad_pmar m ON m.CODIGO = p.MARCA_ID AND p.MARCA_ID <> 0
             LEFT JOIN ${P}.cad_pgru g ON g.CODIGO = p.GRUPO_ID
             LEFT JOIN ${P}.subgrupos sg ON sg.COD_GRUPO = p.GRUPO_ID AND sg.CODIGO = p.SUBGRUPO_ID AND p.SUBGRUPO_ID > 0
            WHERE p.CODIGO = :id`
        : `SELECT p.CODIGO AS codigo, TRIM(p.DESCRICAO) AS descricao, TRIM(IFNULL(p.DESCRICAO_ECOMMERCE, '')) AS descricao_ecommerce,
                IFNULL(p.INFORMACAO_HTML, '') AS informacao_html, IFNULL(p.APLICACAO, '') AS aplicacao, IFNULL(p.OBSERVACOES1, '') AS obs1,
                IFNULL(p.OBSERVACOES2, '') AS obs2, IFNULL(p.OBSERVACOES3, '') AS obs3, IFNULL(p.peso, 0) AS peso, IFNULL(p.GARANTIA, 0) AS garantia,
                TRIM(IFNULL(p.NUM_FABRICANTE, '')) AS ean, TRIM(IFNULL(p.ORIGEM, '0')) AS origem, TRIM(IFNULL(cf.NCM, '')) AS ncm,
                TRIM(IFNULL(m.DESCRICAO, '')) AS marca, IFNULL(p.GRUPO, 0) AS grupo, TRIM(IFNULL(g.PLUG4MARKET_ID, '')) AS categoria_grupo,
                sg.ID AS subgrupo, TRIM(IFNULL(sg.PLUG4MARKET_ID, '')) AS categoria_subgrupo, IFNULL(p.GRADE, 0) AS grade, 0 AS valor_total,
                TRIM(IFNULL(p.NUM_ORIGINAL, '')) AS num_original, TRIM(IFNULL(p.OUTRO_COD, '')) AS outro_codigo,
                TRIM(IFNULL(gr.DESCRICAO, '')) AS grade_descricao, TRIM(IFNULL(gr.DESCRICAO_ECOMMERCE, '')) AS grade_descricao_ecommerce,
                TRIM(IFNULL(gr.NUM_ORIGINAL, '')) AS grade_num_original, TRIM(IFNULL(gr.OUTRO_COD, '')) AS grade_outro_codigo
             FROM ${P}.cad_prod p
             LEFT JOIN ${P}.class_fiscal cf ON cf.CODIGO = p.CLASS_FISCAL
             LEFT JOIN ${P}.cad_pmar m ON m.CODIGO = p.MARCA AND p.MARCA <> 0
             LEFT JOIN ${P}.cad_pgru g ON g.CODIGO = p.GRUPO
             LEFT JOIN ${P}.subgrupos sg ON sg.COD_GRUPO = p.GRUPO AND sg.CODIGO = p.SUBGRUPO AND p.SUBGRUPO > 0
             LEFT JOIN ${P}.grades gr ON gr.CODIGO = p.GRADE AND p.GRADE > 0
            WHERE p.CODIGO = :id`;
    const [l] = await consultar(sql, { id: Number(id) });
    return l || null;
}

/** Categorias: { principal, personalizadas: [alternative ids] } — o subgrupo com categoria vence o grupo. */
async function categoriasDoItem(item, empresa) {
    const P = B('publico');
    const doSubgrupo = !!(item.subgrupo && texto(item.categoria_subgrupo));
    const linhas = doSubgrupo
        ? await consultar(`SELECT TRIM(PLUG4MARKET_ALTERNATIVE_ID) AS alt FROM ${P}.categoria_subgrupo_p4m_ids WHERE SUBGRUPO_ID = :id AND EMPRESA_ID = :empresa ORDER BY ID`, { id: Number(item.subgrupo), empresa })
        : await consultar(`SELECT TRIM(PLUG4MARKET_ALTERNATIVE_ID) AS alt FROM ${P}.categoria_grupo_p4m_ids WHERE GRUPO_ID = :id AND EMPRESA_ID = :empresa ORDER BY ID`, { id: Number(item.grupo), empresa });
    const personalizadas = [...new Set(linhas.map((l) => texto(l.alt)).filter(Boolean))];
    return { principal: doSubgrupo ? texto(item.categoria_subgrupo) : texto(item.categoria_grupo), personalizadas };
}

/** Altura, largura e comprimento pelas características escolhidas na integração. */
async function dimensoes(conf, tipo, id) {
    const c = conf.codigos || {};
    const ids = { altura: c.caracteristica_altura_id, largura: c.caracteristica_largura_id, comprimento: c.caracteristica_comprimento_id };
    const usados = Object.values(ids).map(Number).filter((n) => n > 0);
    const valores = new Map();
    if (usados.length) {
        const linhas = tipo === 'padronizado'
            ? await consultar(`SELECT CARACTERISTICA_ID AS carac, VALOR AS valor FROM ${B('publico')}.caracteristica_padronizado WHERE PADRONIZADO_ID = :id AND CARACTERISTICA_ID IN (:usados)`, { id: Number(id), usados })
            : await consultar(`SELECT CARAC AS carac, VALOR AS valor FROM ${B('publico')}.carac_prod WHERE PRODUTO = :id AND CARAC IN (:usados)`, { id: Number(id), usados });
        for (const l of linhas) if (!valores.has(Number(l.carac))) valores.set(Number(l.carac), numero(l.valor));
    }
    const de = (k) => valores.get(Number(ids[k])) || 0;
    return { altura: de('altura'), largura: de('largura'), comprimento: de('comprimento') };
}

/** Variação do produto de grade: { campos: { color, size... }, extras: [{ key, value }] } pelos códigos da empresa. */
async function variacao(produto, grade, empresa) {
    const linhas = await consultar(`SELECT cg.CARACTERISTICA_PLUG4MARKET AS campo, TRIM(cg.DESCRICAO) AS descricao, TRIM(icg.PLUG4MARKET_ID) AS codigo
          FROM ${B('publico')}.itens_grade ig
          JOIN ${B('publico')}.carac_grade cg ON cg.CODIGO = ig.CARAC
          JOIN ${B('publico')}.itens_carac ic ON ic.CARAC = ig.CARAC AND ic.VALOR = ig.VALOR
          JOIN ${B('publico')}.item_caracte_grade_plug4market icg ON icg.CARACTERISTICA_ID = ic.CARAC AND icg.ITEM = ic.ITEM AND icg.EMPRESA_ID = :empresa
         WHERE ig.GRADE = :grade AND ig.PRODUTO = :produto AND cg.CARACTERISTICA_PLUG4MARKET IS NOT NULL ORDER BY ig.CARAC`,
    { grade: Number(grade), produto: Number(produto), empresa: Number(empresa) });
    const campos = {};
    const extras = [];
    for (const l of linhas) {
        const campo = texto(l.campo).toUpperCase();
        if (!texto(l.codigo)) continue;
        if (CAMPOS_GRADE[campo] && !campos[CAMPOS_GRADE[campo]]) campos[CAMPOS_GRADE[campo]] = texto(l.codigo);
        else if (campo === 'CAMPO_EXTRA' && !extras.length) extras.push({ key: texto(l.descricao), value: texto(l.codigo) }); // o desktop lê um só (limit 1)
    }
    return { campos, extras };
}

/** SKU da grade do produto (productId): o do anúncio ativo da grade na empresa ou a regra "SKU do produto". */
async function skusDaGrade(conf, item) {
    if (!(Number(item.grade) > 0)) return [];
    const linhas = await consultar(`SELECT TRIM(IFNULL(PLUG4MARKET_ID, '')) AS sku FROM ${B('publico')}.grade_plug4market_anuncio
        WHERE GRADE_ID = :grade AND EMPRESA_ID = :empresa AND IFNULL(INTEGRAR_PLUG4MARKET, 'S') = 'S' ORDER BY ID`, { grade: Number(item.grade), empresa: Number(conf.empresaId) });
    const skus = [...new Set(linhas.map((l) => l.sku).filter((s) => !semSku(s)))];
    if (skus.length) return skus;
    const regra = conf.skuProduto === 'IDENTIFICACAO_1' ? item.grade_num_original : (conf.skuProduto === 'IDENTIFICACAO_2' ? item.grade_outro_codigo : String(Number(item.grade)));
    if (!texto(regra)) throw new ErroCatalogo(`a grade ${item.grade} não tem o código usado como SKU (${conf.skuProduto === 'IDENTIFICACAO_1' ? 'número original' : 'outro código'}): preencha na grade ou informe o SKU no anúncio da grade`, { definitivo: true });
    return [texto(regra)];
}

/** Anúncios do registro na empresa (com os canais), como a tela da etapa 6a. { configurado, anuncios }. */
async function anunciosDoItem(tipo, id, empresa) {
    const mapa = await require('./anuncios').anuncios(tipo, id, [Number(empresa)]);
    return mapa.get(Number(empresa)) || { configurado: false, anuncios: [] };
}

/** SKU novo: a regra "SKU do produto" (padronizado com "p" na frente) + sufixo se já houver outro anúncio da empresa com ele. */
async function gerarSku(conf, tipo, item) {
    const base = texto(conf.skuProduto === 'IDENTIFICACAO_1' ? item.num_original : (conf.skuProduto === 'IDENTIFICACAO_2' ? item.outro_codigo : String(Number(item.codigo))));
    if (!base) {
        throw new ErroCatalogo(`${TIPOS[tipo].artigo} não tem o código usado como SKU (${conf.skuProduto === 'IDENTIFICACAO_1' ? 'número original' : 'outro código'}): preencha no cadastro, informe o SKU no anúncio ou mude o "SKU do produto" da integração`, { definitivo: true });
    }
    const prefixo = `${tipo === 'padronizado' ? 'p' : ''}${base}`;
    const usados = new Set((await consultar(`SELECT TRIM(PLUG4MARKET_ID) AS sku FROM ${B('publico')}.produto_plug4market_anuncio WHERE EMPRESA_ID = :empresa AND PLUG4MARKET_ID LIKE :pre
        UNION SELECT TRIM(PLUG4MARKET_ID) FROM ${B('publico')}.padronizado_plug4market_anuncio WHERE EMPRESA_ID = :empresa AND PLUG4MARKET_ID LIKE :pre`,
    { empresa: Number(conf.empresaId), pre: `${prefixo.replace(/[\\%_]/g, '\\$&')}%` })).map((l) => texto(l.sku).toUpperCase()));
    if (!usados.has(prefixo.toUpperCase())) return prefixo;
    for (let n = 0; n < 702; n += 1) { const s = `${prefixo}${letra(n)}`; if (!usados.has(s.toUpperCase())) return s; }
    throw new ErroCatalogo(`não foi possível gerar um SKU livre a partir de ${prefixo}`, { definitivo: true });
}

/** Grava o SKU gerado no anúncio (ou cria o anúncio, como o desktop, quando o registro não tinha nenhum). */
async function gravarSku(conf, tipo, item, anuncio, sku) {
    const T = require('./anuncios').TIPOS[tipo];
    if (anuncio.id) {
        await executar(`UPDATE ${B('publico')}.${T.anuncio} SET PLUG4MARKET_ID = :sku WHERE ID = :id AND (PLUG4MARKET_ID IS NULL OR TRIM(PLUG4MARKET_ID) IN ('', '0'))`, { sku, id: anuncio.id });
        return;
    }
    await executar(`INSERT INTO ${B('publico')}.${T.anuncio} (${T.coluna}, EMPRESA_ID, PLUG4MARKET_ID, DESCRICAO, TABELA_PRECO_ID, PRAZO_ADICIONAL, SALDO_FIXO, TIPO_SALDO,
            INTEGRAR_PLUG4MARKET, ATIVO_PAINEL) VALUES (:id, :empresa, :sku, :descricao, :tabela, 0, 0, 'SALDO_REAL', 'S', 'S')`,
    { id: Number(item.codigo), empresa: Number(conf.empresaId), sku, descricao: item.descricao_ecommerce || null, tabela: Number(conf.codigos && conf.codigos.tabela_preco_produto_id) || null });
}

// ------------------------------------------------------------------------------------------------ montagem (pura)

/** Nome do anúncio: descrição do anúncio, senão a de e-commerce, senão a do cadastro. */
const nomeDo = (anuncio, item) => texto(anuncio.descricao) || texto(item.descricao_ecommerce) || texto(item.descricao);

/** Descrição longa pelo campo da integração; vazia = descrição de e-commerce ou do cadastro. */
function descricaoDo(conf, tipo, item, { anuncio = false } = {}) {
    const campo = conf.campoDescricaoProduto || 'INFORMACAO_HTML';
    let d = String(item[COLUNAS_DESCRICAO[campo] || 'obs3'] ?? '');
    if (campo === 'INFORMACAO_HTML' && (anuncio || tipo === 'padronizado')) d = d.replace(/<\/?div>/gi, '');
    d = d.trim();
    if (tipo === 'padronizado') d = d.replace(/\r\n|\r|\n/g, ' ');
    return d || texto(item.descricao_ecommerce) || texto(item.descricao);
}

/** customCategory: objeto com uma categoria, lista com várias (como o desktop). */
function categoriaPersonalizada(lista) {
    if (!lista.length) return undefined;
    const itens = lista.map((alternativeId) => ({ alternativeId }));
    return itens.length === 1 ? itens[0] : itens;
}

/**
 * Corpo do POST/PUT /products (puro). dados: { conf, tipo, item, anuncio (com canais), sku, grade (SKU da grade ou ''),
 * nomeGrade, variacao, categorias, dimensoes, estoque: { stock, crossDockingDays }, precos: { preco, promocao } (null =
 * não enviar preço), precoCanal(canal) → { preco, promocao } }. Devolve { corpo } ou { problema }.
 */
function montarProduto({ conf, tipo, item, anuncio, sku, grade = '', nomeGrade = '', variacao: v = null, categorias, dimensoes: dim, estoque, precos = null, precoCanal = null }) {
    const corpo = {};
    if (grade) {
        corpo.productId = grade;
        corpo.productName = nomeGrade;
        if (v) Object.assign(corpo, v.campos);
        corpo.metafields = [
            { key: 'Altura', value: medida(dim.altura) }, { key: 'Largura', value: medida(dim.largura) }, { key: 'Comprimento', value: medida(dim.comprimento) },
            ...((v && v.extras) || []),
        ];
    } else {
        corpo.productId = sku;
        corpo.productName = nomeDo(anuncio, item);
    }
    const canais = [];
    for (const c of anuncio.canais || []) {
        if (Number(c.canal_codigo) === CANAL_MERCADO_LIVRE || !(Number(c.canal_codigo) > 0)) continue;
        const item_ = { id: Number(c.canal_codigo) };
        if (precos) {
            const pc = precoCanal ? precoCanal(c) : precos;
            if (!pc || !(pc.preco > 0)) return { problema: tipo === 'padronizado' ? 'o valor total do serviço padronizado está zerado' : `sem preço para o canal ${c.canal_nome || c.canal_codigo} (tabela ${c.tabela_preco_id || anuncio.tabela_preco_id || 'padrão'})` };
            item_.price = pc.preco;
        }
        if (texto(conf.sellerIdMercadoLivre)) item_.sellerId = texto(conf.sellerIdMercadoLivre);
        if (texto(c.tipo_listagem) && texto(c.tipo_listagem).toUpperCase() !== 'NENHUM') item_.listingType = texto(c.tipo_listagem).toUpperCase();
        if (precos) {
            const pc = precoCanal ? precoCanal(c) : precos;
            if (pc && pc.promocao) item_.forSale = pc.promocao;
        }
        canais.push(item_);
    }
    if (canais.length) corpo.salesChannels = canais;
    Object.assign(corpo, {
        name: texto(item.descricao), sku, categoryId: categorias.principal, active: anuncio.ativo_painel !== 'N', brand: texto(item.marca),
        description: descricaoDo(conf, tipo, item), weight: r5((Number(item.peso) || 0) * (Number(conf.fatorPeso) > 0 ? Number(conf.fatorPeso) : 1)),
        height: dim.altura, width: dim.largura, length: dim.comprimento, warranty: Number(item.garantia) || 0,
        ean: texto(item.ean).length === 13 ? texto(item.ean) : '', stock: estoque.stock, crossDockingDays: estoque.crossDockingDays,
        origin: ORIGENS_NACIONAIS.includes(texto(item.origem)) ? 'nacional' : 'importado', ncm: texto(item.ncm),
    });
    const cc = categoriaPersonalizada(categorias.personalizadas || []);
    if (cc) corpo.customCategory = cc;
    if (precos) {
        if (!(precos.preco > 0)) {
            return { problema: tipo === 'padronizado' ? 'o valor total do serviço padronizado está zerado'
                : `sem preço na tabela ${anuncio.tabela_preco_id || (conf.codigos && conf.codigos.tabela_preco_produto_id) || '(nenhuma escolhida)'}` };
        }
        corpo.price = precos.preco;
        if (precos.promocao) Object.assign(corpo, precos.promocao);
    }
    return { corpo };
}

/** Corpo do anúncio do Mercado Livre (puro). Novo: { saleChannel: 7, announcements: [...] }; existente: o objeto do PUT. */
function montarAnuncioML({ conf, tipo, item, anuncio, canal, preco }) {
    const comum = { productName: nomeDo(anuncio, item), description: descricaoDo(conf, tipo, item, { anuncio: true }) };
    const extras = {};
    if (texto(conf.sellerIdMercadoLivre)) extras.sellerId = texto(conf.sellerIdMercadoLivre);
    if (texto(canal.tipo_listagem) && texto(canal.tipo_listagem).toUpperCase() !== 'NENHUM') extras.listingType = texto(canal.tipo_listagem).toUpperCase();
    if (!texto(canal.anuncio_ml)) {
        return { novo: true, corpo: { saleChannel: CANAL_MERCADO_LIVRE, announcements: [{ saleChannel: CANAL_MERCADO_LIVRE, price: preco, sku: anuncio.sku, productId: anuncio.sku, ...comum, ...extras }] } };
    }
    return { novo: false, corpo: { productId: anuncio.sku, announcementId: texto(canal.anuncio_ml), saleChannel: CANAL_MERCADO_LIVRE, price: preco, ...comum, ...extras } };
}

/** Id do anúncio do Mercado Livre devolvido pela loja para o tipo de listagem do canal (ou ''). */
function anuncioMLDevolvido(produtoLoja, canal, usados = []) {
    const esperado = LISTAGENS_ML[texto(canal.tipo_listagem).toUpperCase()];
    if (!esperado) return '';
    const lista = Array.isArray(produtoLoja && produtoLoja.mercadoLivreAds) ? produtoLoja.mercadoLivreAds : [];
    const achado = lista.find((m) => texto(m.listingTypeId) === esperado && texto(m.id) && !usados.includes(texto(m.id)));
    return achado ? texto(achado.id) : '';
}

/** Endereço público de uma foto (servido pela API, sem login). */
function urlFoto(tipo, codigo, { base = null, cnpj = undefined } = {}) {
    const bancoEmpresa = require('../../../utils/banco_empresa');
    const raiz = texto(base !== null ? base : bancoEmpresa.config('API_URL_PUBLICA')).replace(/\/+$/, '');
    if (!raiz) return '';
    let doc = cnpj;
    if (doc === undefined) { try { doc = bancoEmpresa.atual().cnpj; } catch (e) { doc = null; } }
    const digitos = String(doc || '').replace(/\D/g, '');
    return `${raiz}${digitos ? `/cnpj/${digitos}` : ''}${TIPOS[tipo].fotoUrl}${Number(codigo)}`;
}

// ------------------------------------------------------------------------------------------------ envio

/** Preços do produto para o anúncio (null quando "Integrar preço" está desligado). */
function precosDoProduto(conf, ctx, tabela) {
    const precos = require('./precos');
    const p = precos.precoDaTabela(ctx, tabela);
    if (!p) return { preco: 0, promocao: null };
    return { preco: p.preco, promocao: precos.promocaoDe(p) };
}

/** Prepara o que é comum aos anúncios de um registro. */
async function contexto(conf, tipo, id, opcoes = {}) {
    const item = opcoes.item !== undefined ? opcoes.item : await dadosDoItem(tipo, id);
    if (!item) return null;
    const lista = opcoes.anuncios || await anunciosDoItem(tipo, id, conf.empresaId);
    return { item, lista };
}

/** Anúncios que valem: os com "Ativo" ligado (o inativo é pulado sem parar os demais). */
const anunciosAtivos = (lista) => (lista.anuncios || []).filter((a) => a.ativo !== 'N');

/** PRODUTO / PADRONIZADO. Devolve { ok, nada?, mensagem }. opcoes (testes): item, anuncios, ctxPreco, saldo, grades, variacao, categorias, dimensoes. */
async function enviarCadastro(conf, http, tipo, id, opcoes = {}) {
    const nome = `${TIPOS[tipo].nome} ${id}`;
    const c = await contexto(conf, tipo, id, opcoes);
    if (!c) return { ok: true, nada: true, mensagem: `${nome} não existe mais: nada a enviar` };
    const { item } = c;
    let lista = anunciosAtivos(c.lista);
    if (!(c.lista.anuncios || []).length) {
        if (!c.lista.configurado) return { ok: true, nada: true, mensagem: `${nome} sem anúncio da MaestriaTech Marketplace nesta empresa: nada a enviar` };
        // como o desktop: registro ligado à empresa sem anúncio cria um com o SKU gerado
        lista = [{ id: null, sku: '', descricao: '', tabela_preco_id: 0, prazo_adicional: 0, saldo_fixo: 0, tipo_saldo: 'SALDO_REAL', ativo: 'S', ativo_painel: 'S', canais: [] }];
    }
    if (!lista.length) return { ok: true, nada: true, mensagem: `${nome}: todos os anúncios desta empresa estão inativos — nada a enviar` };

    const estoque = require('./estoque');
    let saldo = opcoes.saldo;
    const saldoDe = async () => {
        if (saldo === undefined) saldo = tipo === 'padronizado' ? await estoque.saldoDoPadronizado(conf, id, opcoes) : await estoque.saldoDoProduto(conf, id, opcoes);
        return saldo;
    };
    const categorias = opcoes.categorias || await categoriasDoItem(item, conf.empresaId);
    const dim = opcoes.dimensoes || await dimensoes(conf, tipo, id);
    const grades = tipo === 'produto' ? (opcoes.grades || await skusDaGrade(conf, item)) : [];
    const v = grades.length ? (opcoes.variacao || await variacao(id, item.grade, conf.empresaId)) : null;
    const nomeGrade = grades.length ? (texto(item.grade_descricao_ecommerce) || texto(item.grade_descricao)) : '';
    const integrarPreco = !!(conf.flags && conf.flags.integrar_preco);
    let ctxPreco = opcoes.ctxPreco;
    if (tipo === 'produto' && integrarPreco && ctxPreco === undefined) ctxPreco = await require('../../precos').tabelas.contexto(Number(id));
    const tabelaPadrao = Number(conf.codigos && conf.codigos.tabela_preco_produto_id) || 0;

    const feitos = [];
    for (const a of lista) {
        const novo = semSku(a.sku);
        const sku = novo ? await gerarSku(conf, tipo, item) : texto(a.sku);
        const estoqueAnuncio = estoque.saldoDoAnuncio(a, texto(a.tipo_saldo).toUpperCase() === 'DISPONIVEL' ? 0 : await saldoDe());
        let precos = null;
        let precoCanal = null;
        if (tipo === 'padronizado') {
            const valor = { preco: r2(item.valor_total), promocao: null };
            precos = valor;
            precoCanal = () => valor;
        } else if (integrarPreco) {
            const tabela = Number(a.tabela_preco_id) || tabelaPadrao;
            precos = precosDoProduto(conf, ctxPreco, tabela);
            precoCanal = (canal) => precosDoProduto(conf, ctxPreco, Number(canal.tabela_preco_id) || tabela);
        }
        for (const grade of grades.length ? grades : ['']) {
            const m = montarProduto({ conf, tipo, item, anuncio: a, sku, grade, nomeGrade, variacao: v, categorias, dimensoes: dim, estoque: estoqueAnuncio, precos, precoCanal });
            if (m.problema) return { ok: false, mensagem: `Não foi possível enviar ${TIPOS[tipo].artigo} ${id} (SKU ${sku}): ${m.problema}` };
            try {
                if (novo) await http.chamar('POST', 'products', { corpo: m.corpo });
                else {
                    try { await http.chamar('PUT', `products/${enc(sku)}`, { corpo: m.corpo }); } catch (erro) {
                        if (Number(erro.status) !== 404) throw erro;
                        await http.chamar('POST', 'products', { corpo: m.corpo }); // SKU informado na web que ainda não existe na loja
                    }
                }
            } catch (erro) {
                if (jaIntegrado(erro)) { feitos.push(`${sku}: já cadastrado na loja`); continue; }
                return { ok: false, mensagem: `Não foi possível enviar ${TIPOS[tipo].artigo} ${id} (SKU ${sku}): ${erro.message}` };
            }
        }
        if (novo) await gravarSku(conf, tipo, item, a, sku);
        feitos.push(`${sku}${novo ? ' (criado)' : ''}`);
    }
    return { ok: true, mensagem: `cadastro enviado (${feitos.join('; ')})` };
}

/** ANUNCIO_PRODUTO / ANUNCIO_PADRONIZADO: canais do Mercado Livre. opcoes (testes): item, anuncios, ctxPreco. */
async function enviarAnuncios(conf, http, tipo, id, opcoes = {}) {
    const nome = `${TIPOS[tipo].nome} ${id}`;
    const c = await contexto(conf, tipo, id, opcoes);
    if (!c) return { ok: true, nada: true, mensagem: `${nome} não existe mais: nada a enviar` };
    const { item } = c;
    const lista = anunciosAtivos(c.lista).filter((a) => (a.canais || []).some((x) => Number(x.canal_codigo) === CANAL_MERCADO_LIVRE));
    if (!lista.length) return { ok: true, nada: true, mensagem: `${nome} sem anúncio ativo no Mercado Livre nesta empresa: nada a enviar` };
    const pendentes = lista.filter((a) => semSku(a.sku));
    if (pendentes.length) return { ok: false, aguardar: true, mensagem: `${nome}: o cadastro ainda não foi enviado à MaestriaTech Marketplace (anúncio sem SKU); o anúncio do Mercado Livre vai depois dele` };
    let ctxPreco = opcoes.ctxPreco;
    if (tipo === 'produto' && ctxPreco === undefined) ctxPreco = await require('../../precos').tabelas.contexto(Number(id));
    const tabelaPadrao = Number(conf.codigos && conf.codigos.tabela_preco_produto_id) || 0;
    const T = require('./anuncios').TIPOS[tipo];
    const feitos = [];
    for (const a of lista) {
        const usados = (a.canais || []).map((x) => texto(x.anuncio_ml)).filter(Boolean);
        for (const canal of a.canais.filter((x) => Number(x.canal_codigo) === CANAL_MERCADO_LIVRE)) {
            let preco;
            if (tipo === 'padronizado') preco = r2(item.valor_total);
            else {
                const tabela = Number(canal.tabela_preco_id) || Number(a.tabela_preco_id) || tabelaPadrao;
                preco = precosDoProduto(conf, ctxPreco, tabela).preco;
                if (!(preco > 0)) return { ok: false, mensagem: `Não foi possível enviar o anúncio do Mercado Livre ${TIPOS[tipo].artigo === 'o produto' ? 'do produto' : 'do serviço padronizado'} ${id} (SKU ${a.sku}): sem preço na tabela ${tabela || '(nenhuma escolhida)'}` };
            }
            const m = montarAnuncioML({ conf, tipo, item, anuncio: a, canal, preco });
            try {
                if (m.novo) {
                    await http.chamar('POST', 'products/announcements', { corpo: m.corpo });
                    let idML = '';
                    try { idML = anuncioMLDevolvido(await http.chamar('GET', `products/${enc(a.sku)}`), canal, usados); } catch (e) { idML = ''; }
                    if (idML) {
                        await executar(`UPDATE ${B('publico')}.${T.canais} SET PLUG4MARKET_ANNOUNCEMENT_ID = :ml WHERE ID = :id`, { ml: idML, id: canal.id });
                        usados.push(idML);
                    }
                    feitos.push(`${a.sku}: anúncio ${idML || 'criado (o id ainda não voltou da loja)'}`);
                } else {
                    await http.chamar('PUT', `products/${enc(a.sku)}/announcements`, { corpo: m.corpo });
                    feitos.push(`${a.sku}: anúncio ${texto(canal.anuncio_ml)} atualizado`);
                }
            } catch (erro) {
                return { ok: false, mensagem: `Não foi possível enviar o anúncio do Mercado Livre (SKU ${a.sku}): ${erro.message}` };
            }
        }
    }
    return { ok: true, mensagem: `Mercado Livre: ${feitos.join('; ')}` };
}

/** FOTO_PRODUTO / FOTO_PADRONIZADO. opcoes (testes): item, anuncios, fotos, grades, base, cnpj. */
async function enviarFotos(conf, http, tipo, id, opcoes = {}) {
    const nome = `${TIPOS[tipo].nome} ${id}`;
    if (conf.fotosOrigem !== 'URL') {
        throw new ErroCatalogo('o MaestriaTech envia as fotos pelo endereço da API, não por FTP: em Parâmetros > Integrações > MaestriaTech Marketplace, escolha "URL" em Fotos dos produtos', { definitivo: true });
    }
    const c = await contexto(conf, tipo, id, opcoes);
    if (!c) return { ok: true, nada: true, mensagem: `${nome} não existe mais: nada a enviar` };
    const lista = anunciosAtivos(c.lista);
    if (!lista.length) return { ok: true, nada: true, mensagem: `${nome} sem anúncio ativo nesta empresa: nada a enviar` };
    if (lista.some((a) => semSku(a.sku))) return { ok: false, aguardar: true, mensagem: `${nome}: o cadastro ainda não foi enviado à MaestriaTech Marketplace (anúncio sem SKU); as fotos vão depois dele` };
    const fotos = (opcoes.fotos || await require('./anuncios').fotos(tipo, id) || []).filter((f) => f.enviar === 'S');
    const urls = fotos.map((f) => urlFoto(tipo, f.codigo, { base: opcoes.base !== undefined ? opcoes.base : null, cnpj: opcoes.cnpj }));
    if (urls.some((u) => !u)) throw new ErroCatalogo('o endereço público da API não está configurado (API_URL_PUBLICA): fale com o suporte da MaestriaTech', { definitivo: true });
    const grades = tipo === 'produto' ? (opcoes.grades || await skusDaGrade(conf, c.item)) : [];
    const feitos = [];
    for (const a of lista) {
        for (const grade of grades.length ? grades : ['']) {
            const corpo = grade ? { productId: grade, sku: a.sku, images: urls } : { productId: a.sku, images: urls };
            try { await http.chamar('PUT', `products/${enc(a.sku)}`, { corpo }); } catch (erro) {
                const motivo = Number(erro.status) === 404 ? `o SKU ${a.sku} não existe no MaestriaTech Marketplace` : erro.message;
                return { ok: false, mensagem: `Não foi possível enviar as fotos ${tipo === 'produto' ? 'do produto' : 'do serviço padronizado'} ${id}: ${motivo}` };
            }
        }
        feitos.push(a.sku);
    }
    return { ok: true, mensagem: `${urls.length} foto(s) enviada(s) (${feitos.join('; ')})` };
}

module.exports = {
    CANAL_MERCADO_LIVRE, ErroCatalogo, numero, medida, letra, nomeDo, descricaoDo, categoriaPersonalizada, montarProduto, montarAnuncioML,
    anuncioMLDevolvido, urlFoto, dadosDoItem, categoriasDoItem, dimensoes, variacao, skusDaGrade, gerarSku, gravarSku,
    enviarCadastro, enviarAnuncios, enviarFotos,
};
