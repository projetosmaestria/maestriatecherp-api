/*
 * AnyMarket — etapa 1 (sem banco; a AnyMarket é o simulador demo/anymarket_simulado.js em porta aleatória de 127.0.0.1):
 * conversão do pedido (datas, rateio do desconto, frete fora do total, situação, tipo de anúncio e vendedor,
 * intermediador, transportadora, cliente, parcelas), cliente HTTP (headers, 429, chamadas só locais), estoque (lotes,
 * código por SKU/PARTNER_ID, negativo vira 0, SKU recusado isolado), preço (promoção válida, SKU por merge-patch, anúncios,
 * pelo custo), fila (catálogo enviado desde a etapa 2; objeto desconhecido parado), retorno (nota INVOICED, sem voltar atrás, cancelamento, pendência na
 * transação do cancelamento), vínculos (validação) e as rotas (permissões, 422, auditoria).
 * Rodar: npx jest test/geral/anymarket.test.js
 */
const regras = [];
const executadas = [];
const responder = (sql, o = {}) => {
    executadas.push({ sql, repl: o.replacements || {}, transaction: o.transaction });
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
}));
jest.mock('../../utils/helper.util', () => ({
    ...jest.requireActual('../../utils/helper.util'),
    verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async (req, f) => Number(f) === 1), permitidas: jest.fn(async () => [1]) }));
jest.mock('../../services/integracao/anymarket/log', () => ({ registrar: jest.fn() }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => 1) }));
jest.mock('../../models/parametro/empresa', () => ({ findOne: jest.fn(async () => ({ codigo: 1 })) }));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const conversao = require('../../services/integracao/anymarket/conversao');
const http = require('../../services/integracao/anymarket/cliente_http');
const configuracao = require('../../services/integracao/anymarket/configuracao');
const estoque = require('../../services/integracao/anymarket/estoque');
const precos = require('../../services/integracao/anymarket/precos');
const fila = require('../../services/integracao/anymarket/fila');
const retorno = require('../../services/integracao/anymarket/retorno');
const vinculos = require('../../services/integracao/anymarket/vinculos');
const pedidos = require('../../services/integracao/anymarket/pedidos');
const extensoes = require('../../services/precos/extensoes');
const ctlFila = require('../../controllers/integracao/anymarket_fila');
const ctlConf = require('../../controllers/integracao/anymarket');
const simulador = require('../../demo/anymarket_simulado');

let sim;
let porta;
beforeAll(async () => { sim = simulador.criar(); porta = await sim.ouvir(0); });
afterAll(async () => { await sim.fechar(); });

