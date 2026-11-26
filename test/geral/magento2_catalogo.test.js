/*
 * Magento 2 — etapa 6, catálogo SAX → loja (sem banco; a loja é o simulador demo/magento2_simulado.js em porta aleatória
 * de 127.0.0.1 e o SAX é um objeto em memória com as mesmas funções de services/integracao/magento2/catalogo_dados.js):
 *   marca (opção do atributo criada uma vez, ligada pelo nome, rótulo atualizado), categorias (corpo do Magento, não o da
 *   Wapstore; procura antes de criar; subcategoria debaixo do grupo), produto simples (SKU, peso, ALTURA, conjunto de
 *   atributos configurável sem 4 fixo, escopo global, preço só no novo, fila de preço/estoque/fotos), grade configurável
 *   (atributos pelas características, opção criada quando falta, filhos, opções, inativa desligada), fotos (só as novas
 *   ou alteradas, removidas as que saíram, a 1ª é a principal) e a fila processando o catálogo.
 * Rodar: npx jest test/geral/magento2_catalogo.test.js
 */
jest.mock('../../databases/sq_principal', () => ({
    transaction: jest.fn(async (fn) => (typeof fn === 'function' ? fn('TX') : { commit: async () => {} })),
    query: jest.fn(async () => []),
}));
jest.mock('../../utils/banco_empresa', () => ({
    ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste',
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../services/integracao/magento2/log', () => ({ registrar: jest.fn() }));

const zlib = require('zlib');
const http = require('../../services/integracao/magento2/cliente_http');
const catalogo = require('../../services/integracao/magento2/catalogo');
const fotos = require('../../services/integracao/magento2/fotos');
const fila = require('../../services/integracao/magento2/fila');
const simulador = require('../../demo/magento2_simulado');

let sim;
let porta;
beforeAll(async () => { sim = simulador.criar(); porta = await sim.ouvir(0); });
afterAll(async () => { await sim.fechar(); });

/** PNG fictício de 1 pixel (cor variável → conteúdo diferente). */
function png(cor = 0) {
    const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
    const bloco = (tipo, dados) => { const t = Buffer.concat([Buffer.from(tipo), dados]); const l = Buffer.alloc(4); l.writeUInt32BE(dados.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc(t)); return Buffer.concat([l, t, c]); };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 2;
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), bloco('IHDR', ihdr), bloco('IDAT', zlib.deflateSync(Buffer.from([0, cor, 100, 200]))), bloco('IEND', Buffer.alloc(0))]);
}

