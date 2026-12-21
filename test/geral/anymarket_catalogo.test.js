/*
 * AnyMarket — etapa 2, catálogo (sem banco; a AnyMarket é o simulador demo/anymarket_simulado.js em porta aleatória de
 * 127.0.0.1 e o SAX é um objeto em memória com as mesmas funções de catalogo_dados.js): marca, categoria, grupo e
 * subgrupo (partnerId estável, sem POST repetido, partnerId antigo do desktop aceito, id gravado que sumiu), local de
 * estoque, produto simples (criar, códigos com o tipo certo, "atualizar cadastro"), grade com variações (tipos e valores,
 * SKU novo, variação inativa), fotos (URL pública, sincronização, imagem com erro, primeira sincronização), estoque por
 * local, consulta de produtos, enfileiramento pelos cadastros e a fila.
 * Rodar: npx jest test/geral/anymarket_catalogo.test.js
 */
const regras = [];
const executadas = [];
jest.mock('../../databases/sq_principal', () => ({
    transaction: jest.fn(async (fn) => (typeof fn === 'function' ? fn('TX') : { commit: async () => {} })),
    query: jest.fn(async (sql, o = {}) => {
        executadas.push({ sql, repl: o.replacements || {} });
        const r = regras.find(([p]) => p.test(sql));
        if (!r) return [];
        return typeof r[1] === 'function' ? r[1](o.replacements || {}, sql) : r[1];
    }),
}));
jest.mock('../../utils/banco_empresa', () => ({
    ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste',
}));
jest.mock('../../services/integracao/anymarket/log', () => ({ registrar: jest.fn() }));

const http = require('../../services/integracao/anymarket/cliente_http');
const { criarCatalogo, montarProduto, ean, fatorPreco } = require('../../services/integracao/anymarket/catalogo');
const fotos = require('../../services/integracao/anymarket/fotos');
const estoque = require('../../services/integracao/anymarket/estoque');
const fila = require('../../services/integracao/anymarket/fila');
const enfileirar = require('../../services/integracao/anymarket/enfileirar');
const simulador = require('../../demo/anymarket_simulado');

let sim;
let porta;
beforeAll(async () => { sim = simulador.criar(); porta = await sim.ouvir(0); });
afterAll(async () => { await sim.fechar(); });
beforeEach(async () => {
    regras.length = 0;
    executadas.length = 0;
    await fetch(`http://127.0.0.1:${porta}/_simulador/reiniciar`, { method: 'POST' });
});

const conf = (extra = {}) => ({
    id: 10, empresaId: 1, ativo: true, processadoPor: 'WEB', urlBase: `http://127.0.0.1:${porta}/v2`, token: simulador.TOKEN, tipoAutenticacao: 'TOKEN',
    integrarProduto: true, integrarEstoque: false, integrarPreco: true, tabelaPrecoProduto: 1, calculoEstoque: 'ESTOQUE_ATUAL', produtoEstoquePor: 'SKU',
    setores: [1], caracteristicaLargura: 21, caracteristicaAltura: 22, caracteristicaComprimento: 23, ...extra,
});
const cliente = (c = conf()) => http.criarCliente(c, { esperar: jest.fn(), pausaMs: 0 });
const estado = () => sim.estado().dados;
const chamadas = () => sim.estado().chamadas;
const FOTOS = { urlBase: 'https://api.exemplo.com.br', cnpj: '11.222.333/0001-81' };