const conf = (extra = {}) => ({
    id: 10, empresaId: 1, ativo: true, processadoPor: 'WEB', urlBase: `http://127.0.0.1:${porta}/v2`, token: simulador.TOKEN, tipoAutenticacao: 'TOKEN',
    calculoEstoque: 'ESTOQUE_ATUAL', formulaEstoque: '', produtoEstoquePor: 'SKU', integrarEstoque: true, integrarPreco: true, tabelaPrecoProduto: 1,
    setores: [1], enviadoAoFaturar: false, vendedores: [], ...extra,
});
const cliente = (c) => http.criarCliente(c, { esperar: jest.fn(), pausaMs: 0 });
const estado = () => sim.estado().dados;
const chamadas = () => sim.estado().chamadas;
const simular = async (rota, corpo) => (await fetch(`http://127.0.0.1:${porta}/_simulador/${rota}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) })).json();
const pedir = (fn, req) => new Promise((ok) => {
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(d) { ok({ status: this.statusCode, corpo: d }); return this; } };
    Promise.resolve(fn({ userId: 7, headers: {}, params: {}, query: {}, body: {}, ...req }, res));
});

beforeEach(async () => {
    jest.clearAllMocks();
    regras.length = 0;
    executadas.length = 0;
    helper.verificarPermissao.mockImplementation(async () => true);
    await simular('reiniciar');
});

describe('Conversão do pedido', () => {
    test('datas: ISO com fuso vira horário de Brasília; sem fuso vale como Brasília; retorno com -03:00', () => {
        expect(conversao.dataBrasilia('2026-12-19T13:00:00Z')).toBe('2026-12-19 10:00:00');
        expect(conversao.dataBrasilia('2026-12-19T10:00:00-03:00')).toBe('2026-12-19 10:00:00');
        expect(conversao.dataBrasilia('2026-12-19T10:00:00')).toBe('2026-12-19 10:00:00');
        expect(conversao.dataBrasilia('x')).toBeNull();
        expect(conversao.isoBrasilia('2026-12-19 08:30:00')).toBe('2026-12-19T08:30:00-03:00');
    });

    test('rateio: proporcional, sobra no último com base; desconto do cabeçalho rateado pelo líquido (decisão 9)', () => {
        expect(conversao.ratear(10, [1, 1, 1])).toEqual([3.33, 3.33, 3.34]);
        expect(conversao.ratear(5, [0, 0])).toEqual([0, 5]);
        const p = { discount: 30, items: [
            { sku: { partnerId: 'A' }, amount: 1, unit: 100, gross: 100, discount: 10 },
            { sku: { partnerId: 'B' }, amount: 2, unit: 50, gross: 100, discount: 0 },
        ] };
        const it = conversao.itens(p);
        // Diferença de 20 rateada pelo líquido (90 e 100)
        expect(it.map((i) => i.desconto)).toEqual([19.47, 10.53]);
        expect(it.reduce((s, i) => s + i.desconto, 0)).toBeCloseTo(30, 2);
    });

    test('totais: frete fora do total quando o vendedor não preenche o frete', () => {
        const p = { freight: 20, sellerFreight: 8, total: 120, items: [{ amount: 1, unit: 100, gross: 100 }] };
        expect(conversao.totais(p)).toMatchObject({ frete: 20, total: 120, frete_fora: 0, frete_vendedor: 8 });
        expect(conversao.totais(p, { preencherFrete: false })).toMatchObject({ frete: 0, total: 100, frete_fora: 20 });
        expect(conversao.observacao({ id: 7, marketPlace: 'SHOPEE' }, { freteFora: 20 })).toMatch(/^Valor de Frete do Pedido: 20,00\n/);
    });

    test('situação: pago → AI (ou EA como orçamento), pendente → EA, Full só com a opção, demais não entram', () => {
        const c = { importarPagos: true, importarPendentes: true, pagosComo: 'PEDIDO', importarFulfillment: false };
        expect(conversao.situacaoSax({ status: 'PAID_WAITING_SHIP' }, c)).toBe('AI');
        expect(conversao.situacaoSax({ status: 'PAID_WAITING_SHIP' }, { ...c, pagosComo: 'ORCAMENTO' })).toBe('EA');
        expect(conversao.situacaoSax({ status: 'PENDING' }, c)).toBe('EA');
        expect(conversao.situacaoSax({ status: 'PENDING' }, { ...c, importarPendentes: false })).toBeNull();
        expect(conversao.situacaoSax({ status: 'INVOICED', fulfillment: true }, c)).toBeNull();
        expect(conversao.situacaoSax({ status: 'INVOICED', fulfillment: true }, { ...c, importarFulfillment: true })).toBe('AI');
        expect(conversao.situacaoSax({ status: 'INVOICED' }, { ...c, importarFulfillment: true })).toBeNull();
        expect(conversao.situacaoSax({ status: 'CANCELED' }, c)).toBeNull();
    });

    test('tipo de anúncio e vendedor: Premium/Clássico só no Mercado Livre; sem o tipo exato vale o "Todos"', () => {
        expect(conversao.tipoAnuncio({ marketPlace: 'MERCADO_LIVRE', items: [{ listingType: 'gold_pro' }] })).toBe('MERCADOLIVRE_PREMIUM');
        expect(conversao.tipoAnuncio({ marketPlace: 'MERCADO_LIVRE', items: [{ listingType: 'gold_special' }] })).toBe('MERCADOLIVRE_CLASSICO');
        expect(conversao.tipoAnuncio({ marketPlace: 'SHOPEE', items: [{ listingType: 'gold_pro' }] })).toBe('TODOS');
        const lista = [
            { vendedor: 5, marketplace: 'MERCADO_LIVRE', tipoAnuncio: 'MERCADOLIVRE_PREMIUM' },
            { vendedor: 6, marketplace: 'MERCADO_LIVRE', tipoAnuncio: 'TODOS' },
            { vendedor: 7, marketplace: 'SHOPEE', tipoAnuncio: 'TODOS' },
        ];
        expect(conversao.escolherVendedor(lista, 'MERCADO_LIVRE', 'MERCADOLIVRE_PREMIUM').vendedor).toBe(5);
        expect(conversao.escolherVendedor(lista, 'MERCADO_LIVRE', 'MERCADOLIVRE_CLASSICO').vendedor).toBe(6);
        expect(conversao.escolherVendedor(lista, 'SHOPEE', 'TODOS').vendedor).toBe(7);
        expect(conversao.escolherVendedor(lista, 'MAGAZINE_LUIZA', 'TODOS')).toBeNull();
    });

    test('intermediador na ordem marketPlace, marketPlaceId, conta; transportadora sem UNKNOWN', () => {
        expect(conversao.candidatosIntermediador({ marketPlace: 'SHOPEE', marketPlaceId: 'X1', accountName: 'loja' })).toEqual(['SHOPEE', 'X1', 'loja']);
        expect(conversao.codigosTransportadora({ items: [{ shippings: [{ shippingCarrierNormalized: 'UNKNOWN', shippingtype: 'Normal' }] }] })).toEqual(['Normal']);
    });

    test('cliente: e-mail mascarado do marketplace fica de fora; PJ com IE; número padrão S/N; parcelas com a menor primeiro', () => {
        const p = simulador.montarPedido(2, { cnpj: '11222333000181' });
        const d = conversao.dadosCliente(p, '11222333000181', {});
        expect(d.email).toBe('');
        expect(d.tipo).toBe('J');
        expect(d.inscricao).toBe('ISENTO');
        expect(conversao.endereco({ street: 'Rua A', zipCode: '01310100', state: 'sp' })).toMatchObject({ numero: 'S/N', cep: '01310-100', estado: 'SP' });
        const pc = conversao.parcelas({ payments: [{ installments: 3 }] }, 100, { todas: true, hoje: '2026-12-20' });
        expect(pc.map((x) => x.valor)).toEqual([33.34, 33.33, 33.33]);
        expect(conversao.parcelas({ payments: [{ installments: 3 }] }, 100, { hoje: '2026-12-20', diasPrimeira: 10 })).toEqual([{ parcela: 1, valor: 100, vencimento: '2026-12-30' }]);
    });

    test('códigos do item conforme "produto do pedido por"', () => {
        const it = { partner_id: 'P1', sku_id: '91', produto_id: '81' };
        expect(pedidos.codigosDoItem(it, 'SKU')).toEqual([{ codigo: 'P1', tipo: 'SKU' }, { codigo: '91', tipo: 'ID' }]);
        expect(pedidos.codigosDoItem(it, 'PARTNER_ID')[0]).toEqual({ codigo: '91', tipo: 'ID' });
    });
});

describe('Cliente HTTP', () => {
    test('manda gumgaToken e platform; 429 espera e repete; endereço de fora só com ANYMARKET_LIBERADO', async () => {
        await simular('config', { falhar429: 1 });
        const esperar = jest.fn();
        const c = http.criarCliente(conf(), { esperar, pausaMs: 0 });
        const r = await c.chamar('GET', 'orders', { query: { limit: 1 } });
        expect(r.page.totalElements).toBe(0);
        expect(esperar).toHaveBeenCalledWith(1000);
        expect(chamadas().every((x) => x.platform === 'SAXWEB')).toBe(true);
        expect(http.chamadaPermitida('https://api.anymarket.com.br/v2', {})).toBe(false);
        expect(http.chamadaPermitida('https://api.anymarket.com.br/v2', { ANYMARKET_LIBERADO: 'S' })).toBe(true);
        const errado = http.criarCliente(conf({ token: 'outro' }), { esperar, pausaMs: 0 });
        await expect(errado.chamar('GET', 'orders')).rejects.toMatchObject({ status: 401 });
    });

    test('configuração: marcações ↔ fórmula; token cifrado só com a chave e lido de volta', () => {
        const f = configuracao.formulaDasMarcacoes(['pedido_venda', 'estoque_geral']);
        expect(f).toBe('+funEstoqueGeral-funProdVenda');
        expect(configuracao.marcacoesDaFormula(f)).toEqual(['estoque_geral', 'pedido_venda']);
        const env = { ANYMARKET_CHAVE_CRIPTOGRAFIA: 'a'.repeat(64) };
        const cifrado = configuracao.cifrarCredenciais(1, { token: 'segredo' }, env);
        expect(cifrado).not.toMatch(/segredo/);
        expect(configuracao.decifrarCredenciais(1, cifrado, env)).toEqual({ token: 'segredo' });
        expect(() => configuracao.decifrarCredenciais(2, cifrado, env)).toThrow();
        const m = configuracao.montar({ EMPRESA_ID: 1, ATIVO: 'S', TOKEN: 'do-desktop', CREDENCIAIS_WEB: null });
        expect(m).toMatchObject({ token: 'do-desktop', tokenDoDesktop: true, urlBase: 'https://api.anymarket.com.br/v2' });
        expect(configuracao.paraTela(m, null)).not.toHaveProperty('token');
    });
});

describe('Estoque', () => {
    const ligados = (extra = {}) => new Map([
        [101, { skus: ['AM-101'], ids: [], prazo: 3, controle: 'SKU', grade: 0, gradeIds: [] }],
        [102, { skus: [], ids: ['77'], prazo: 0, controle: 'SKU', grade: 0, gradeIds: [] }],
        ...Object.entries(extra).map(([k, v]) => [Number(k), v]),
    ]);

    test('soma os setores, negativo vira 0, manda custo e prazo; produto sem marca = nada a enviar', async () => {
        const estoqueReal = jest.fn(async (p, s) => (p === 101 ? (s === 1 ? 3 : 2) : -4));
        const r = await estoque.enviar(conf(), cliente(conf()), [101, 102, 103], { setores: [1, 2], ligados: ligados(), estoqueReal, custos: new Map([[101, 12.5], [102, 3]]) });
        expect(estado().estoque['AM-101']).toEqual({ quantity: 5, cost: 12.5, additionalTime: 3 });
        expect(estado().estoque['77'].quantity).toBe(0);
        expect(r.get(103)).toMatchObject({ ok: true, nada: true });
        expect(estoqueReal).toHaveBeenCalledWith(101, 1, 1, 'S', 'funEstoqueAtual');
        expect(chamadas().filter((c) => c.rota === 'stocks')).toHaveLength(1);
    });

    test('"por PARTNER_ID" manda o código do produto do MaestriaTech', async () => {
        await estoque.enviar(conf({ produtoEstoquePor: 'PARTNER_ID' }), cliente(conf()), [101], { ligados: ligados(), estoqueReal: async () => 1, custos: new Map() });
        expect(estado().estoque['101'].quantity).toBe(1);
    });

    test('SKU recusado no lote: os demais vão um a um e só ele fica com erro definitivo', async () => {
        const r = await estoque.enviar(conf(), cliente(conf()), [101, 104], {
            ligados: ligados({ 104: { skus: ['AM-990001'], ids: [], prazo: 0, controle: 'SKU', grade: 0, gradeIds: [] } }), estoqueReal: async () => 2, custos: new Map(),
        });
        expect(r.get(101)).toMatchObject({ ok: true });
        expect(r.get(104)).toMatchObject({ ok: false, definitivo: true });
        expect(estado().estoque['AM-101'].quantity).toBe(2);
    });

    test('sem setor ou com a fórmula customizada vazia: erro de configuração (não zera a AnyMarket)', async () => {
        await expect(estoque.enviar(conf({ setores: [] }), cliente(conf()), [101], { ligados: ligados() })).rejects.toMatchObject({ configuracao: true });
        await expect(estoque.enviar(conf({ calculoEstoque: 'ESTOQUE_CUSTOMIZADO' }), cliente(conf()), [101], { ligados: ligados() })).rejects.toMatchObject({ configuracao: true });
        expect(chamadas()).toHaveLength(0);
    });
});

describe('Preço', () => {
    const ctx = (linha) => ({ produto: { codigo: 101, custo: 10, indexado: false }, indice: 0, linhas: [{ TABELA: 1, PRECO: 50, PROMOCAO: 0, PROMOCIONAL_MARCADO: 'N', VALID_PROM: null, ...linha }] });
    const contexto = (linha = {}) => async () => new Map([[101, ctx(linha)]]);

    test('promoção só marcada, menor que o preço e na validade (o desktop mandava a vencida)', () => {
        expect(precos.montar(ctx({ PROMOCAO: 45, PROMOCIONAL_MARCADO: 'S', VALID_PROM: '2026-12-31' }), 1, { hoje: '2026-12-20' })).toMatchObject({ de: 50, por: 45 });
        expect(precos.montar(ctx({ PROMOCAO: 45, PROMOCIONAL_MARCADO: 'S', VALID_PROM: '2026-12-01' }), 1, { hoje: '2026-12-20' })).toMatchObject({ de: 50, por: 50 });
        expect(precos.montar(ctx({ PROMOCAO: 55, PROMOCIONAL_MARCADO: 'S' }), 1).por).toBe(50);
        expect(precos.montar(ctx({ PRECO: 0 }), 1).problema).toMatch(/zerado/);
    });

    test('SKU: PATCH merge-patch no produto/sku (variação: id da grade + id do SKU; simples: achado pelo partnerId); fora da AnyMarket é definitivo; pelo custo não envia', async () => {
        const variacao = new Map([[101, { skus: ['555'], ids: ['444'], prazo: 0, controle: 'SKU', grade: 7, gradeIds: ['333'] }]]);
        const r = await precos.enviar(conf(), cliente(conf()), [101], { ligados: variacao, contexto: contexto({ PROMOCAO: 40, PROMOCIONAL_MARCADO: 'S' }) });
        expect(r.get(101)).toMatchObject({ ok: true });
        expect(estado().skus['333/444']).toEqual({ price: 50, sellPrice: 40 });
        expect(chamadas()[0]).toMatchObject({ metodo: 'PATCH', tipo: 'application/merge-patch+json' });
        // Produto simples: procurado pelo partnerId do SKU (o código SKU gravado ou o código do produto)
        const c = cliente(conf());
        const marca = await c.chamar('POST', 'brands', { corpo: { name: 'Marca fictícia' } });
        const categoria = await c.chamar('POST', 'categories', { corpo: { name: 'Categoria fictícia' } });
        const produto = await c.chamar('POST', 'products', { corpo: { title: 'Produto fictício', description: 'x', category: { id: categoria.id }, brand: { id: marca.id }, skus: [{ title: 'Produto fictício', partnerId: '101', amount: 0, price: 10 }] } });
        const simples = await precos.enviar(conf(), cliente(conf()), [101], { ligados: new Map([[101, { skus: [], ids: [], prazo: 0, controle: 'SKU', grade: 0, gradeIds: [] }]]), contexto: contexto() });
        expect(simples.get(101)).toMatchObject({ ok: true });
        expect(estado().produtos.find((p) => p.id === produto.id).skus[0]).toMatchObject({ price: 50, sellPrice: 50 });
        const sem = await precos.enviar(conf(), cliente(conf()), [101], { ligados: new Map([[101, { skus: ['555'], ids: [], prazo: 0, controle: 'SKU', grade: 0, gradeIds: [] }]]), contexto: contexto() });
        expect(sem.get(101)).toMatchObject({ ok: false, definitivo: true });
        expect(sem.get(101).mensagem).toMatch(/não está na AnyMarket/);
        const custo = await precos.enviar(conf(), cliente(conf()), [101], { ligados: new Map([[101, { skus: ['555'], ids: ['444'], controle: 'COST', gradeIds: [] }]]), contexto: contexto() });
        expect(custo.get(101)).toMatchObject({ ok: true, nada: true });
    });

    test('SKU_MARKETPLACE: preço em todos os anúncios do SKU; sem anúncio = nada a enviar', async () => {
        const lig = new Map([[101, { skus: ['AM-101'], ids: [], prazo: 0, controle: 'SKU_MARKETPLACE', grade: 0, gradeIds: [] }]]);
        expect((await precos.enviar(conf(), cliente(conf()), [101], { ligados: lig, contexto: contexto() })).get(101)).toMatchObject({ nada: true });
        await simular('anuncio', { partnerId: 'AM-101', marketPlace: 'SHOPEE', price: 10 });
        await simular('anuncio', { partnerId: 'AM-101', marketPlace: 'MERCADO_LIVRE', price: 10 });
        const r = await precos.enviar(conf(), cliente(conf()), [101], { ligados: lig, contexto: contexto() });
        expect(r.get(101).mensagem).toMatch(/2 anúncio/);
        expect(estado().anuncios.every((a) => a.price === 50 && a.discountPrice === 50)).toBe(true);
    });

    test('sem tabela na integração: erro de configuração', async () => {
        await expect(precos.enviar(conf({ tabelaPrecoProduto: null }), cliente(conf()), [101], { ligados: new Map() })).rejects.toMatchObject({ configuracao: true });
    });
});

describe('Fila', () => {
    const linha = (extra = {}) => ({ id: 1, objeto: 'ESTOQUE_PRODUTO', id_objeto: 76, empresa: 1, data_cadastro: '2026-12-20 10:00:00', resultado: '', conteudo: '', ...extra });
    test('catálogo enviado pela web (etapa 2); objeto desconhecido fica parado; tentativas como na Loja Integrada', () => {
        expect(fila.situacao(linha({ objeto: 'PRODUTO' }))).toBe('aguardando');
        expect(fila.podeTentar(linha({ objeto: 'GRADE' }))).toBe(true);
        expect(fila.situacao(linha({ objeto: 'FOTO_PADRONIZADO' }))).toBe('nao_enviado');
        expect(fila.paraTela(linha({ objeto: 'FOTO_PADRONIZADO' })).situacao_nome).toMatch(/Não enviado pela integração/);
        expect(fila.podeTentar(linha({ objeto: 'FOTO_PADRONIZADO' }), { manual: true })).toBe(false);
        expect(fila.PRIORIDADES).toMatchObject({ SETOR_ESTOQUE: 0, MARCA_PRODUTO: 5, CATEGORIA_PRODUTO: 6, GRUPO_PRODUTO: 7, SUBGRUPO_PRODUTO: 8, PRODUTO: 9, FOTO_PRODUTO: 13, GRADE: 14, FOTO_GRADE: 15 });
        expect(fila.situacao(linha({ objeto: 'XML_NOTA_FISCAL' }))).toBe('aguardando');
        expect(fila.situacao(linha({ resultado: 'x', conteudo: JSON.stringify({ cadastro: '2026-12-20 10:00:00', tentativas: 5 }) }))).toBe('esgotada');
        // Erro definitivo renovado pelo SAX (ex.: "Enviar agora" depois de ligar o produto): tenta já, sem a espera
        const renovada = linha({ resultado: 'x', data_cadastro: '2026-12-20 10:05:00', data_integracao: '2026-12-20 10:01:00', conteudo: JSON.stringify({ cadastro: '2026-12-20 10:00:00', tentativas: 5, definitivo: true }) });
        expect(fila.situacao(renovada)).toBe('com_erro');
        expect(fila.podeTentar(renovada, { agora: Date.parse('2026-12-20T10:06:00') })).toBe(true);
        expect(fila.podeTentar(linha({ resultado: 'x', data_integracao: '2026-12-20 10:01:00', conteudo: JSON.stringify({ cadastro: '2026-12-20 10:00:00', tentativas: 1 }) }), { agora: Date.parse('2026-12-20T10:02:00') })).toBe(false);
        expect(fila.PRIORIDADES).toMatchObject({ PRECO_PRODUTO: 11, ESTOQUE_PRODUTO: 12, STATUS_PEDIDO: 17, XML_NOTA_FISCAL: 18, NOTA_FISCAL: 19, RASTREIO_TRANSPORTADORA: 20 });
    });
    test('estoque desligado: a pendência sai como nada a enviar', async () => {
        const r = await fila.enviarGrupo(conf({ integrarEstoque: false }), cliente(conf()), 'ESTOQUE_PRODUTO', [linha()]);
        expect(r[0].r).toMatchObject({ ok: true, nada: true });
    });
});

describe('Retorno', () => {
    const nota = (extra = {}) => ({ codigo: 900, pedido: 501, numero: 1234, serie: '1', chave: '4'.repeat(44), situacao_nfe: 'A', cancelada: 'N', transportadora: 0,
        emissao: '2026-12-20 10:00:00', saida: '2026-12-20 11:00:00', ...extra });
    const pedSax = (id, extra = {}) => ({ codigo: 501, situacao: 'AI', filial: 1, anymarket: 'S', id_interna: String(id), integrar_xml: 'N', previsao: null, registro: 9,
        anymarket_id: id, situacao_registro: 'IMPORTADO', status_anymarket: 'PAID_WAITING_SHIP', nota_avisada: null, xml_avisado: null, rastreio_id: null, rastreio: null, status_enviado: null, ...extra });

    test('nota autorizada → INVOICED com a chave e a emissão; não autorizada espera sem gastar tentativa', async () => {
        const p = await simular('pedido', {});
        regras.push([/FROM teste_principal\.cad_nf n LEFT JOIN/, [nota({ situacao_nfe: 'N' })]], [/FROM teste_principal\.cad_orca o/, [pedSax(p.id)]]);
        expect(await retorno.processarNota(conf(), cliente(conf()), 900)).toMatchObject({ ok: false, aguardar: true });
        regras.length = 0;
        regras.push([/FROM teste_principal\.cad_nf n LEFT JOIN/, [nota()]], [/FROM teste_principal\.cad_orca o/, [pedSax(p.id)]]);
        expect(await retorno.processarNota(conf(), cliente(conf()), 900)).toMatchObject({ ok: true });
        expect(estado().pedidos[0].status).toBe('INVOICED');
        expect(estado().pedidos[0].invoice).toEqual({ series: '1', number: '1234', accessKey: '4'.repeat(44), date: '2026-12-20T10:00:00-03:00' });
        expect(executadas.some((e) => /UPDATE teste_principal\.pedido_anymarket SET RETORNO_NOTA_ID/.test(e.sql))).toBe(true);
    });

    test('status não volta atrás; pedido cancelado na própria AnyMarket não recebe cancelamento', async () => {
        const p = await simular('pedido', {});
        regras.push([/FROM teste_principal\.cad_orca o/, [pedSax(p.id, { status_enviado: 'PAID_WAITING_DELIVERY' })]]);
        const ped = await retorno.pedidoDaAnyMarket(501);
        expect(await retorno.mudarStatus(cliente(conf()), ped, 'INVOICED')).toBe(false);
        regras.length = 0;
        regras.push([/FROM teste_principal\.cad_orca o/, [pedSax(p.id, { situacao: 'CA', status_anymarket: 'CANCELED' })]]);
        expect(await retorno.processarStatus(conf(), cliente(conf()), 501)).toMatchObject({ ok: true, nada: true });
        expect(chamadas()).toHaveLength(0);
    });

    test('cancelado no MaestriaTech → CANCELED na AnyMarket', async () => {
        const p = await simular('pedido', {});
        regras.push([/FROM teste_principal\.cad_orca o/, [pedSax(p.id, { situacao: 'CA' })]]);
        expect(await retorno.processarStatus(conf(), cliente(conf()), 501)).toMatchObject({ ok: true });
        expect(estado().pedidos[0].status).toBe('CANCELED');
    });

    test('cancelamento da tela de Vendas: pendência STATUS_PEDIDO (17) na transação, sem chamar a AnyMarket', async () => {
        regras.push([/FROM teste_principal\.pedido_anymarket p\s+JOIN teste_principal\.integracao_anymarket i/, [{ empresa: 1 }]]);
        expect(await retorno.aoCancelarPedido(501, 'TX')).toBe(true);
        const ins = executadas.find((e) => /INSERT INTO teste_principal\.pendencias_integracao/.test(e.sql));
        expect(ins.repl).toMatchObject({ objeto: 'STATUS_PEDIDO', id: 501, prioridade: 17 });
        expect(ins.transaction).toBe('TX');
        expect(chamadas()).toHaveLength(0);
    });
});

describe('Gancho do serviço de preços', () => {
    test('preço da tabela da integração gera PRECO_PRODUTO (11) do produto marcado', async () => {
        regras.push([/information_schema\.TABLES/, (r) => (String(r.banco).endsWith('publico') ? [{ t: 'produto_anymarket_filial' }, { t: 'grade_anymarket_filial' }, { t: 'produto_lojaintegrada_filial' }] : [{ t: 'integracao_anymarket' }, { t: 'integracao_lojaintegrada' }])],
            [/INSERT INTO teste_principal\.pendencias_integracao/, [{ affectedRows: 1 }]]);
        const tx = { sequelize: require('../../databases/sq_principal') };
        await extensoes.aoGravarPreco({ produto: 101, tabelas: [1], origem: 'RA', transaction: tx });
        const ins = executadas.find((e) => /'ANYMARKET'/.test(e.sql));
        expect(ins.sql).toMatch(/'PRECO_PRODUTO', 'ANYMARKET', NOW\(\), i\.EMPRESA_ID, 11/);
        expect(ins.sql).toMatch(/INTEGRAR_ANYMARKET = 'S'/);
    });
});

describe('Vínculos', () => {
    test('produto: empresa liberada, S/N, prazo, controle de preço, códigos com tipo; padronizado só códigos', () => {
        const ok = vinculos.validar('produto', { empresas: [{ empresa_id: 1, integrar: 's', prazo_adicional: '2', controle_preco: 'sku_marketplace', codigos: [' AM-1 ', { codigo: '77', tipo: 'ID' }] }] }, [1]);
        expect(ok.erros).toEqual([]);
        expect(ok.empresas).toEqual([{ empresa: 1, integrar: 'S', prazo_adicional: 2, controle_preco: 'SKU_MARKETPLACE', atualizar_cadastro: 'N', codigos: [{ codigo: 'AM-1', tipo: 'SKU' }, { codigo: '77', tipo: 'ID' }] }]);
        const r = vinculos.validar('produto', { empresas: [{ empresa_id: 2 }, { empresa_id: 1, integrar: 'X', controle_preco: 'OUTRO', codigos: ['A', 'A', { codigo: 'B', tipo: 'Z' }] }] }, [1]);
        expect(r.erros.join('|')).toMatch(/Empresa 2: sem a integração/);
        expect(r.erros.join('|')).toMatch(/controle de preço inválido/);
        expect(r.erros.join('|')).toMatch(/A está repetido/);
        expect(r.erros.join('|')).toMatch(/SKU ou ID/);
        expect(vinculos.validar('padronizado', { empresas: [{ empresa_id: 1, codigos: ['KIT-1'] }] }, [1]).empresas).toEqual([{ empresa: 1, codigos: [{ codigo: 'KIT-1', tipo: 'SKU' }] }]);
    });
    test('transportadora: códigos sem repetição e UFs válidas', () => {
        expect(vinculos.validarTransportadora({ codigos: ['MERCADO_ENVIOS', 'mercado_envios', ''], estados: ['sp', 'XX', 'SP'] })).toEqual({
            codigos: ['MERCADO_ENVIOS'], estados: ['SP'], erros: ['O código mercado_envios está repetido na lista.', 'Estado inválido: XX.'],
        });
    });
});

describe('Rotas', () => {
    const negar = (...codigos) => helper.verificarPermissao.mockImplementation(async (c) => !codigos.includes(c));

    test('403 sem as permissões (consultar 1014.01/315.01, enviar 433.50, excluir 433.52)', async () => {
        negar('1014.01', '315.01', '433.50', '433.52', '1014.03', '315.03');
        expect((await pedir(ctlFila.listar, { params: { id: '1' } })).status).toBe(403);
        expect((await pedir(ctlFila.enviar, { params: { id: '1' } })).status).toBe(403);
        const ex = await pedir(ctlFila.excluir, { params: { id: '1' }, body: { ids: [1] } });
        expect(ex.status).toBe(403);
        expect(ex.corpo.message).toMatch(/433\.52/);
        expect((await pedir(ctlFila.salvarTransportadora, { params: { id: '5' }, body: {} })).status).toBe(403);
        expect((await pedir(ctlConf.salvar, { params: { id: '1' }, body: {} })).status).toBe(403);
        expect(executadas.filter((e) => /DELETE|INSERT|UPDATE/.test(e.sql))).toHaveLength(0);
    });

    test('reenviar pendência que a integração não envia: 409 sem enviar', async () => {
        regras.push([/FROM teste_principal\.pendencias_integracao WHERE API = 'ANYMARKET' AND EMPRESA_ID = :empresa AND ID IN/,
            [{ id: 1, objeto: 'FOTO_PADRONIZADO', id_objeto: 101, empresa: 1, data_cadastro: '2026-12-20 10:00:00', resultado: '', conteudo: '' }]]);
        const r = await pedir(ctlFila.reenviar, { params: { id: '1' }, body: { ids: [1] } });
        expect(r.status).toBe(409);
        expect(r.corpo.message).toMatch(/não são enviadas pela integração/);
    });

    test('histórico da configuração: códigos com o nome, listas com o texto da tela, nome lido uma vez para antes e depois', async () => {
        regras.push([/FROM teste_publico\.cad_vend WHERE CODIGO/, (r) => (r.c === 3 ? [{ nome: 'Ana Vendas' }] : [])]);
        regras.push([/FROM teste_principal\.setores WHERE CODIGO/, (r) => [{ nome: `Setor ${r.c}` }]]);
        regras.push([/FROM teste_principal\.transacoes WHERE FILIAL = :e/, (r) => (r.e === 1 ? [{ nome: 'Venda Full' }] : [])]);
        regras.push([/FROM teste_financeiro\.tip_rece/, () => { throw new Error('falhou'); }]);
        const { paraLog, leitorDeNomes } = ctlConf._interno;
        const base = {
            configurado: true, empresa_id: 1, ativo: 'S', processado_por: 'WEB', calculo_estoque: 'ESTOQUE_REAL', pagos_como: 'ORCAMENTO',
            vendedor_padrao_id: 3, transacao_full_id: 8, tipo_recebimento_padrao_id: 4, transportadora_padrao_id: null, importar_pagos: 'S',
            setores: [1, 2], vendedores: [{ marketplace: 'MERCADO_LIVRE', tipo_anuncio: 'MERCADOLIVRE_PREMIUM', vendedor: 3 }, { marketplace: 'SHOPEE', tipo_anuncio: 'TODOS', vendedor: 9 }],
        };
        const nomes = leitorDeNomes(1);
        const r = await paraLog(base, {}, nomes);
        expect(r).toMatchObject({
            processado_por: 'MaestriaTech', calculo_estoque: 'Estoque real (fórmula do sistema)', pagos_como: 'Orçamento', importar_pagos: 'S',
            vendedor_padrao_id: '3 - Ana Vendas', transacao_full_id: '8 - Venda Full', tipo_recebimento_padrao_id: '4', transportadora_padrao_id: '',
            setores: '1 - Setor 1, 2 - Setor 2', vendedores: 'MERCADO_LIVRE (Mercado Livre premium) → 3 - Ana Vendas, SHOPEE → 9',
        });
        const consultas = executadas.length;
        expect(await paraLog(base, {}, nomes)).toEqual(r);
        expect(executadas.length).toBe(consultas);
        expect(await paraLog({ configurado: false })).toBeNull();
    });

    test('configuração: ligar pela web sem token, tipo de recebimento e setores dá 422 com a lista', async () => {
        const r = await pedir(ctlConf.salvar, { params: { id: '1' }, body: { ativo: 'S', processado_por: 'WEB', importar_pagos: 'S', integrar_preco: 'N' } });
        expect(r.status).toBe(422);
        expect(r.corpo.campos.join('|')).toMatch(/tipo de recebimento/);
        expect(r.corpo.campos.join('|')).toMatch(/setores de estoque/);
        expect(r.corpo.campos.join('|')).toMatch(/token/);
        expect(executadas.filter((e) => /UPDATE|INSERT/.test(e.sql))).toHaveLength(0);
    });

    test('transportadora: código de outra transportadora 422; gravação com auditoria no fornecedor', async () => {
        regras.push([/FROM teste_publico\.cad_forn WHERE CODIGO = :id/, [{ codigo: 5, nome: 'Transportadora Fictícia' }]],
            [/FROM teste_publico\.transportadora_anymarket t LEFT JOIN/, [{ fornecedor: 6, codigo: 'CORREIOS', nome: 'Outra' }]]);
        const r = await pedir(ctlFila.salvarTransportadora, { params: { id: '5' }, body: { codigos: ['CORREIOS'], estados: ['SP'] } });
        expect(r.status).toBe(422);
        regras.splice(1, 1);
        const ok = await pedir(ctlFila.salvarTransportadora, { params: { id: '5' }, body: { codigos: ['MERCADO_ENVIOS'], estados: ['SP', 'PR'] } });
        expect(ok.status).toBe(200);
        expect(executadas.some((e) => /INSERT INTO teste_publico\.fornecedor_anymarket_estados/.test(e.sql) && e.transaction === 'TX')).toBe(true);
        expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'cad_forn', registroId: 5 }));
    });
});