function saxFalso() {
    const s = {
        produtos: new Map(), grades: new Map(), filialProduto: new Map(), filialGrade: new Map(), valores: [], caracs: new Map([[1, 'Cor'], [2, 'Tamanho']]),
        caracProd: new Map(), marcas: new Map([[7, { codigo: 7, descricao: 'Aurora Têxtil' }]]), grupos: new Map([[3, { codigo: 3, descricao: 'Vestuário', ativo: 'S' }]]),
        subgrupos: [{ id: 30, codigo: 1, grupo: 3, descricao: 'Camisetas', ativo: 'S' }], skus: { produto: new Map(), grade: new Map() }, vinculos: new Map(),
        fotos: new Map(), enviadas: new Map(), fila: [], definicao: 1, preco: new Map(),
    };
    const k = (...a) => a.join(':');
    const dados = {
        produto: async (c) => s.produtos.get(Number(c)) || null,
        grade: async (c) => s.grades.get(Number(c)) || null,
        variacoes: async (g) => [...s.produtos.values()].filter((p) => p.grade === Number(g)),
        valoresGrade: async (g) => s.valores.filter((v) => s.produtos.get(v.produto) && s.produtos.get(v.produto).grade === Number(g)).map((v) => ({ ...v, descricao: s.caracs.get(v.carac) })),
        valoresCaracteristica: async (c) => s.valores.filter((v) => v.carac === Number(c)).map((v) => ({ ...v, descricao: s.caracs.get(v.carac) })),
        caracteristicaGrade: async (c) => (s.caracs.has(Number(c)) ? { codigo: Number(c), descricao: s.caracs.get(Number(c)) } : null),
        caracteristicaProduto: async (p, c) => s.caracProd.get(k(p, c)) ?? null,
        produtoFilial: async (e, p) => s.filialProduto.get(Number(p)) || null,
        gradeFilial: async (e, g) => s.filialGrade.get(Number(g)) || null,
        sites: async () => [],
        sku: async (e, tipo, id) => s.skus[tipo].get(Number(id)) || '',
        donoDoSku: async (e, sku) => {
            for (const [tipo, mapa] of Object.entries(s.skus)) for (const [id, x] of mapa) if (x === sku) return { tipo, id };
            return null;
        },
        gravarSku: async (e, tipo, id, sku) => { s.skus[tipo].set(Number(id), sku); },
        numFabricanteRepetido: async (g, num, p) => [...s.produtos.values()].some((x) => x.grade === g && x.num_fabricante === num && x.codigo !== p),
        marca: async (c) => s.marcas.get(Number(c)) || null,
        grupo: async (c) => s.grupos.get(Number(c)) || null,
        subgrupo: async ({ id, grupo, codigo }) => s.subgrupos.find((x) => (id ? x.id === Number(id) : x.grupo === Number(grupo) && x.codigo === Number(codigo))) || null,
        vinculo: async (e, o, r) => s.vinculos.get(k(o, r)) || '',
        gravarVinculo: async (e, o, r, id) => { s.vinculos.set(k(o, r), String(id)); },
        apagarVinculo: async (e, o, r) => { s.vinculos.delete(k(o, r)); },
        definicaoPeso: async () => s.definicao,
        fotos: async (p) => s.fotos.get(Number(p)) || [],
        fotosEnviadas: async (e, sku) => [...(s.enviadas.get(sku) || new Map()).values()],
        gravarFotoEnviada: async (e, sku, f) => { if (!s.enviadas.has(sku)) s.enviadas.set(sku, new Map()); s.enviadas.get(sku).set(f.foto, { ...f }); },
        apagarFotoEnviada: async (e, sku, foto) => { (s.enviadas.get(sku) || new Map()).delete(foto); },
        enfileirar: async (e, objeto, id) => { s.fila.push([objeto, Number(id)]); },
        precoBase: async (conf, p) => s.preco.get(Number(p)) ?? 99.9,
    };
    return { s, dados };
}

const produto = (codigo, extra = {}) => ({
    codigo, descricao: `Produto ${codigo}`, descricao_ecommerce: '', html: '', peso: 0, num_original: '', num_fabricante: '', grade: 0, marca: 0, grupo: 0, subgrupo: 0, ativo: 'S', ...extra,
});
const conf = (extra = {}) => ({
    id: 10, empresaId: 1, ativo: true, processadoPor: 'WEB', urlRest: `http://127.0.0.1:${porta}/rest/V1`, autenticacao: 'BEARER', token: simulador.TOKEN, oauth: {},
    websiteId: 1, conjuntoAtributos: 9, categoriaRaiz: 2, enviarFotos: true, atributoMarca: 'manufacturer', atributoLargura: 'correios_width',
    atributoAltura: 'correios_height', atributoComprimento: 'correios_depth', atributoCodigoBarras: 'codigo_de_barras',
    caracteristicaLargura: 11, caracteristicaAltura: 12, caracteristicaComprimento: 13, fatorPeso: null, integrarPreco: true, integrarEstoque: true, ...extra,
});
const cliente = (c) => http.criarCliente(c, { esperar: jest.fn() });
const loja = () => sim.estado().dados;
const chamadas = () => sim.estado().chamadas;
const attr = (p, codigo) => ((p.custom_attributes || []).find((a) => a.attribute_code === codigo) || {}).value;

beforeEach(async () => {
    await fetch(`http://127.0.0.1:${porta}/_simulador/reiniciar`, { method: 'POST' });
});

