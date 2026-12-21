/*
 * Xkey Marketplace, etapa 6c — "Buscar canais" pelo SKU (services/integracao/plug4market/canais_busca.js e os handlers
 * buscarCanais/buscarCanaisEmMassa de controllers/integracao/plug4market_catalogo.js), sem banco; a loja é o simulador
 * demo/plug4market_simulado.js em porta aleatória:
 *   mesclar (puro): canal da loja vira o canal de venda ativo de mesmo código (sem o 7), sem repetir, com aviso quando não
 *   há canal no SAX, filtro de canal; Mercado Livre preenche o canal livre do mesmo tipo de listagem ou inclui o canal ativo
 *   desse tipo, sem ligar duas vezes o mesmo anúncio e com aviso quando o canal já tem outro código; grade sem Mercado Livre;
 *   por anúncio: 422 sem SKU, 404 quando a loja não tem o SKU, canais devolvidos sem gravar;
 *   em massa: 422 sem tabela, grava só o que falta e registra a auditoria do registro alterado.
 * Rodar: npx jest test/geral/plug4market_canais_busca.test.js
 */
const regras = [];
const executadas = [];
const responder = (sql, repl) => {
    executadas.push({ sql, repl });
    const r = regras.find(([p]) => p.test(sql));
    if (!r) return [];
    return typeof r[1] === 'function' ? r[1](repl, sql) : r[1];
};
jest.mock('../../databases/sq_principal', () => ({
    transaction: jest.fn(async (fn) => fn('TX')),
    query: jest.fn(async (sql, o = {}) => responder(sql, o.replacements || {})),
}));
jest.mock('../../utils/helper.util', () => ({
    ...jest.requireActual('../../utils/helper.util'),
    verificarPermissao: jest.fn(async () => true),
}));
jest.mock('../../utils/banco_empresa', () => ({
    ...jest.requireActual('../../utils/banco_empresa'), multiEmpresa: () => false, banco: (n) => `teste_${n}`, prefixo: () => 'teste',
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => 77), concluir: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async (req, f) => Number(f) === 1) }));
jest.mock('../../services/integracao/plug4market/log', () => ({ registrar: jest.fn() }));
jest.mock('../../services/integracao/plug4market/configuracao', () => ({
    ...jest.requireActual('../../services/integracao/plug4market/configuracao'),
    configuracao: jest.fn(async (e) => global.CONF_P4M(e)),
}));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const busca = require('../../services/integracao/plug4market/canais_busca');
const ctrl = require('../../controllers/integracao/plug4market_catalogo');
const simulador = require('../../demo/plug4market_simulado');

let sim;
let porta;
beforeAll(async () => { sim = simulador.criar(); porta = await sim.ouvir(0); });
afterAll(async () => { await sim.fechar(); });
global.CONF_P4M = (e) => ({
    id: 10, empresaId: e, ativo: true, processadoPor: 'WEB', urlBase: `http://127.0.0.1:${porta}`, usuario: simulador.USUARIO, senha: simulador.SENHA,
    cnpjEmpresa: simulador.LOJAS[0], tokenWeb: null, validadeTokenWeb: null, tokenDesktop: {}, skuProduto: 'CODIGO', flags: {}, codigos: {},
});

