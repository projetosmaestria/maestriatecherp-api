/*
 * Xkey Marketplace, etapa 6b — catálogo enviado pela web (services/integracao/plug4market/catalogo_envio.js), sem banco; o
 * marketplace é o simulador demo/plug4market_simulado.js em porta aleatória:
 *   montagem (pura): medidas "0.00### cm", sufixo do SKU, descrição pelo campo da integração, categorias personalizadas,
 *   corpo do produto (grade com variação e metafields, canais sem o Mercado Livre, preço e promoção, padronizado pelo valor
 *   total), anúncio do Mercado Livre (novo e existente) e o endereço público das fotos;
 *   envio: SKU gerado (com sufixo) e gravado no anúncio, anúncio inativo pulado sem parar os demais, SKU informado que não
 *   existe na loja é criado, anúncio do Mercado Livre com o id gravado no canal, fotos só por URL (FTP para com aviso) e a
 *   fila tratando o erro definitivo.
 * Rodar: npx jest test/geral/plug4market_catalogo_envio.test.js
 */
const regras = [];
const executadas = [];
const responder = (sql, o = {}) => {
    executadas.push({ sql, repl: o.replacements || {} });
    const r = regras.find(([p]) => p.test(sql));
    if (!r) return [];
    return typeof r[1] === 'function' ? r[1](o.replacements || {}, sql) : r[1];
};
jest.mock('../../databases/sq_principal', () => ({
    transaction: jest.fn(async (fn) => (typeof fn === 'function' ? fn('TX') : { commit: async () => {} })),
    query: jest.fn(async (sql, o = {}) => responder(sql, o)),
}));
jest.mock('../../utils/banco_empresa', () => ({
    ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste',
    config: (n) => (n === 'API_URL_PUBLICA' ? 'https://api.ficticia.test/' : undefined), atual: () => ({ cnpj: '11.222.333/0001-81', prefixo: 'teste' }),
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../services/integracao/plug4market/log', () => ({ registrar: jest.fn() }));

const http = require('../../services/integracao/plug4market/cliente_http');
const cat = require('../../services/integracao/plug4market/catalogo_envio');
const fila = require('../../services/integracao/plug4market/fila');
const simulador = require('../../demo/plug4market_simulado');

let sim;
let porta;
beforeAll(async () => { sim = simulador.criar(); porta = await sim.ouvir(0); });
afterAll(async () => { await sim.fechar(); });
beforeEach(() => { regras.length = 0; executadas.length = 0; });

const conf = (extra = {}) => ({
    id: 10, empresaId: 1, ativo: true, processadoPor: 'WEB', urlBase: `http://127.0.0.1:${porta}`, usuario: simulador.USUARIO, senha: simulador.SENHA,
    cnpjEmpresa: simulador.LOJAS[0], tokenWeb: null, validadeTokenWeb: null, tokenDesktop: {}, skuProduto: 'CODIGO', sincronizarEstoque: 'ESTOQUE_ATUAL', formulaEstoque: '',
    campoDescricaoProduto: 'INFORMACAO_HTML', fotosOrigem: 'URL', fatorPeso: null, sellerIdMercadoLivre: '',
    flags: { integrar_estoque: true, integrar_preco: true, ...(extra.flags || {}) }, codigos: { tabela_preco_produto_id: 1, ...(extra.codigos || {}) }, ...extra,
});
const cliente = (c) => http.criarCliente(c, { esperar: jest.fn(), persistir: false, cache: new Map(), janelas: new Map() });
const produtoLoja = (sku) => sim.estado().dados.produtos.find((p) => p.sku === sku);
const chamadas = () => sim.estado().chamadas;

const ITEM = {
    codigo: 900, descricao: 'Luminária de mesa articulada', descricao_ecommerce: 'Luminária articulada LED', informacao_html: '<div>Luminária com braço</div>',
    aplicacao: 'Escritório', obs1: '', obs2: '', obs3: '', peso: 1.25, garantia: 3, ean: '7891234567895', origem: '0', ncm: '94052000', marca: 'Marca Fictícia',
    grupo: 4, categoria_grupo: 'CASA', subgrupo: null, categoria_subgrupo: '', grade: 0, valor_total: 0, num_original: 'LUM-01', outro_codigo: '',
};
const anuncio = (extra = {}) => ({
    id: 31, sku: '', descricao: '', tabela_preco_id: 0, prazo_adicional: 0, saldo_fixo: 0, tipo_saldo: 'SALDO_REAL', ativo: 'S', ativo_painel: 'S', canais: [], ...extra,
});
const CTX = { produto: { indexado: false }, indice: 1, linhas: [{ TABELA: 1, PRECO: 149.9, PROMOCAO: 0 }, { TABELA: 2, PRECO: 159.9, PROMOCAO: 139.9, PROMOCIONAL_MARCADO: 'S', VALID_PROM: '2099-12-31' }] };
const BASE = { item: ITEM, ctxPreco: CTX, saldo: 12, categorias: { principal: 'CASA', personalizadas: ['CASA-COZINHA'] }, dimensoes: { altura: 40, largura: 15.5, comprimento: 20 } };

describe('Montagem', () => {
    test('medida "0.00### cm", sufixo A..Z, AA e número da característica', () => {
        expect(cat.medida(40)).toBe('40.00 cm');
        expect(cat.medida(15.5)).toBe('15.50 cm');
        expect(cat.medida(1.23456)).toBe('1.23456 cm');
        expect([cat.letra(0), cat.letra(25), cat.letra(26)]).toEqual(['A', 'Z', 'AA']);
        expect([cat.numero('10,5'), cat.numero('1.234,5'), cat.numero('2.5'), cat.numero('x')]).toEqual([10.5, 1234.5, 2.5, 0]);
    });

    test('descrição pelo campo da integração (sem <div> no anúncio e no padronizado); vazia = e-commerce', () => {
        const c = conf();
        expect(cat.descricaoDo(c, 'produto', ITEM)).toBe('<div>Luminária com braço</div>');
        expect(cat.descricaoDo(c, 'produto', ITEM, { anuncio: true })).toBe('Luminária com braço');
        expect(cat.descricaoDo(conf({ campoDescricaoProduto: 'INFORMACAO' }), 'produto', ITEM)).toBe('Escritório');
        expect(cat.descricaoDo(conf({ campoDescricaoProduto: 'OBSERVACAO_2' }), 'produto', ITEM)).toBe('Luminária articulada LED');
        expect(cat.descricaoDo(conf({ campoDescricaoProduto: 'OBSERVACAO_1' }), 'padronizado', { ...ITEM, obs1: 'linha 1\r\nlinha 2' })).toBe('linha 1 linha 2');
        expect(cat.categoriaPersonalizada(['A'])).toEqual({ alternativeId: 'A' });
        expect(cat.categoriaPersonalizada(['A', 'B'])).toEqual([{ alternativeId: 'A' }, { alternativeId: 'B' }]);
        expect(cat.categoriaPersonalizada([])).toBeUndefined();
    });

    test('produto de grade: productId da grade, variação e metafields; canais sem o Mercado Livre; preço e promoção', () => {
        const a = anuncio({ sku: 'LUM-01-AZ', canais: [
            { canal_codigo: 7, tipo_listagem: 'CLASSICO', tabela_preco_id: 1 },
            { canal_codigo: 21, canal_nome: 'Loja A', tipo_listagem: 'NENHUM', tabela_preco_id: 2 },
        ] });
        const precos = { preco: 149.9, promocao: null };
        const m = cat.montarProduto({
            conf: conf({ sellerIdMercadoLivre: 'S1', fatorPeso: 1000 }), tipo: 'produto', item: ITEM, anuncio: a, sku: 'LUM-01-AZ', grade: 'G-10', nomeGrade: 'Luminária',
            variacao: { campos: { color: 'AZUL' }, extras: [{ key: 'Material', value: 'ALUMINIO' }] }, categorias: BASE.categorias, dimensoes: BASE.dimensoes,
            estoque: { stock: 12, crossDockingDays: 0 }, precos, precoCanal: (c) => (Number(c.tabela_preco_id) === 2 ? { preco: 159.9, promocao: { salePrice: 139.9 } } : precos),
        });
        expect(m.corpo).toMatchObject({
            productId: 'G-10', productName: 'Luminária', color: 'AZUL', sku: 'LUM-01-AZ', name: 'Luminária de mesa articulada', categoryId: 'CASA',
            customCategory: { alternativeId: 'CASA-COZINHA' }, active: true, brand: 'Marca Fictícia', weight: 1250, height: 40, width: 15.5, length: 20,
            warranty: 3, ean: '7891234567895', stock: 12, origin: 'nacional', ncm: '94052000', price: 149.9,
        });
        expect(m.corpo.metafields).toEqual([{ key: 'Altura', value: '40.00 cm' }, { key: 'Largura', value: '15.50 cm' }, { key: 'Comprimento', value: '20.00 cm' }, { key: 'Material', value: 'ALUMINIO' }]);
        expect(m.corpo.salesChannels).toEqual([{ id: 21, price: 159.9, sellerId: 'S1', forSale: { salePrice: 139.9 } }]);
    });

    test('sem "Integrar preço" não vai preço; EAN fora de 13 dígitos vazio; origem estrangeira; preço zerado é problema', () => {
        const base = { conf: conf(), tipo: 'produto', item: { ...ITEM, ean: '789', origem: '1' }, anuncio: anuncio({ sku: 'X' }), sku: 'X', categorias: BASE.categorias, dimensoes: BASE.dimensoes, estoque: { stock: 0, crossDockingDays: 0 } };
        const sem = cat.montarProduto(base).corpo;
        expect(sem.price).toBeUndefined();
        expect(sem).toMatchObject({ productId: 'X', productName: 'Luminária articulada LED', ean: '', origin: 'importado' });
        expect(cat.montarProduto({ ...base, precos: { preco: 0 } }).problema).toMatch(/sem preço na tabela 1/);
        expect(cat.montarProduto({ ...base, tipo: 'padronizado', precos: { preco: 0 } }).problema).toMatch(/valor total/);
    });

    test('anúncio do Mercado Livre: novo (POST com saleChannel 7) e existente (PUT com announcementId); id devolvido pelo tipo de listagem', () => {
        const a = anuncio({ sku: 'LUM-01', descricao: 'Luminária LED' });
        const novo = cat.montarAnuncioML({ conf: conf({ sellerIdMercadoLivre: 'S1' }), tipo: 'produto', item: ITEM, anuncio: a, canal: { tipo_listagem: 'PREMIUM', anuncio_ml: '' }, preco: 199 });
        expect(novo).toEqual({ novo: true, corpo: { saleChannel: 7, announcements: [{ saleChannel: 7, price: 199, sku: 'LUM-01', productId: 'LUM-01', productName: 'Luminária LED', description: 'Luminária com braço', sellerId: 'S1', listingType: 'PREMIUM' }] } });
        const ex = cat.montarAnuncioML({ conf: conf(), tipo: 'produto', item: ITEM, anuncio: a, canal: { tipo_listagem: 'NENHUM', anuncio_ml: 'MLB9' }, preco: 199 });
        expect(ex.corpo).toEqual({ productId: 'LUM-01', announcementId: 'MLB9', saleChannel: 7, price: 199, productName: 'Luminária LED', description: 'Luminária com braço' });
        const loja = { mercadoLivreAds: [{ id: 'MLB1', listingTypeId: 'gold_special' }, { id: 'MLB2', listingTypeId: 'gold_pro' }, { id: 'MLB3', listingTypeId: 'gold_pro' }] };
        expect(cat.anuncioMLDevolvido(loja, { tipo_listagem: 'PREMIUM' })).toBe('MLB2');
        expect(cat.anuncioMLDevolvido(loja, { tipo_listagem: 'PREMIUM' }, ['MLB2'])).toBe('MLB3');
        expect(cat.anuncioMLDevolvido(loja, { tipo_listagem: 'NENHUM' })).toBe('');
    });

    test('endereço público da foto com o CNPJ da empresa (produto e padronizado); sem endereço configurado = vazio', () => {
        expect(cat.urlFoto('produto', 55)).toBe('https://api.ficticia.test/cnpj/11222333000181/produto/foto/arquivo/55');
        expect(cat.urlFoto('padronizado', 8, { cnpj: null })).toBe('https://api.ficticia.test/padronizado_cadastro/foto/8');
        expect(cat.urlFoto('produto', 1, { base: '' })).toBe('');
    });
});

describe('Envio do cadastro', () => {
    test('anúncio sem SKU: gera pela regra com sufixo quando já usado, cria na loja (POST) e grava o SKU no anúncio', async () => {
        regras.push([/UNION SELECT TRIM\(PLUG4MARKET_ID\)/, [{ sku: '900' }, { sku: '900A' }]]);
        const c = conf();
        const r = await cat.enviarCadastro(c, cliente(c), 'produto', 900, { ...BASE, anuncios: { configurado: true, anuncios: [anuncio()] } });
        expect(r).toMatchObject({ ok: true });
        expect(r.mensagem).toMatch(/900B \(criado\)/);
        expect(produtoLoja('900B')).toMatchObject({ name: 'Luminária de mesa articulada', price: 149.9, stock: 12, categoryId: 'CASA' });
        const upd = executadas.find((e) => /UPDATE teste_publico\.produto_plug4market_anuncio SET PLUG4MARKET_ID = :sku/.test(e.sql));
        expect(upd.repl).toMatchObject({ sku: '900B', id: 31 });
    });

    test('anúncio inativo é pulado sem parar os demais; SKU informado que não existe na loja é criado; existente vai por PUT', async () => {
        const c = conf();
        const lista = [anuncio({ id: 1, sku: 'INATIVO-1', ativo: 'N' }), anuncio({ id: 2, sku: 'NOVO-WEB-1' }), anuncio({ id: 3, sku: '900B', tipo_saldo: 'DISPONIVEL', saldo_fixo: 5, prazo_adicional: 2 })];
        const r = await cat.enviarCadastro(c, cliente(c), 'produto', 900, { ...BASE, anuncios: { configurado: true, anuncios: lista } });
        expect(r.ok).toBe(true);
        expect(produtoLoja('INATIVO-1')).toBeUndefined();
        expect(produtoLoja('NOVO-WEB-1')).toBeDefined();
        expect(produtoLoja('900B')).toMatchObject({ stock: 5, crossDockingDays: 2 });
        expect(executadas.some((e) => /SET PLUG4MARKET_ID = :sku/.test(e.sql))).toBe(false);
    });

    test('sem anúncio: só cria quando o registro está ligado à empresa (como o desktop); todos inativos = nada', async () => {
        const c = conf();
        const nada = await cat.enviarCadastro(c, cliente(c), 'produto', 900, { ...BASE, anuncios: { configurado: false, anuncios: [] } });
        expect(nada).toMatchObject({ ok: true, nada: true });
        const inativos = await cat.enviarCadastro(c, cliente(c), 'produto', 900, { ...BASE, anuncios: { configurado: true, anuncios: [anuncio({ sku: 'Z', ativo: 'N' })] } });
        expect(inativos.mensagem).toMatch(/inativos/);
        regras.push([/UNION SELECT TRIM\(PLUG4MARKET_ID\)/, []]);
        const novo = await cat.enviarCadastro(c, cliente(c), 'padronizado', 77, { ...BASE, item: { ...ITEM, codigo: 77, valor_total: 310.9 }, anuncios: { configurado: true, anuncios: [] }, saldo: 4 });
        expect(novo.ok).toBe(true);
        expect(produtoLoja('p77')).toMatchObject({ price: 310.9, stock: 4 });
        const ins = executadas.find((e) => /INSERT INTO teste_publico\.padronizado_plug4market_anuncio/.test(e.sql));
        expect(ins.repl).toMatchObject({ id: 77, empresa: 1, sku: 'p77', tabela: 1 });
    });

    test('código do SKU vazio é erro definitivo para o usuário; sem preço na tabela não envia', async () => {
        const c = conf({ skuProduto: 'IDENTIFICACAO_2' });
        await expect(cat.enviarCadastro(c, cliente(c), 'produto', 900, { ...BASE, anuncios: { configurado: true, anuncios: [anuncio()] } }))
            .rejects.toMatchObject({ definitivo: true, message: expect.stringMatching(/outro código/) });
        const c2 = conf();
        const r = await cat.enviarCadastro(c2, cliente(c2), 'produto', 900, { ...BASE, ctxPreco: { ...CTX, linhas: [] }, anuncios: { configurado: true, anuncios: [anuncio({ sku: '900B' })] } });
        expect(r).toMatchObject({ ok: false });
        expect(r.mensagem).toMatch(/sem preço na tabela 1/);
    });
});

describe('Anúncio do Mercado Livre e fotos', () => {
    test('novo: POST /products/announcements e o id devolvido é gravado no canal; existente: PUT; sem SKU aguarda o cadastro', async () => {
        const c = conf();
        const canal = { id: 501, canal_codigo: 7, tipo_listagem: 'PREMIUM', tabela_preco_id: 2, anuncio_ml: '' };
        const r = await cat.enviarAnuncios(c, cliente(c), 'produto', 900, { ...BASE, anuncios: { anuncios: [anuncio({ sku: '900B', canais: [canal] })] } });
        expect(r.ok).toBe(true);
        const ad = produtoLoja('900B').mercadoLivreAds[0];
        expect(ad).toMatchObject({ listingTypeId: 'gold_pro', price: 159.9 });
        const upd = executadas.find((e) => /UPDATE teste_publico\.produto_plug4market_canais SET PLUG4MARKET_ANNOUNCEMENT_ID/.test(e.sql));
        expect(upd.repl).toEqual({ ml: ad.id, id: 501 });
        const r2 = await cat.enviarAnuncios(c, cliente(c), 'produto', 900, { ...BASE, ctxPreco: { ...CTX, linhas: [{ TABELA: 2, PRECO: 169.9 }] }, anuncios: { anuncios: [anuncio({ sku: '900B', canais: [{ ...canal, anuncio_ml: ad.id }] })] } });
        expect(r2.ok).toBe(true);
        expect(produtoLoja('900B').mercadoLivreAds[0].price).toBe(169.9);
        const espera = await cat.enviarAnuncios(c, cliente(c), 'produto', 900, { ...BASE, anuncios: { anuncios: [anuncio({ canais: [canal] })] } });
        expect(espera).toMatchObject({ ok: false, aguardar: true });
    });

    test('fotos marcadas vão pelo endereço público, na ordem; grade manda o SKU da grade; FTP é erro definitivo', async () => {
        const c = conf();
        const fotos = [{ codigo: 11, seq: 1, enviar: 'S' }, { codigo: 12, seq: 2, enviar: 'N' }, { codigo: 13, seq: 3, enviar: 'S' }];
        const r = await cat.enviarFotos(c, cliente(c), 'produto', 900, { item: ITEM, anuncios: { anuncios: [anuncio({ sku: '900B' })] }, fotos, grades: [] });
        expect(r).toMatchObject({ ok: true, mensagem: expect.stringMatching(/2 foto/) });
        expect(produtoLoja('900B').images).toEqual(['https://api.ficticia.test/cnpj/11222333000181/produto/foto/arquivo/11', 'https://api.ficticia.test/cnpj/11222333000181/produto/foto/arquivo/13']);
        const antes = chamadas().length;
        await cat.enviarFotos(c, cliente(c), 'produto', 900, { item: ITEM, anuncios: { anuncios: [anuncio({ sku: '900B' })] }, fotos, grades: ['G-10'] });
        expect(chamadas().slice(antes).some((x) => x.metodo === 'PUT' && x.rota === 'products/900B')).toBe(true);
        await expect(cat.enviarFotos(conf({ fotosOrigem: 'FTP' }), cliente(c), 'produto', 900, {})).rejects.toMatchObject({ definitivo: true });
    });

    test('fila: o erro definitivo do catálogo vai direto para o usuário (sem novas tentativas)', async () => {
        const c = conf({ fotosOrigem: 'FTP' });
        const r = await fila.enviarLinha(c, cliente(c), { objeto: 'FOTO_PRODUTO', id_objeto: 900 });
        expect(r).toMatchObject({ ok: false, definitivo: true, mensagem: expect.stringMatching(/^Não enviado: o SAX Web envia as fotos pelo endereço da API/) });
        expect(fila.OBJETOS_WEB).toEqual(expect.arrayContaining(['PRODUTO', 'ANUNCIO_PRODUTO', 'FOTO_PRODUTO', 'PADRONIZADO', 'ANUNCIO_PADRONIZADO', 'FOTO_PADRONIZADO']));
    });
});