describe('montagem do produto (puro)', () => {
    test('peso em kg pela DEFINICAO_KILO_GRAMA (gramas ÷ 1.000), "não definida" usa o fator do desktop', () => {
        expect(catalogo.pesoKg(1500, 2)).toBe(1.5);
        expect(catalogo.pesoKg(1.25, 1)).toBe(1.25);
        expect(catalogo.pesoKg(800, 0, 0.001)).toBe(0.8);
        expect(catalogo.pesoKg(3, 0, null)).toBe(3);
    });
    test('envia a ALTURA (o desktop montava correios_height e não enviava), sem 4 fixo no conjunto, preço e url_key só no novo', () => {
        const p = produto(1, { descricao_ecommerce: 'Camiseta Lisa', num_fabricante: '789100', peso: 300 });
        const corpo = catalogo.montarProduto({ p, sku: 'CAM-1', conf: conf({ conjuntoAtributos: 9 }), filial: { ativo_painel: 'S', visibilidade: '4' }, criar: true, preco: 49.9, definicaoPeso: 2,
            medidas: { largura: 20, altura: 3, comprimento: 30 }, categorias: ['10', '11'], sites: [1], marcaOpcao: '501' });
        expect(corpo).toMatchObject({ sku: 'CAM-1', name: 'Camiseta Lisa', attribute_set_id: 9, status: 1, visibility: 4, weight: 0.3, price: 49.9, type_id: 'simple' });
        expect(attr(corpo, 'correios_height')).toBe('3');
        expect(attr(corpo, 'manufacturer')).toBe('501');
        expect(attr(corpo, 'codigo_de_barras')).toBe('789100');
        expect(attr(corpo, 'url_key')).toBe('camiseta-lisa-cam-1');
        expect(corpo.extension_attributes).toEqual({ website_ids: [1], category_links: [{ position: 0, category_id: '10' }, { position: 1, category_id: '11' }] });
        const atualizar = catalogo.montarProduto({ p, sku: 'CAM-1', conf: conf({ conjuntoAtributos: null, atributoAltura: '' }), filial: { ativo_painel: 'N', visibilidade: '1' }, criar: false, preco: 49.9, medidas: { altura: 3 } });
        expect(atualizar.attribute_set_id).toBeUndefined();
        expect(atualizar.price).toBeUndefined();
        expect(attr(atualizar, 'url_key')).toBeUndefined();
        expect(attr(atualizar, 'correios_height')).toBeUndefined(); // atributo configurado vazio = não envia
        expect(atualizar).toMatchObject({ status: 2, visibility: 1 });
    });
    test('opção do atributo: o texto depois dos dois pontos, como o desktop; número da característica', () => {
        expect(catalogo.limparOpcao(' TAM: P')).toBe('P');
        expect(catalogo.limparOpcao('Azul')).toBe('Azul');
        expect(catalogo.numero('12,5000000')).toBe(12.5);
        expect(catalogo.numero('0,0000000')).toBeNull();
    });
});

describe('marca e categorias', () => {
    test('marca: cria a opção do atributo uma vez, guarda o código e depois só atualiza o rótulo', async () => {
        const { s, dados } = saxFalso();
        const c = catalogo.criarCatalogo(conf(), cliente(conf()), dados);
        const r1 = await c.processar('MARCA_PRODUTO', 7);
        expect(r1.ok).toBe(true);
        const id = s.vinculos.get('MARCA:7');
        expect(loja().atributos.find((a) => a.attribute_code === 'manufacturer').options.find((o) => o.value === id).label).toBe('Aurora Têxtil');
        s.marcas.set(7, { codigo: 7, descricao: 'Aurora Têxtil Ltda' });
        const r2 = await catalogo.criarCatalogo(conf(), cliente(conf()), dados).processar('MARCA_PRODUTO', 7);
        expect(r2.mensagem).toMatch(/atualizada/);
        expect(loja().atributos.find((a) => a.attribute_code === 'manufacturer').options.filter((o) => /Aurora/.test(o.label))).toHaveLength(1);
        expect(chamadas().filter((x) => /manufacturer\/options/.test(x.rota) && x.metodo === 'POST')).toHaveLength(1);
    });
    test('marca que já existe na loja com o mesmo nome é só ligada (não duplica)', async () => {
        const { s, dados } = saxFalso();
        s.marcas.set(8, { codigo: 8, descricao: 'marca antiga da loja' });
        await catalogo.criarCatalogo(conf(), cliente(conf()), dados).processar('MARCA_PRODUTO', 8);
        expect(s.vinculos.get('MARCA:8')).toBe('201');
        expect(chamadas().some((x) => x.metodo === 'POST')).toBe(false);
    });
    test('grupo e subgrupo: corpo do Magento ({ category: { parent_id, name, is_active } }), subcategoria debaixo do grupo, sem duplicar', async () => {
        const { s, dados } = saxFalso();
        const c = catalogo.criarCatalogo(conf({ categoriaRaiz: 2 }), cliente(conf()), dados);
        expect((await c.processar('SUBGRUPO_PRODUTO', 30)).ok).toBe(true);
        const grupoId = Number(s.vinculos.get('GRUPO:3'));
        const sub = loja().categorias.find((x) => x.id === Number(s.vinculos.get('SUBGRUPO:30')));
        expect(loja().categorias.find((x) => x.id === grupoId)).toMatchObject({ name: 'Vestuário', parent_id: 2 });
        expect(sub).toMatchObject({ name: 'Camisetas', parent_id: grupoId });
        // o desktop mandava { name, priceFactor, partnerId } (corpo da Wapstore): aqui nunca
        expect(chamadas().filter((x) => x.rota.endsWith('categories') && x.metodo === 'POST')).toHaveLength(2);
        // vínculo perdido: acha pelo nome debaixo da mãe e não cria outra
        s.vinculos.clear();
        s.grupos.set(3, { codigo: 3, descricao: 'Vestuário', ativo: 'N' });
        await catalogo.criarCatalogo(conf(), cliente(conf()), dados).processar('GRUPO_PRODUTO', 3);
        expect(loja().categorias.filter((x) => x.name === 'Vestuário')).toHaveLength(1);
        expect(loja().categorias.find((x) => x.id === grupoId).is_active).toBe(false);
    });
});