/** SAX em memória (mesma interface de catalogo_dados.js). */
function memoria() {
    const m = {
        marcas: { 3: { codigo: 3, descricao: 'Marca Fictícia' } },
        categorias: { 2: { codigo: 2, descricao: 'Casa e Jardim', ativo: 'S' } },
        grupos: { 5: { codigo: 5, descricao: 'Ferramentas', ativo: 'S', categoria: 2 } },
        subgrupos: { 9: { id: 9, codigo: 1, grupo: 5, descricao: 'Manuais', ativo: 'S' } },
        setores: { 1: { codigo: 1, nome: 'Loja', ativo: 'S', site: 'S' }, 2: { codigo: 2, nome: 'Depósito', ativo: 'S', site: 'S' } },
        produtos: {
            100: { codigo: 100, descricao: 'Martelo fictício', descricao_ecommerce: '', html: '<p>Martelo de teste</p>', peso: 750, num_fabricante: '7891234567895', grade: 0, marca: 3, grupo: 5, subgrupo: 1, ativo: 'S' },
            201: { codigo: 201, descricao: 'Camiseta fictícia Azul P', html: '', peso: 200, num_fabricante: '', grade: 50, marca: 3, grupo: 5, subgrupo: 0, ativo: 'S' },
            202: { codigo: 202, descricao: 'Camiseta fictícia Azul M', html: '', peso: 200, num_fabricante: '', grade: 50, marca: 3, grupo: 5, subgrupo: 0, ativo: 'S' },
            203: { codigo: 203, descricao: 'Camiseta fictícia Verde P', html: '', peso: 200, num_fabricante: '', grade: 50, marca: 3, grupo: 5, subgrupo: 0, ativo: 'N' },
        },
        grades: { 50: { codigo: 50, descricao: 'Camiseta fictícia', html: '<p>Camiseta</p>', peso: 200, num_fabricante: '', grade: 0, marca: 3, grupo: 5, subgrupo: 0, ativo: 'S' } },
        valores: [
            { produto: 201, carac: 1, descricao: 'Cor', valor: 'COR: Azul' }, { produto: 201, carac: 2, descricao: 'Tamanho', valor: 'P' },
            { produto: 202, carac: 1, descricao: 'Cor', valor: 'Azul' }, { produto: 202, carac: 2, descricao: 'Tamanho', valor: 'M' },
            { produto: 203, carac: 1, descricao: 'Cor', valor: 'Verde' }, { produto: 203, carac: 2, descricao: 'Tamanho', valor: 'P' },
        ],
        carac: { '100:21': '12,5', '100:22': '3', '100:23': '30,0' },
        filiais: { 'produto:100': { integrar: 'S', atualizar: 'S', controle: 'SKU', prazo: 2 }, 'grade:50': { integrar: 'S', atualizar: 'S', controle: 'SKU', prazo: 1 } },
        ids: {}, // `${objeto}:${registro}` → id
        codigosGravados: [], // { tipo, empresa, id, codigo, tipoCodigo }
        fila: [],
        marcadas: [],
        fotosSax: { 'produto:100': [{ codigo: 11, seq: 1, descricao: 'frente', versao: 'aaaa1111bbbb2222' }, { codigo: 12, seq: 2, descricao: 'lado', versao: 'cccc' }],
            'grade:50': [{ codigo: 31, seq: 1, versao: 'g1' }], 'produto:201': [{ codigo: 41, seq: 1, versao: 'v1' }], 'produto:202': [{ codigo: 42, seq: 1, versao: 'v1' }] },
        precos: { 100: { de: 59.9, por: 49.9, lbc: 35, custo: 20 }, 201: { de: 39.9, por: 39.9, lbc: 0, custo: 10 }, 202: { de: 39.9, por: 39.9, lbc: 0, custo: 10 }, 203: { de: 39.9, por: 39.9, lbc: 0, custo: 10 } },
    };
    const dados = {
        produto: async (c) => (m.produtos[c] ? { ...m.produtos[c] } : null),
        grade: async (c) => (m.grades[c] ? { ...m.grades[c] } : null),
        variacoes: async (g) => Object.values(m.produtos).filter((p) => p.grade === Number(g)).map((p) => ({ ...p })),
        valoresGrade: async () => m.valores.filter((v) => m.produtos[v.produto]),
        caracteristicaProduto: async (p, c) => m.carac[`${p}:${c}`] || null,
        marca: async (c) => m.marcas[c] || null,
        grupo: async (c) => m.grupos[c] || null,
        subgrupo: async ({ id, grupo, codigo }) => (id ? m.subgrupos[id] : Object.values(m.subgrupos).find((s) => s.grupo === grupo && s.codigo === codigo)) || null,
        definicaoPeso: async () => 2,
        fiscais: async () => ({ ncm: '82052000', origem: 0, garantia: 3, categoria: 2 }),
        categoria: async (c) => m.categorias[c] || null,
        categoriaDoGrupo: async (g) => (m.grupos[g] ? m.grupos[g].categoria : 0),
        setor: async (c) => m.setores[c] || null,
        idAnyMarket: async (o, r) => m.ids[`${o}:${r}`] || null,
        gravarIdAnyMarket: async (o, r, id) => { m.ids[`${o}:${r}`] = id; },
        filial: async (tipo, e, id) => m.filiais[`${tipo}:${id}`] || null,
        marcarVariacoes: async (e, produtos) => { m.marcadas.push(...produtos); return produtos.length; },
        codigos: async (tipo, e, id) => {
            const l = m.codigosGravados.filter((c) => c.tipo === tipo && c.id === Number(id));
            return { skus: l.filter((c) => c.tipoCodigo === 'SKU').map((c) => c.codigo), ids: l.filter((c) => c.tipoCodigo === 'ID').map((c) => c.codigo) };
        },
        gravarCodigo: async (tipo, empresa, id, codigo, tipoCodigo, { unico = false } = {}) => {
            if (unico) m.codigosGravados = m.codigosGravados.filter((c) => !(c.tipo === tipo && c.id === Number(id) && c.tipoCodigo === tipoCodigo && c.codigo !== String(codigo)));
            if (!m.codigosGravados.some((c) => c.tipo === tipo && c.id === Number(id) && c.codigo === String(codigo))) m.codigosGravados.push({ tipo, empresa, id: Number(id), codigo: String(codigo), tipoCodigo });
        },
        fotos: async (tipo, id) => m.fotosSax[`${tipo}:${id}`] || [],
        enfileirar: async (empresa, objeto, id) => { m.fila.push(`${objeto}:${id}`); },
        preco: async (c, p) => m.precos[p] || { problema: `o produto não tem preço na tabela ${c.tabelaPrecoProduto}` },
    };
    return { m, dados };
}