const CADASTRADOS = [
    { id: 1, codigo: 3, descricao: 'Loja Fictícia Shop', ativo: 'S', tipo_listagem: 'NENHUM', tabela_preco_id: 0 },
    { id: 2, codigo: 7, descricao: 'ML Clássico', ativo: 'S', tipo_listagem: 'CLASSICO', tabela_preco_id: 0 },
    { id: 3, codigo: 7, descricao: 'ML Premium', ativo: 'S', tipo_listagem: 'PREMIUM', tabela_preco_id: 9 },
    { id: 4, codigo: 26, descricao: 'Canal inativo', ativo: 'N', tipo_listagem: 'NENHUM', tabela_preco_id: 0 },
];
const produtoLoja = (sku, campos) => {
    const lista = sim.estado().dados.produtos;
    const i = lista.findIndex((p) => p.sku === sku);
    if (i >= 0) lista.splice(i, 1);
    lista.push({ sku, productId: sku, price: 10, stock: 1, crossDockingDays: 0, salesChannels: [], mercadoLivreAds: [], ...campos });
};
function resposta() {
    const r = { statusCode: 200, corpo: null };
    r.status = (c) => { r.statusCode = c; return r; };
    r.json = (c) => { r.corpo = c; return r; };
    return r;
}
function base() {
    regras.length = 0;
    executadas.length = 0;
    regras.push(
        [/FROM teste_principal\.integracao_plug4market i/, [{ empresa: 1, integracao_id: 10, ativo: 1, web: 1, tabela: 5, nome: 'Loja Fictícia' }]],
        [/FROM teste_principal\.canais_vendas_plug4market ORDER BY/, CADASTRADOS],
        [/FROM teste_publico\.tab_precos/, (r) => (r.lista || []).filter((c) => [5, 9].includes(c)).map((c) => ({ codigo: c, descricao: `Tabela ${c}` }))],
        [/FROM teste_publico\.cad_prod WHERE CODIGO = :id/, (r) => (r.id === 100 ? [{ codigo: 100, descricao: 'Camiseta', descricao_ecommerce: '', ativo: 'S', grade: 0 }] : [])],
    );
}

describe('mesclar', () => {
    const loja = (canais, ml = []) => busca.daLoja({ salesChannels: canais, mercadoLivreAds: ml });

    test('daLoja aceita códigos em número, texto ou objeto e tipos de listagem do Mercado Livre', () => {
        const l = busca.daLoja({ salesChannels: [3, '26', { id: 21 }, 3, 0, 'x'], mercadoLivreAds: [{ id: 'MLB1', listingTypeId: 'gold_special' }, { id: 'MLB2', listingTypeId: 'gold_pro' }, { id: '' }] });
        expect(l.canais).toEqual([3, 26, 21]);
        expect(l.anunciosML).toEqual([{ id: 'MLB1', listagem: 'CLASSICO' }, { id: 'MLB2', listagem: 'PREMIUM' }]);
    });

    test('canal da loja vira o canal ativo de mesmo código (sem o 7), sem repetir, com aviso sem canal no MaestriaTech', () => {
        const r = busca.mesclar({ canaisAtuais: [], loja: loja([3, 7, 26, 99]), cadastrados: CADASTRADOS, tabela: 5 });
        expect(r.canais).toEqual([{ id: null, canal_id: 1, tabela_preco_id: 5, anuncio_ml: '' }]);
        expect(r.incluidos).toEqual(['Loja Fictícia Shop']);
        expect(r.avisos).toHaveLength(2); // 26 inativo e 99 sem cadastro
        const de_novo = busca.mesclar({ canaisAtuais: r.canais.map((c) => ({ ...c, id: 50 })), loja: loja([3]), cadastrados: CADASTRADOS, tabela: 5 });
        expect(de_novo.alterado).toBe(false);
    });

    test('filtro de canal: só o código pedido; com outro filtro o Mercado Livre não entra', () => {
        const r = busca.mesclar({ canaisAtuais: [], loja: loja([3], [{ id: 'MLB1', listingTypeId: 'gold_special' }]), cadastrados: CADASTRADOS, tabela: 5, filtro: 3 });
        expect(r.canais.map((c) => c.canal_id)).toEqual([1]);
        const so7 = busca.mesclar({ canaisAtuais: [], loja: loja([3], [{ id: 'MLB1', listingTypeId: 'gold_special' }]), cadastrados: CADASTRADOS, tabela: 5, filtro: 7 });
        expect(so7.canais).toEqual([{ id: null, canal_id: 2, tabela_preco_id: 5, anuncio_ml: 'MLB1' }]);
    });

    test('Mercado Livre: preenche o canal livre do mesmo tipo, inclui o do outro tipo, não liga duas vezes', () => {
        const atuais = [{ id: 40, canal_id: 2, tabela_preco_id: 5, anuncio_ml: '' }];
        const ml = [{ id: 'MLB1', listingTypeId: 'gold_special' }, { id: 'MLB2', listingTypeId: 'gold_pro' }];
        const r = busca.mesclar({ canaisAtuais: atuais, loja: loja([], ml), cadastrados: CADASTRADOS, tabela: 0 });
        expect(r.canais).toEqual([
            { id: 40, canal_id: 2, tabela_preco_id: 5, anuncio_ml: 'MLB1' },
            { id: null, canal_id: 3, tabela_preco_id: 9, anuncio_ml: 'MLB2' }, // sem tabela escolhida: a do canal
        ]);
        expect(r.atualizados).toEqual(['ML Clássico: anúncio MLB1']);
        const outra = busca.mesclar({ canaisAtuais: r.canais.map((c, i) => ({ ...c, id: c.id || 41 + i })), loja: loja([], [...ml, { id: 'MLB3', listingTypeId: 'gold_pro' }]), cadastrados: CADASTRADOS, tabela: 5 });
        expect(outra.alterado).toBe(false);
        expect(outra.avisos[0]).toMatch(/MLB3.*ML Premium já está no anúncio com o código MLB2/);
    });

    test('grade (sem Mercado Livre) ignora os anúncios do Mercado Livre', () => {
        const r = busca.mesclar({ canaisAtuais: [], loja: loja([], [{ id: 'MLB1', listingTypeId: 'gold_special' }]), cadastrados: CADASTRADOS, tabela: 5, ml: false });
        expect(r.alterado).toBe(false);
    });
});