describe('produto simples', () => {
    test('cria pelo Nº original (escopo global), com marca, categorias, medidas e preço base; grava o SKU e põe preço, estoque e fotos na fila', async () => {
        const { s, dados } = saxFalso();
        s.produtos.set(500, produto(500, { num_original: 'SAX-500', num_fabricante: '7891000', marca: 7, grupo: 3, subgrupo: 1, peso: 2500 }));
        s.filialProduto.set(500, { integrar: 'S', ativo_painel: 'S', visibilidade: '4' });
        s.caracProd.set('500:11', '20,0000000'); s.caracProd.set('500:12', '5,5000000'); s.caracProd.set('500:13', '40,0000000');
        s.definicao = 2;
        const r = await catalogo.criarCatalogo(conf(), cliente(conf()), dados).processar('PRODUTO', 500);
        expect(r).toMatchObject({ ok: true });
        expect(r.mensagem).toMatch(/criado/);
        const p = loja().produtos.find((x) => x.sku === 'SAX-500');
        expect(p).toMatchObject({ attribute_set_id: 9, price: 99.9, weight: 2.5, visibility: 4, status: 1 });
        expect(attr(p, 'correios_height')).toBe('5.5');
        expect(attr(p, 'manufacturer')).toBe(s.vinculos.get('MARCA:7'));
        expect(p.extension_attributes.category_links.map((x) => Number(x.category_id))).toEqual([Number(s.vinculos.get('GRUPO:3')), Number(s.vinculos.get('SUBGRUPO:30'))]);
        expect(s.skus.produto.get(500)).toBe('SAX-500');
        expect(s.fila).toEqual(expect.arrayContaining([['PRECO_PRODUTO', 500], ['ESTOQUE_PRODUTO', 500], ['FOTO_PRODUTO', 500]]));
        expect(chamadas().filter((x) => x.metodo === 'POST' && x.rota === 'products')).toHaveLength(1);
        // segunda vez: PUT pelo SKU gravado, sem preço (o preço vai pela rotina da etapa 4) e sem fila nova
        s.fila.length = 0;
        s.produtos.get(500).descricao_ecommerce = 'Novo nome';
        const r2 = await catalogo.criarCatalogo(conf(), cliente(conf()), dados).processar('PRODUTO', 500);
        expect(r2.mensagem).toMatch(/atualizado/);
        expect(loja().produtos.find((x) => x.sku === 'SAX-500').name).toBe('Novo nome');
        expect(s.fila).toEqual([]);
    });
    test('produto novo sem conjunto de atributos configurado: aguarda o usuário (não usa 4 fixo)', async () => {
        const { s, dados } = saxFalso();
        s.produtos.set(501, produto(501, { num_original: 'SAX-501' }));
        s.filialProduto.set(501, { integrar: 'S' });
        const r = await catalogo.criarCatalogo(conf({ conjuntoAtributos: null }), cliente(conf()), dados).processar('PRODUTO', 501);
        expect(r).toMatchObject({ ok: false, definitivo: true });
        expect(r.mensagem).toMatch(/conjunto de atributos/);
    });
    test('SKU já usado por outro produto da empresa: erro para o usuário, nada gravado na loja', async () => {
        const { s, dados } = saxFalso();
        s.produtos.set(502, produto(502, { num_original: 'REPETIDO' }));
        s.filialProduto.set(502, { integrar: 'S' });
        s.skus.produto.set(999, 'REPETIDO');
        const r = await catalogo.criarCatalogo(conf(), cliente(conf()), dados).processar('PRODUTO', 502);
        expect(r).toMatchObject({ ok: false, definitivo: true });
        expect(chamadas().some((x) => x.metodo !== 'GET')).toBe(false);
    });
    test('produto desmarcado na empresa: nada a enviar', async () => {
        const { s, dados } = saxFalso();
        s.produtos.set(503, produto(503));
        const r = await catalogo.criarCatalogo(conf(), cliente(conf()), dados).processar('PRODUTO', 503);
        expect(r).toMatchObject({ ok: true, nada: true });
    });
});