const catalogo = (d, c = conf()) => criarCatalogo(c, cliente(c), d, { fotos: FOTOS });

describe('Puras', () => {
    test('EAN só com GTIN válido; fator de preço pelo LBC; corpo do produto com NCM, origem, medidas e escopo de preço', () => {
        expect(ean('7891234567895')).toBe('7891234567895');
        expect(ean('ABC-123')).toBeUndefined();
        expect(ean('123')).toBeUndefined();
        expect(fatorPreco(35)).toBe(1.35);
        expect(fatorPreco(0)).toBe(1);
        const c = montarProduto({ item: { descricao: 'X', html: '', descricao_ecommerce: '' }, filial: { controle: 'COST' }, categoria: 1, marca: 2, fiscais: { ncm: '12345678', origem: 1, garantia: 6 }, medidas: { largura: 2, altura: null, comprimento: 3 }, peso: 0.5, preco: { lbc: 10 } });
        expect(c).toMatchObject({ title: 'X', description: 'X', category: { id: 1 }, brand: { id: 2 }, nbm: { id: '12345678' }, origin: { id: 1 }, warrantyTime: 6, width: 2, height: 0, length: 3, weight: 0.5, calculatedPrice: true, definitionPriceScope: 'COST', priceFactor: 1.1 });
        expect(c.skus).toBeUndefined();
    });

    test('URL da foto: endereço público + /cnpj/ + rota pública da foto com a versão; sem endereço é definitivo', () => {
        expect(fotos.urlFoto(fotos.base(FOTOS), 'produto', { codigo: 11, versao: 'aaaa1111bbbb2222' })).toBe('https://api.exemplo.com.br/cnpj/11222333000181/produto/foto/arquivo/11?v=aaaa1111bbbb');
        expect(fotos.urlFoto(fotos.base({ urlBase: 'https://api.exemplo.com.br/', cnpj: null }), 'grade', { codigo: 3, versao: 'x' })).toBe('https://api.exemplo.com.br/grade/foto/arquivo/3?v=x');
        expect(() => fotos.base({ urlBase: '', cnpj: null })).toThrow(/API_URL_PUBLICA/);
    });
});