describe('buscar canais de um anúncio', () => {
    beforeEach(base);
    const req = (corpo, tipo = 'produto') => ({ params: { tipo, id: '100' }, body: corpo, userId: 1 });

    test('403 sem permissão de gravar', async () => {
        helper.verificarPermissao.mockResolvedValue(false);
        const res = resposta();
        await ctrl.buscarCanais(req({ empresa_id: 1, sku: 'X' }), res);
        helper.verificarPermissao.mockResolvedValue(true);
        expect(res.statusCode).toBe(403);
        expect(res.corpo.message).toMatch(/1014 - Parâmetros das integrações/);
    });

    test('422 sem SKU e 404 quando a loja não tem o SKU', async () => {
        let res = resposta();
        await ctrl.buscarCanais(req({ empresa_id: 1, sku: '' }), res);
        expect(res.statusCode).toBe(422);
        res = resposta();
        await ctrl.buscarCanais(req({ empresa_id: 1, sku: 'NAO-EXISTE-6C' }), res);
        expect(res.statusCode).toBe(404);
        expect(res.corpo.message).toMatch(/NAO-EXISTE-6C não foi encontrado/);
    });

    test('devolve os canais da tela com os da loja, sem gravar', async () => {
        produtoLoja('CAM-6C', { salesChannels: [{ id: 3 }], mercadoLivreAds: [{ id: 'MLB77', listingTypeId: 'gold_special' }] });
        const res = resposta();
        await ctrl.buscarCanais(req({ empresa_id: 1, sku: 'CAM-6C', canais: [{ id: 40, canal_id: 2, tabela_preco_id: 5, anuncio_ml: '' }] }), res);
        expect(res.statusCode).toBe(200);
        expect(res.corpo.alterado).toBe(true);
        expect(res.corpo.canais).toEqual([
            expect.objectContaining({ id: 40, canal_id: 2, canal_nome: 'ML Clássico', anuncio_ml: 'MLB77', tabela_preco_nome: 'Tabela 5' }),
            expect.objectContaining({ id: null, canal_id: 1, canal_nome: 'Loja Fictícia Shop', tabela_preco_id: 5 }), // tabela padrão da integração
        ]);
        expect(executadas.some((e) => /INSERT INTO|UPDATE /.test(e.sql))).toBe(false);
    });

    test('nada novo: mensagem de anúncios atualizados', async () => {
        produtoLoja('CAM-6C2', { salesChannels: [3] });
        const res = resposta();
        await ctrl.buscarCanais(req({ empresa_id: 1, sku: 'CAM-6C2', canais: [{ id: 41, canal_id: 1, tabela_preco_id: 5 }] }), res);
        expect(res.corpo.alterado).toBe(false);
        expect(res.corpo.message).toMatch(/Nenhuma alteração/);
    });
});