describe('grade (produto configurável)', () => {
    function grade(s) {
        s.grades.set(40, produto(40, { descricao: 'Camiseta gola V', num_original: 'CAMV', grupo: 3, marca: 7 }));
        s.filialGrade.set(40, { integrar: 'S', ativo_painel: 'S', visibilidade: '4' });
        const vars = [[401, 'Azul', 'P', 'FAB401'], [402, 'Azul', 'M', 'FAB402'], [403, 'Verde', 'GG', ''], [404, 'Preto', 'P', 'FAB404']];
        for (const [c, cor, tam, fab] of vars) {
            s.produtos.set(c, produto(c, { grade: 40, num_original: 'CAMV', num_fabricante: fab, descricao: `Camiseta gola V ${cor} ${tam}`, ativo: c === 404 ? 'N' : 'S' }));
            s.valores.push({ produto: c, carac: 1, valor: cor }, { produto: c, carac: 2, valor: ` TAM: ${tam}` });
        }
    }
    test('variações simples (visibilidade 1, SKU próprio), atributos pelas características, opção que falta criada, pai configurável com opções e filhos', async () => {
        const { s, dados } = saxFalso();
        grade(s);
        const r = await catalogo.criarCatalogo(conf(), cliente(conf()), dados, { atributosGrade: async () => new Map() }).processar('GRADE', 40);
        expect(r).toMatchObject({ ok: true });
        const L = loja();
        const pai = L.produtos.find((x) => x.sku === 'CAMV');
        expect(pai).toMatchObject({ type_id: 'configurable', attribute_set_id: 9, visibility: 4 });
        expect(pai.price).toBeUndefined();
        // SKU da variação: Nº do fabricante; sem ele, Nº original + valores (regra do desktop)
        expect(s.skus.produto.get(401)).toBe('FAB401');
        expect(s.skus.produto.get(403)).toBe('CAMV-Verde-GG');
        expect(s.skus.produto.has(404)).toBe(false); // inativa sem SKU não vai
        const v = L.produtos.find((x) => x.sku === 'FAB401');
        expect(v).toMatchObject({ visibility: 1, type_id: 'simple' });
        expect(attr(v, 'color')).toBe('49');
        expect(attr(v, 'size')).toBe('167');
        // "Verde" e "GG" não existiam na loja: criados
        expect(L.atributos.find((a) => a.attribute_code === 'color').options.some((o) => o.label === 'Verde')).toBe(true);
        expect(L.atributos.find((a) => a.attribute_code === 'size').options.some((o) => o.label === 'GG')).toBe(true);
        expect(L.opcoesConfig.CAMV.map((o) => o.label)).toEqual(['Cor', 'Tamanho']);
        expect(L.opcoesConfig.CAMV[1].values.map((x) => x.value_index)).toEqual(expect.arrayContaining([167, 168]));
        expect(L.filhos.CAMV.sort()).toEqual(['CAMV-Verde-GG', 'FAB401', 'FAB402']);
        expect(s.skus.grade.get(40)).toBe('CAMV');
        expect(s.fila).toEqual(expect.arrayContaining([['FOTO_GRADE', 40], ['PRECO_PRODUTO', 401], ['ESTOQUE_PRODUTO', 403]]));
        // variações com o mesmo nome não colidem na chave de URL
        expect(new Set(L.produtos.filter((x) => x.sku !== 'CAMV' && /^(FAB|CAMV-)/.test(x.sku)).map((x) => attr(x, 'url_key'))).size).toBe(3);
    });
    test('de novo: atualiza sem duplicar; variação desativada sai do pai e fica desativada', async () => {
        const { s, dados } = saxFalso();
        grade(s);
        const c = () => catalogo.criarCatalogo(conf(), cliente(conf()), dados, { atributosGrade: async () => new Map() });
        await c().processar('GRADE', 40);
        s.produtos.get(402).ativo = 'N';
        const r = await c().processar('GRADE', 40);
        expect(r.mensagem).toMatch(/1 inativa\(s\) desligada/);
        const L = loja();
        expect(L.filhos.CAMV).not.toContain('FAB402');
        expect(L.produtos.find((x) => x.sku === 'FAB402').status).toBe(2);
        expect(L.produtos.filter((x) => x.sku === 'CAMV')).toHaveLength(1);
        expect(chamadas().filter((x) => /configurable-products\/CAMV\/options$/.test(x.rota) && x.metodo === 'POST')).toHaveLength(2);
    });
    test('característica sem atributo na loja: erro para o usuário; o de-para da integração escolhe o atributo', async () => {
        const { s, dados } = saxFalso();
        grade(s);
        s.caracs.set(1, 'Estampa');
        const r = await catalogo.criarCatalogo(conf(), cliente(conf()), dados, { atributosGrade: async () => new Map() }).processar('GRADE', 40);
        expect(r).toMatchObject({ ok: false, definitivo: true });
        expect(r.mensagem).toMatch(/"Estampa".*não tem atributo/);
        const r2 = await catalogo.criarCatalogo(conf(), cliente(conf()), dados, { atributosGrade: async () => new Map([[1, 'color']]) }).processar('GRADE', 40);
        expect(r2.ok).toBe(true);
    });
    test('variação na fila de PRODUTO vai com a grade marcada', async () => {
        const { s, dados } = saxFalso();
        grade(s);
        const r = await catalogo.criarCatalogo(conf(), cliente(conf()), dados, { atributosGrade: async () => new Map() }).processar('PRODUTO', 401);
        expect(r.mensagem).toMatch(/variação da grade 40: grade criada/);
    });
});