describe('Cadastros auxiliares', () => {
    test('marca: cria uma vez (partnerId = código), depois só PUT; grupo e subgrupo debaixo da categoria do grupo', async () => {
        const { m, dados } = memoria();
        const cat = catalogo(dados);
        expect(await cat.processar('MARCA_PRODUTO', 3)).toMatchObject({ ok: true, mensagem: expect.stringMatching(/criada/) });
        expect(await cat.processar('SUBGRUPO_PRODUTO', 9)).toMatchObject({ ok: true, mensagem: expect.stringMatching(/subgrupo criado/) });
        const e = estado();
        expect(e.marcas).toEqual([expect.objectContaining({ name: 'Marca Fictícia', partnerId: '3' })]);
        const [raiz, grupo, sub] = e.categorias;
        expect(raiz).toMatchObject({ name: 'Casa e Jardim', partnerId: 'cat-2', parent: null });
        expect(grupo).toMatchObject({ name: 'Ferramentas', partnerId: 'grp-5', parent: raiz.id });
        expect(sub).toMatchObject({ name: 'Manuais', partnerId: 'sub-9', parent: grupo.id });
        expect(m.ids).toMatchObject({ 'MARCA:3': e.marcas[0].id, 'CATEGORIA:2': raiz.id, 'GRUPO:5': grupo.id, 'SUBGRUPO:9': sub.id });
        // Nova rodada: só PUT, nenhum POST
        sim.estado().chamadas.length = 0;
        m.marcas[3].descricao = 'Marca Fictícia Nova';
        expect(await catalogo(dados).processar('MARCA_PRODUTO', 3)).toMatchObject({ ok: true, mensagem: expect.stringMatching(/atualizada/) });
        expect(chamadas().map((c) => c.metodo)).toEqual(['PUT']);
        expect(estado().marcas[0].name).toBe('Marca Fictícia Nova');
    });

    test('partnerId antigo do desktop (número puro) com o mesmo nome: ligado e trocado pelo novo; marca que já existe pelo nome: ligada sem POST repetido', async () => {
        const { m, dados } = memoria();
        const c = cliente();
        const raiz = await c.chamar('POST', 'categories', { corpo: { name: 'Casa e Jardim', partnerId: 'cat-2' } });
        const antigo = await c.chamar('POST', 'categories', { corpo: { name: 'Ferramentas', partnerId: '5', parent: { id: raiz.id } } });
        await c.chamar('POST', 'brands', { corpo: { name: 'marca fictícia' } });
        const cat = catalogo(dados);
        expect(await cat.processar('GRUPO_PRODUTO', 5)).toMatchObject({ ok: true, mensagem: expect.stringMatching(/ligado ao que já existia/) });
        expect(estado().categorias.find((x) => x.id === antigo.id).partnerId).toBe('grp-5');
        expect(m.ids['GRUPO:5']).toBe(antigo.id);
        expect(await cat.processar('MARCA_PRODUTO', 3)).toMatchObject({ ok: true, mensagem: expect.stringMatching(/ligada/) });
        expect(estado().marcas).toHaveLength(1);
    });

    test('id gravado que não existe mais na AnyMarket: procura e cria de novo; local de estoque pelo nome do setor', async () => {
        const { m, dados } = memoria();
        m.ids['MARCA:3'] = 999999;
        m.ids['SETOR:1'] = 888888;
        const cat = catalogo(dados);
        expect(await cat.processar('MARCA_PRODUTO', 3)).toMatchObject({ ok: true, mensagem: expect.stringMatching(/criada/) });
        expect(m.ids['MARCA:3']).toBe(estado().marcas[0].id);
        await cliente().chamar('POST', 'stocks/locals', { corpo: { name: 'Depósito' } });
        expect(await cat.processar('SETOR_ESTOQUE', 1)).toMatchObject({ ok: true, mensagem: expect.stringMatching(/criado/) });
        expect(await cat.processar('SETOR_ESTOQUE', 2)).toMatchObject({ ok: true, mensagem: expect.stringMatching(/ligado/) });
        expect(estado().locais.map((l) => l.name)).toEqual(['Depósito', 'Loja']);
    });

    test('catálogo desligado: nada a enviar', async () => {
        const { dados } = memoria();
        expect(await catalogo(dados, conf({ integrarProduto: false })).processar('PRODUTO', 100)).toMatchObject({ ok: true, nada: true });
        expect(chamadas()).toHaveLength(0);
    });
});