describe('buscar canais em massa', () => {
    beforeEach(() => { base(); auditoria.registrar.mockClear(); });
    const req = (corpo) => ({ params: { id: '1' }, body: corpo, userId: 1 });

    test('422 sem tabela de preços ou com canal inexistente', async () => {
        const res = resposta();
        await ctrl.buscarCanaisEmMassa(req({ canal_id: 999 }), res);
        expect(res.statusCode).toBe(422);
        expect(res.corpo.erros).toHaveLength(2);
    });

    test('grava só os canais que faltam e registra a auditoria do registro alterado', async () => {
        produtoLoja('M6C-1', { salesChannels: [3], mercadoLivreAds: [{ id: 'MLB91', listingTypeId: 'gold_pro' }] });
        produtoLoja('M6C-2', { salesChannels: [3] });
        regras.unshift(
            [/FROM teste_publico\.produto_plug4market_anuncio\s+WHERE EMPRESA_ID = :empresa AND TRIM/, [{ id: 31, registro: 100, sku: 'M6C-1' }, { id: 32, registro: 100, sku: 'M6C-2' }, { id: 33, registro: 100, sku: 'M6C-FORA' }]],
            [/FROM teste_publico\.produto_plug4market_canais WHERE ANUNCIO_ID = :anuncioId ORDER BY ID/, (r) => (r.anuncioId === 32 ? [{ id: 60, canal_id: 1, tabela_preco_id: 5, anuncio_ml: '' }] : [])],
        );
        const res = resposta();
        await ctrl.buscarCanaisEmMassa(req({ tabela_preco_id: 9 }), res);
        expect(res.statusCode).toBe(200);
        expect(res.corpo).toMatchObject({ total: 3, consultados: 3, anuncios_alterados: 1, canais_incluidos: 2, anuncios_ml: 1, nao_encontrados: ['M6C-FORA'] });
        const ins = executadas.filter((e) => /INSERT INTO teste_publico\.produto_plug4market_canais/.test(e.sql)).map((e) => e.repl);
        expect(ins).toEqual([
            expect.objectContaining({ anuncioId: 31, canal: 1, tabela: 9, ml: null }),
            expect.objectContaining({ anuncioId: 31, canal: 3, tabela: 9, ml: 'MLB91' }),
        ]);
        expect(auditoria.registrar).toHaveBeenCalledTimes(1);
        expect(auditoria.registrar.mock.calls[0][1]).toMatchObject({ tabela: 'cad_prod', registroId: 100, descricao: 'Camiseta: canais buscados na MaestriaTech Marketplace' });
    });

    test('acima de 20 anúncios: 202, segundo plano e aviso no sino ao terminar (sem rodar duas vezes)', async () => {
        const notificacao = require('../../utils/notificacao');
        const lista = Array.from({ length: 21 }, (_, i) => ({ id: 200 + i, registro: 100, sku: `SEM-LOJA-${i}` }));
        regras.unshift([/FROM teste_publico\.produto_plug4market_anuncio\s+WHERE EMPRESA_ID = :empresa AND TRIM/, lista]);
        const res = resposta();
        await ctrl.buscarCanaisEmMassa(req({ tabela_preco_id: 5 }), res);
        expect(res.statusCode).toBe(202);
        expect(res.corpo).toMatchObject({ total: 21, notificacao_id: 77, segundo_plano: true });
        expect(notificacao.criar.mock.calls[0][1]).toMatchObject({ situacao: 'P', link: 'param/integracoes/xkey-marketplace/1' });
        const outra = resposta();
        await ctrl.buscarCanaisEmMassa(req({ tabela_preco_id: 5 }), outra);
        expect(outra.statusCode).toBe(409);
        for (let i = 0; i < 100 && !notificacao.concluir.mock.calls.length; i += 1) await new Promise((r) => setTimeout(r, 20));
        expect(notificacao.concluir.mock.calls[0][1].mensagem).toMatch(/21 anúncio\(s\) consultado\(s\)[\s\S]*SKU não encontrado na Xkey Marketplace \(21\)/);
    });
});