describe('fotos', () => {
    test('envia só as novas ou alteradas, reposiciona sem reenviar, remove as que saíram; a 1ª é a principal', async () => {
        const { s, dados } = saxFalso();
        s.produtos.set(600, produto(600, { num_original: 'FOT-600' }));
        s.filialProduto.set(600, { integrar: 'S' });
        await catalogo.criarCatalogo(conf(), cliente(conf()), dados).processar('PRODUTO', 600);
        // a loja já tinha uma imagem antiga (enviada pelo desktop): sai na 1ª sincronização
        await fetch(`http://127.0.0.1:${porta}/rest/V1/products/FOT-600/media`, { method: 'POST', headers: { Authorization: `Bearer ${simulador.TOKEN}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ entry: { media_type: 'image', label: 'antiga', position: 1, types: ['image'], content: { base64_encoded_data: png(9).toString('base64'), type: 'image/png', name: 'a.png' } } }) });
        s.fotos.set(600, [{ codigo: 1, seq: 1, descricao: 'Frente', foto: png(1) }, { codigo: 2, seq: 2, descricao: 'Costas', foto: png(2) }]);
        const c = () => catalogo.criarCatalogo(conf(), cliente(conf()), dados);
        let r = await c().processar('FOTO_PRODUTO', 600);
        expect(r.mensagem).toMatch(/2 enviada\(s\), 1 removida/);
        let m = loja().midias['FOT-600'];
        expect(m.map((x) => x.label)).toEqual(['Frente', 'Costas']);
        expect(m[0].types).toEqual(['image', 'small_image', 'thumbnail']);
        // nada mudou: nenhuma chamada de gravação
        const antes = chamadas().length;
        r = await c().processar('FOTO_PRODUTO', 600);
        expect(r.mensagem).toMatch(/2 sem alteração/);
        expect(chamadas().slice(antes).some((x) => x.metodo !== 'GET')).toBe(false);
        // inverte a ordem (reposiciona sem reenviar), troca o conteúdo de uma e tira outra
        s.fotos.set(600, [{ codigo: 2, seq: 1, descricao: 'Costas', foto: png(2) }, { codigo: 3, seq: 2, descricao: 'Detalhe', foto: png(3) }]);
        r = await c().processar('FOTO_PRODUTO', 600);
        expect(r.mensagem).toMatch(/1 enviada\(s\), 1 reposicionada\(s\), 1 removida/);
        m = loja().midias['FOT-600'];
        expect(m.map((x) => x.label).sort()).toEqual(['Costas', 'Detalhe']);
        expect(m.find((x) => x.label === 'Costas').types).toEqual(['image', 'small_image', 'thumbnail']);
    });
    test('foto em arquivo que o servidor não enxerga: erro (nada é removido da loja); envio de fotos desligado: nada', async () => {
        const { s, dados } = saxFalso();
        s.produtos.set(601, produto(601, { num_original: 'FOT-601' }));
        s.skus.produto.set(601, 'FOT-601');
        s.fotos.set(601, [{ codigo: 9, seq: 1, descricao: '', foto: Buffer.from('601-001.jpg', 'latin1') }]);
        const r = await catalogo.criarCatalogo(conf(), cliente(conf()), dados, { lerArquivo: async () => null }).processar('FOTO_PRODUTO', 601);
        expect(r.ok).toBe(false);
        expect(r.mensagem).toMatch(/pasta de fotos/);
        const r2 = await catalogo.criarCatalogo(conf({ enviarFotos: false }), cliente(conf()), dados).processar('FOTO_PRODUTO', 601);
        expect(r2).toMatchObject({ ok: true, nada: true });
        expect(fotos.hashDe(png(1))).toHaveLength(40);
    });
});

describe('fila', () => {
    test('pendências de catálogo deixam de ser "paradas"; só o padronizado continua com o desktop', () => {
        const linha = (objeto) => ({ objeto, resultado: '', conteudo: '', data_cadastro: '2026-11-20 10:00:00' });
        ['MARCA_PRODUTO', 'GRUPO_PRODUTO', 'SUBGRUPO_PRODUTO', 'PRODUTO', 'FOTO_PRODUTO', 'GRADE', 'FOTO_GRADE'].forEach((o) => {
            expect(fila.situacao(linha(o))).toBe('aguardando');
            expect(fila.podeTentar(linha(o))).toBe(true);
        });
        expect(fila.situacao(linha('PADRONIZADO'))).toBe('catalogo');
    });
    test('enviarGrupo do catálogo: cada pendência pelo catálogo da empresa; erro de um não para os outros', async () => {
        const { s, dados } = saxFalso();
        s.produtos.set(700, produto(700, { num_original: 'F-700' }));
        s.filialProduto.set(700, { integrar: 'S' });
        const linhas = [{ id: 1, objeto: 'PRODUTO', id_objeto: 700 }, { id: 2, objeto: 'PRODUTO', id_objeto: 701 }];
        const r = await fila.enviarGrupo(conf(), cliente(conf()), 'PRODUTO', linhas, { dados });
        expect(r.map((x) => x.r.ok)).toEqual([true, true]);
        expect(r[1].r.nada).toBe(true);
    });
});

describe('preço de grade (etapa 4 pendente)', () => {
    test('variação sem linha na tabela usa o preço da grade (grade_tabprecos); com linha própria, vale a dela', async () => {
        const precos = require('../../services/integracao/magento2/precos');
        const ctxs = new Map([[401, { produto: { codigo: 401, indexado: false }, indice: 1, linhas: [] }], [402, { produto: { codigo: 402 }, indice: 1, linhas: [{ TABELA: 1, PRECO: 80 }] }]]);
        await precos.completarComGrade(ctxs, [401, 402], [1], {
            gradesDe: async () => new Map([[401, 40], [402, 40]]),
            contextoGrade: async () => ({ produto: { codigo: 40 }, indice: 1, linhas: [{ TABELA: 1, PRECO: 59.9, PROMOCAO: 0 }] }),
        });
        expect(precos.precoDaTabela(ctxs.get(401), 1).preco).toBe(59.9);
        expect(precos.precoDaTabela(ctxs.get(402), 1).preco).toBe(80);
    });
});