describe('Produto simples', () => {
    test('cria com SKU = código do produto, preço da tabela, EAN, medidas e peso; grava SKU e o id do SKU; fotos na fila', async () => {
        const { m, dados } = memoria();
        const r = await catalogo(dados).processar('PRODUTO', 100);
        expect(r).toMatchObject({ ok: true, mensagem: expect.stringMatching(/produto criado/) });
        const [p] = estado().produtos;
        expect(p).toMatchObject({ title: 'Martelo fictício', description: '<p>Martelo de teste</p>', width: 12.5, height: 3, length: 30, weight: 0.75, priceFactor: 1.35, nbm: { id: '82052000' }, origin: { id: 0 }, warrantyTime: 3, hasVariations: false, definitionPriceScope: 'SKU' });
        expect(p.category.id).toBe(estado().categorias.find((c) => c.partnerId === 'sub-9').id);
        expect(p.skus[0]).toMatchObject({ partnerId: '100', ean: '7891234567895', price: 59.9, sellPrice: 49.9, amount: 0, additionalTime: 2 });
        expect(m.codigosGravados).toEqual([
            expect.objectContaining({ tipo: 'produto', id: 100, codigo: '100', tipoCodigo: 'SKU' }),
            expect.objectContaining({ tipo: 'produto', id: 100, codigo: String(p.skus[0].id), tipoCodigo: 'ID' }),
        ]);
        expect(m.fila).toEqual(['FOTO_PRODUTO:100']);
        // De novo: não cria outro (o desktop repetia o POST); atualiza cadastro e SKU
        m.produtos[100].descricao = 'Martelo fictício 2';
        expect(await catalogo(dados).processar('PRODUTO', 100)).toMatchObject({ ok: true, mensagem: expect.stringMatching(/atualizado/) });
        expect(estado().produtos).toHaveLength(1);
        expect(estado().produtos[0]).toMatchObject({ title: 'Martelo fictício 2' });
        expect(estado().produtos[0].skus[0]).toMatchObject({ title: 'Martelo fictício 2' });
        // "Atualizar cadastro" desmarcado: só liga os códigos
        m.filiais['produto:100'].atualizar = 'N';
        m.produtos[100].descricao = 'Outro nome';
        expect((await catalogo(dados).processar('PRODUTO', 100)).mensagem).toMatch(/Atualizar cadastro/);
        expect(estado().produtos[0].title).toBe('Martelo fictício 2');
    });

    test('sem marca ou sem preço: definitivo com o motivo; desmarcado: nada a enviar', async () => {
        const { m, dados } = memoria();
        m.produtos[100].marca = 0;
        expect(await catalogo(dados).processar('PRODUTO', 100)).toMatchObject({ ok: false, definitivo: true, mensagem: expect.stringMatching(/exige a marca/) });
        m.produtos[100].marca = 3;
        delete m.precos[100];
        expect(await catalogo(dados).processar('PRODUTO', 100)).toMatchObject({ ok: false, definitivo: true, mensagem: expect.stringMatching(/preço/) });
        m.precos[100] = { de: 10, por: 10, lbc: 0 };
        m.filiais['produto:100'].integrar = 'N';
        expect(await catalogo(dados).processar('PRODUTO', 100)).toMatchObject({ ok: true, nada: true });
    });
});

describe('Grade', () => {
    test('cria o produto com variações (tipos e valores criados), SKU por variação ativa, marca as variações; depois SKU novo e variação inativa', async () => {
        const { m, dados } = memoria();
        const r = await catalogo(dados).processar('GRADE', 50);
        expect(r).toMatchObject({ ok: true, mensagem: expect.stringMatching(/grade criada.*2 SKU/) });
        const e = estado();
        expect(e.variacoes.map((v) => [v.name, v.partnerId, v.visualVariation, v.values.map((x) => x.description)])).toEqual([
            ['Cor', 'var-1', true, ['Azul']], ['Tamanho', 'var-2', false, ['P', 'M']],
        ]);
        const [p] = e.produtos;
        expect(p).toMatchObject({ title: 'Camiseta fictícia', hasVariations: true });
        expect(p.skus.map((s) => [s.partnerId, s.variations])).toEqual([['201', { Cor: 'Azul', Tamanho: 'P' }], ['202', { Cor: 'Azul', Tamanho: 'M' }]]);
        expect(m.marcadas).toEqual([201, 202, 203]);
        expect(m.codigosGravados.filter((c) => c.tipo === 'grade')).toEqual([expect.objectContaining({ id: 50, codigo: String(p.id), tipoCodigo: 'ID' })]);
        expect(m.codigosGravados.filter((c) => c.id === 202).map((c) => c.tipoCodigo)).toEqual(['SKU', 'ID']);
        expect(m.fila).toEqual(['FOTO_GRADE:50']);
        // Variação 203 ativada (valor novo Verde) e 201 inativada
        m.produtos[203].ativo = 'S';
        m.produtos[201].ativo = 'N';
        const r2 = await catalogo(dados).processar('GRADE', 50);
        expect(r2.mensagem).toMatch(/1 SKU\(s\) novo\(s\).*1 inativado/);
        const p2 = estado().produtos[0];
        expect(p2.skus.map((s) => [s.partnerId, s.active])).toEqual([['201', false], ['202', true], ['203', true]]);
        expect(estado().variacoes[0].values.map((x) => x.description)).toEqual(['Azul', 'Verde']);
        // PRODUTO de uma variação vai pela grade
        expect((await catalogo(dados).processar('PRODUTO', 202)).mensagem).toMatch(/^variação da grade 50/);
    });
});

describe('Fotos', () => {
    test('produto: envia pela URL, depois nada muda; foto removida no MaestriaTech sai da AnyMarket; ordem nova reposiciona', async () => {
        const { m, dados } = memoria();
        await catalogo(dados).processar('PRODUTO', 100);
        expect(await catalogo(dados).processar('FOTO_PRODUTO', 100)).toMatchObject({ ok: true, mensagem: 'fotos: 2 enviada(s)' });
        const imgs = () => estado().produtos[0].images.map((i) => [i.url.replace(/^.*arquivo\//, ''), i.index, i.main]);
        expect(imgs()).toEqual([['11?v=aaaa1111bbbb', 1, true], ['12?v=cccc', 2, false]]);
        expect(estado().produtos[0].images[0].url).toMatch(/^https:\/\/api\.exemplo\.com\.br\/cnpj\/11222333000181\/produto\/foto\/arquivo\/11/);
        expect((await catalogo(dados).processar('FOTO_PRODUTO', 100)).mensagem).toBe('fotos: 2 sem alteração');
        m.fotosSax['produto:100'] = [{ codigo: 12, seq: 1, versao: 'cccc' }];
        expect((await catalogo(dados).processar('FOTO_PRODUTO', 100)).mensagem).toMatch(/1 reposicionada.*1 removida/);
        expect(imgs()).toEqual([['12?v=cccc', 1, true]]);
    });

    test('primeira sincronização apaga as imagens antigas (FTP do desktop); imagem que a AnyMarket não baixou volta como erro', async () => {
        const { m, dados } = memoria();
        await catalogo(dados).processar('PRODUTO', 100);
        const id = estado().produtos[0].id;
        await cliente().chamar('POST', `products/${id}/images`, { corpo: { url: 'http://ftp.exemplo.com.br/fotos/100.jpg', main: true, index: 1 } });
        const r = await catalogo(dados).processar('FOTO_PRODUTO', 100);
        expect(r.mensagem).toMatch(/2 enviada.*1 removida/);
        m.fotosSax['produto:100'] = [{ codigo: 13, seq: 1, versao: 'erro-imagem' }];
        const comErro = await criarCatalogo(conf(), cliente(), dados, { fotos: { urlBase: 'https://erro-imagem.exemplo.com.br', cnpj: null } }).processar('FOTO_PRODUTO', 100);
        expect(comErro.ok).toBe(true); // primeira vez com esse endereço: envia (o status vem depois)
        const depois = await criarCatalogo(conf(), cliente(), dados, { fotos: { urlBase: 'https://erro-imagem.exemplo.com.br', cnpj: null } }).processar('FOTO_PRODUTO', 100);
        expect(depois).toMatchObject({ ok: false, mensagem: expect.stringMatching(/não baixou 1 foto/) });
    });

    test('grade: fotos da grade no produto (a 1ª é a principal) e das variações com a variação visual; produto ainda fora da AnyMarket = tenta depois', async () => {
        const { dados } = memoria();
        expect(await catalogo(dados).processar('FOTO_GRADE', 50)).toMatchObject({ ok: false, mensagem: expect.stringMatching(/ainda não está na AnyMarket/) });
        await catalogo(dados).processar('GRADE', 50);
        expect(await catalogo(dados).processar('FOTO_GRADE', 50)).toMatchObject({ ok: true, mensagem: 'fotos: 2 enviada(s)' });
        expect(estado().produtos[0].images.map((i) => [i.url.replace(/^.*\/foto\/arquivo\//, ''), i.main, i.variation])).toEqual([['31?v=g1', true, null], ['41?v=v1', false, 'Azul']]);
        expect((await catalogo(dados).processar('FOTO_PRODUTO', 201)).mensagem).toMatch(/^variação da grade 50: fotos: 2 sem alteração/);
    });
});

describe('Estoque por local e consulta', () => {
    test('com "estoque por local": uma linha por setor com o stockLocalId do local do setor', async () => {
        const { dados } = memoria();
        const c = conf({ estoquePorLocal: true, setores: [1, 2] });
        const cat = catalogo(dados, c);
        const saldos = { 1: 5, 2: 7 };
        const r = await estoque.enviar(c, cliente(c), [100], {
            ligados: new Map([[100, { skus: ['100'], ids: [], prazo: 2, controle: 'SKU', grade: 0, gradeIds: [] }]]), custos: new Map([[100, 20]]),
            estoqueReal: async (p, s) => saldos[s], localDoSetor: cat.localDoSetor,
        });
        expect(r.get(100)).toMatchObject({ ok: true, quantidade: 12, mensagem: expect.stringMatching(/por local: setor 1 = 5, setor 2 = 7/) });
        const [loja, deposito] = estado().locais;
        expect(estado().estoqueLocal).toEqual({ [`100@${loja.id}`]: { quantity: 5, cost: 20, additionalTime: 2 }, [`100@${deposito.id}`]: { quantity: 7, cost: 20, additionalTime: 2 } });
        expect(estado().estoque).toEqual({});
        // Sem a opção: a soma, sem local (como o desktop)
        const soma = await estoque.enviar(conf({ setores: [1, 2] }), cliente(), [100], { ligados: new Map([[100, { skus: ['100'], ids: [], prazo: 0, controle: 'SKU', grade: 0, gradeIds: [] }]]), custos: new Map(), estoqueReal: async (p, s) => saldos[s] });
        expect(soma.get(100).quantidade).toBe(12);
        expect(estado().estoque['100']).toMatchObject({ quantity: 12 });
    });

    test('consulta: uma página, filtro pelo SKU e busca no título', async () => {
        const { dados } = memoria();
        await catalogo(dados).processar('PRODUTO', 100);
        await catalogo(dados).processar('GRADE', 50);
        const cat = catalogo(dados);
        const todos = await cat.consultarProdutos({ limit: 10 });
        expect(todos).toMatchObject({ total: 2, offset: 0, limit: 10 });
        expect((await cat.consultarProdutos({ busca: 'camiseta' })).data.map((p) => p.titulo)).toEqual(['Camiseta fictícia']);
        const porSku = await cat.consultarProdutos({ sku: '202' });
        expect(porSku.data[0]).toMatchObject({ tem_variacoes: true, skus: expect.arrayContaining([expect.objectContaining({ partner_id: '202', variacoes: { Cor: 'Azul', Tamanho: 'M' } })]) });
        expect(chamadas().filter((x) => x.rota === 'products' && x.metodo === 'GET').every((x) => Number(x.query.limit) <= 100)).toBe(true);
    });
});

describe('Fila e cadastros', () => {
    test('a fila envia o catálogo pelo catalogo.js (dados da rodada)', async () => {
        const { dados } = memoria();
        const linha = { id: 1, objeto: 'MARCA_PRODUTO', id_objeto: 3, empresa: 1, data_cadastro: '2026-12-20 10:00:00', resultado: '', conteudo: '' };
        const r = await fila.enviarGrupo(conf(), cliente(), 'MARCA_PRODUTO', [linha], { dados, opcoesCatalogo: { fotos: FOTOS } });
        expect(r[0].r).toMatchObject({ ok: true, mensagem: expect.stringMatching(/marca criada/) });
    });

    test('cadastros: PRODUTO com "Integrar" e "Atualizar cadastro"; variação de grade marcada vira GRADE; fotos só do marcado; setor só com SITE', async () => {
        const inseridas = () => executadas.filter((e) => /INSERT INTO teste_principal\.pendencias_integracao/.test(e.sql)).map((e) => `${e.repl.empresa}:${e.repl.objeto}:${e.repl.id}`);
        regras.push([/FROM teste_principal\.integracao_anymarket WHERE ATIVO = 'S'/, [{ empresa: 1, catalogo: 'S' }, { empresa: 2, catalogo: 'S' }, { empresa: 3, catalogo: 'N' }]],
            [/SELECT IFNULL\(GRADE, 0\) AS grade FROM teste_publico\.cad_prod/, (r) => [{ grade: Number(r.c) === 202 ? 50 : 0 }]],
            [/FROM teste_publico\.produto_anymarket_filial/, (r) => (Number(r.empresa) === 1 ? [{ integrar: 'S', atualizar: 'S' }] : [{ integrar: 'S', atualizar: 'N' }])],
            [/FROM teste_publico\.grade_anymarket_filial/, (r) => (Number(r.empresa) === 2 ? [{ integrar: 'S', atualizar: 'S' }] : [])],
            [/SELECT IFNULL\(SITE, 'N'\) AS site FROM teste_principal\.setores/, (r) => [{ site: Number(r.c) === 1 ? 'S' : 'N' }]]);
        await enfileirar.produto(100);
        expect(inseridas()).toEqual(['1:PRODUTO:100']);
        executadas.length = 0;
        await enfileirar.produto(202, { fotos: true });
        expect(inseridas()).toEqual(['1:PRODUTO:202', '1:FOTO_PRODUTO:202', '2:GRADE:50', '2:FOTO_GRADE:50']);
        executadas.length = 0;
        await enfileirar.setor(1);
        await enfileirar.setor(2);
        expect(inseridas()).toEqual(['1:SETOR_ESTOQUE:1', '2:SETOR_ESTOQUE:1', '3:SETOR_ESTOQUE:1']);
    });

    test('falha ao enfileirar nunca impede a gravação do cadastro', async () => {
        const banco = require('../../databases/sq_principal');
        banco.query.mockImplementationOnce(async () => { throw new Error('tabela não existe'); });
        const erro = jest.spyOn(console, 'error').mockImplementation(() => {});
        await expect(enfileirar.grade(50)).resolves.toEqual([]);
        expect(erro).toHaveBeenCalled();
        erro.mockRestore();
    });
});
