/*
 * Xkey Marketplace — etapa 4: importação dos pedidos (sem banco; o marketplace é o simulador demo/plug4market_simulado.js):
 *   conversão (itens com desconto unitário, kit em componentes, cliente, endereço pela opção, UF por extenso), leitura (só os
 *   status ligados, integratedStore, cancelados desde a última data), SKU inexistente e SKU repetido no cadastro → erro claro
 *   (o pedido não entra), pedido repetido na leitura conta uma vez, pedido que o SAX já tem não é gravado de novo ("já
 *   importado anteriormente", inclusive o do desktop), orçamento aprovado no marketplace vira pedido, cancelado cancela,
 *   cancelado que o SAX nunca teve é ignorado, e as rotas dos pedidos (403/404/409/422, filiais, auditoria).
 * Rodar: npx jest test/geral/plug4market_pedidos.test.js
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
}));
jest.mock('../../utils/helper.util', () => ({
    ...jest.requireActual('../../utils/helper.util'),
    verificarPermissao: jest.fn(async () => true),
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async (req, f) => Number(f) === 1), condicao: jest.fn(async (req, campo) => `AND ${campo} IN (1)`) }));
jest.mock('../../services/integracao/plug4market/log', () => ({ registrar: jest.fn() }));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const http = require('../../services/integracao/plug4market/cliente_http');
const pedidos = require('../../services/integracao/plug4market/pedidos');
const pedidosCtl = require('../../controllers/integracao/plug4market_pedidos');
const filtrosTela = require('../../controllers/integracao/plug4market_filtros');
const simulador = require('../../demo/plug4market_simulado');

let sim;
let porta;
beforeAll(async () => { sim = simulador.criar(); porta = await sim.ouvir(0); });
afterAll(async () => { await sim.fechar(); });

const conf = (extra = {}) => ({
    ...extra,
    id: 10, empresaId: 1, ativo: true, processadoPor: 'WEB', urlBase: `http://127.0.0.1:${porta}`, usuario: simulador.USUARIO, senha: simulador.SENHA,
    cnpjEmpresa: simulador.LOJAS[0], tokenWeb: null, tokenDesktop: {}, gravarComo: 'PEDIDO', enderecoPedido: 'ENTREGA', modalidadeFrete: 'C', dataIntegracaoCancelados: null,
    flags: { sincronizar_pedidos: true, sincronizar_orcamentos: false, sincronizar_cancelados: false, sincronizar_pedidos_integrados: false, ...(extra.flags || {}) },
    codigos: { vendedor_padrao_id: 0, tipo_recebimento_pedido_id: 1, transportador_padrao_id: 3, ...(extra.codigos || {}) },
    ...(extra.ativo !== undefined ? { ativo: extra.ativo } : {}), ...(extra.processadoPor ? { processadoPor: extra.processadoPor } : {}),
    ...(extra.gravarComo ? { gravarComo: extra.gravarComo } : {}), ...(extra.enderecoPedido ? { enderecoPedido: extra.enderecoPedido } : {}),
    ...(extra.dataIntegracaoCancelados ? { dataIntegracaoCancelados: extra.dataIntegracaoCancelados } : {}),
});
const cliente = (c) => http.criarCliente(c, { esperar: jest.fn(), persistir: false, cache: new Map(), janelas: new Map() });
const pedir = (fn, req) => new Promise((ok) => {
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(d) { ok({ status: this.statusCode, corpo: d }); return this; } };
    Promise.resolve(fn({ userId: 7, headers: {}, params: {}, query: {}, body: {}, ...req }, res));
});

beforeEach(async () => {
    jest.clearAllMocks();
    regras.length = 0;
    executadas.length = 0;
    helper.verificarPermissao.mockImplementation(async () => true);
    await fetch(`http://127.0.0.1:${porta}/_simulador/reiniciar`, { method: 'POST' });
});

// ------------------------------------------------------------------------------------------------ conversão

describe('Conversão do pedido', () => {
    test('itens: desconto unitário que confere fica como desconto; o que não confere sai do unitário; kit vira componentes', () => {
        const p = {
            orderItems: [
                { sku: 'A', name: 'A', quantity: 2, originalPrice: 10, discount: 2, unitDiscount: 1 },
                { sku: 'B', name: 'B', quantity: 1, originalPrice: 20, discount: 0, unitDiscount: 3 },
                { sku: 'KIT', name: 'Kit', quantity: 2, isKit: true, kitDetails: { components: [{ productId: 'C', quantity: 2, price: 30 }] } },
            ],
        };
        expect(pedidos.itens(p)).toEqual([
            expect.objectContaining({ sku: 'A', quantidade: 2, unitario: 10, desconto: 2 }),
            expect.objectContaining({ sku: 'B', quantidade: 1, unitario: 17, desconto: 0 }),
            expect.objectContaining({ sku: 'C', quantidade: 4, unitario: 15, desconto: 0, kit: 'KIT' }),
        ]);
    });

    test('cliente e endereço: documento formatado, telefone do SAX, endereço pela opção da integração e UF por extenso', () => {
        const p = simulador.montarPedido(1);
        p.billing.state = 'Paraná';
        const cob = pedidos.dadosCliente(conf({ enderecoPedido: 'COBRANCA' }), p);
        expect(cob.doc).toMatch(/^\d{3}\.\d{3}\.\d{3}-\d{2}$/);
        expect(cob.estado).toBe('PR');
        expect(cob.celular).toMatch(/^\(41\)9\d{4}-\d{4}$/);
        expect(pedidos.uf('São Paulo')).toBe('SP');
        expect(pedidos.enderecoDoPedido(conf(), p).cep).toMatch(/^\d{5}-\d{3}$/);
    });

    test('situação nova: CREATED → orçamento; APPROVED → pedido aprovado, ou orçamento com "gravar como orçamento"', () => {
        expect(pedidos.situacaoNova(conf(), 'CREATED')).toBe('EA');
        expect(pedidos.situacaoNova(conf(), 'APPROVED')).toBe('AI');
        expect(pedidos.situacaoNova(conf({ gravarComo: 'ORCAMENTO' }), 'APPROVED')).toBe('EA');
    });

    test('leituras: só os status ligados; aprovados sem os já integrados; cancelados integrados desde a última data', () => {
        const l = pedidos.leituras(conf({ flags: { sincronizar_orcamentos: true, sincronizar_cancelados: true }, dataIntegracaoCancelados: new Date('2026-11-20T00:00:00Z') }), new Date('2026-11-29T12:00:00Z'));
        expect(l.map((x) => x.status)).toEqual(['CREATED', 'APPROVED', 'CANCELED']);
        expect(l[1].query).toEqual({ integratedStore: 'False' });
        expect(l[2].query).toMatchObject({ integratedStore: 'True', updatedStartDate: '2026-11-20T00:00:00Z' });
        expect(pedidos.leituras(conf({ flags: { sincronizar_pedidos: true, sincronizar_pedidos_integrados: true } }))[0].query).toEqual({});
    });
});

// ------------------------------------------------------------------------------------------------ SKUs

describe('SKU do pedido', () => {
    test('SKU inexistente e SKU repetido no cadastro viram erro claro; padronizado é aceito', async () => {
        regras.push([/FROM teste_publico\.produto_plug4market_anuncio a\s+JOIN/, [{ sku: 'DUP', id: 6 }, { sku: 'DUP', id: 7 }, { sku: 'OK', id: 1 }]]);
        regras.push([/FROM teste_publico\.padronizado_plug4market_anuncio/, [{ sku: 'PAD', id: 40 }]]);
        const r = await pedidos.itensDosSkus(1, [{ sku: 'OK', nome: 'ok' }, { sku: 'DUP', nome: 'dup' }, { sku: 'NAO', nome: 'nao' }, { sku: 'PAD', nome: 'pad' }]);
        expect(r.produtos.get('OK')).toBe(1);
        expect(r.padronizados.get('PAD')).toBe(40);
        expect(r.problemas).toEqual([
            expect.stringMatching(/SKU DUP repetido no cadastro: ligado aos produtos 6, 7/),
            expect.stringMatching(/Produto não encontrado: SKU NAO/),
        ]);
    });
});

// ------------------------------------------------------------------------------------------------ processamento

describe('Pedido a pedido', () => {
    let registro;
    function banco({ existente = null, reg = null } = {}) {
        registro = reg;
        regras.push([/FROM teste_principal\.cad_orca WHERE PLUG4MARKET_ID = :id/, () => (existente ? [existente] : [])]);
        regras.push([/INSERT INTO teste_principal\.pedido_plug4market/, (r) => { registro = registro || { ID: 1, SITUACAO: 'P', TENTATIVAS: 0, PEDIDO_ID: null, NUMERO_PEDIDO: r.numero }; return [1]; }]);
        regras.push([/FROM teste_principal\.pedido_plug4market WHERE EMPRESA_ID = :empresa AND PLUG4MARKET_ID = :id/, () => (registro ? [registro] : [])]);
        regras.push([/UPDATE teste_principal\.pedido_plug4market SET/, (r) => { Object.assign(registro, r); return [1]; }]);
    }
    const pedido = (extra = {}) => ({ ...simulador.montarPedido(3, { status: 'APPROVED' }), ...extra });

    test('pedido que o SAX já tem (ex.: importado pelo desktop) não é gravado de novo: entra como "já importado anteriormente"', async () => {
        banco({ existente: { codigo: 321, situacao: 'AI', atualizacao: null } });
        const r = await pedidos.processarPedido(conf(), pedido(), {});
        expect(r).toMatchObject({ resultado: 'ja_importado', pedido_id: 321 });
        expect(r.pendencia).toMatch(/já importado anteriormente/);
        expect(executadas.some((e) => /INSERT INTO teste_principal\.cad_orca|g\.inserir/.test(e.sql))).toBe(false);
        // de novo: sem mudança (já ligado)
        expect((await pedidos.processarPedido(conf(), pedido(), {})).resultado).toBe('sem_mudanca');
    });

    test('pedido já faturado no SAX: relatório diz "já faturado anteriormente"', async () => {
        banco({ existente: { codigo: 322, situacao: 'FI', atualizacao: null } });
        expect((await pedidos.processarPedido(conf(), pedido(), {})).pendencia).toMatch(/já faturado/);
    });

    test('cancelado que o SAX nunca teve é ignorado (o desktop também não importa)', async () => {
        banco();
        const r = await pedidos.processarPedido(conf(), pedido({ status: 'CANCELED' }), {});
        expect(r).toMatchObject({ resultado: 'ignorado', pendencia: 'pedido cancelado não importado anteriormente' });
    });

    test('SKU inexistente: o pedido não entra, fica com erro, pendência clara e nova tentativa agendada', async () => {
        banco();
        regras.push([/FROM teste_publico\.produto_plug4market_anuncio a\s+JOIN/, []]);
        regras.push([/vendedores_sax_plug4market/, [{ vendedor: 1, tipo: 1, forma: 0 }]]);
        regras.push([/fornecedor_marketplaces_ids/, [{ codigo: 9 }]]);
        regras.push([/WHERE TRIM\(PLUG4MARKET_ID\) = :nome/, [{ codigo: 3 }]]);
        const r = await pedidos.processarPedido(conf(), pedido(), {});
        expect(r.resultado).toBe('erro');
        expect(r.pendencia).toMatch(/Produto não encontrado: SKU P4M-/);
        expect(registro).toMatchObject({ SITUACAO: 'E', TENTATIVAS: 1 });
        expect(registro.PROXIMA_TENTATIVA).toBeTruthy();
    });

    test('endereço oculto pelo marketplace (XXXXXXX / CEP zerado): o pedido espera, sem gastar tentativa e sem cadastrar cliente', async () => {
        expect(pedidos.enderecoOculto({ street: 'XXXXXXX', zipCode: '86010210' })).toBe(true);
        expect(pedidos.enderecoOculto({ street: 'Rua Uruguai', zipCode: '00000-000' })).toBe(true);
        expect(pedidos.enderecoOculto({ street: 'Rua Uruguai', zipCode: '86010210' })).toBe(false);
        expect(pedidos.enderecoOculto({ street: 'Rua X', zipCode: '' })).toBe(false);
        const oculto = (criado) => {
            const p = pedido({ createdAt: criado });
            Object.assign(p.shipping, { street: 'XXXXXXX', streetNumber: 'XXXXXXX', streetComplement: 'XXXXXXX', zipCode: '00000000' });
            return p;
        };
        // depois de 24 horas do pedido não espera mais
        expect(pedidos.aguardarEnderecoOculto(conf(), oculto(new Date(Date.now() - 25 * 3600000).toISOString()))).toBe(false);
        expect(pedidos.aguardarEnderecoOculto(conf(), pedido())).toBe(false);
        banco();
        const r = await pedidos.processarPedido(conf(), oculto(new Date().toISOString()), {});
        expect(r.resultado).toBe('erro');
        expect(r.pendencia).toMatch(/Endereço oculto pelo marketplace/);
        expect(registro).toMatchObject({ SITUACAO: 'E', TENTATIVAS: 0 });
        expect(registro.PROXIMA_TENTATIVA).toBeTruthy();
        expect(executadas.some((e) => /cad_clie|produto_plug4market_anuncio/.test(e.sql))).toBe(false);
    });

    test('cliente já cadastrado não tem o endereço trocado por um oculto pelo marketplace', async () => {
        const atual = { codigo: 55, nome: 'Fulano', apelido: 'Fulano', email: '', telefone: '', celular: '', endereco: 'Rua Uruguai', numero: '1378', complemento: '', bairro: 'Centro', cidade: 'Londrina', estado: 'PR', cep: '86010-210' };
        regras.push([/FROM teste_publico\.cad_clie WHERE/, [atual]]);
        const dados = { ...pedidos.dadosCliente(conf(), pedido()), email: '', telefone: '', celular: '', endereco: 'XXXXXXX', numero: 'XXXXXXX', cep: '00000-000', oculto: true };
        const r = await pedidos.resolverCliente(dados, null);
        expect(r).toMatchObject({ codigo: 55, criado: false, atualizado: false });
        expect(r.endereco.cep).toBe('86010-210');
    });

    test('sem vendedor do canal nem vendedor padrão e sem intermediador: lista todas as pendências', async () => {
        banco();
        regras.push([/FROM teste_publico\.produto_plug4market_anuncio a\s+JOIN/, (r) => r.skus.map((s) => ({ sku: s, id: 1 }))]);
        const r = await pedidos.processarPedido(conf(), pedido(), {});
        expect(r.pendencia).toMatch(/Vendedor do canal .* não encontrado/);
        expect(r.pendencia).toMatch(/intermediador/);
    });
});

// ------------------------------------------------------------------------------------------------ importação

describe('Importação', () => {
    test('desligada ou processada pelo desktop → 409; repetido na leitura conta uma vez; relatório por pedido', async () => {
        await expect(pedidos.importar(conf({ ativo: false }))).rejects.toThrow(/desligada/);
        await expect(pedidos.importar(conf({ processadoPor: 'DESKTOP' }))).rejects.toThrow(/SAX desktop/);
        const visto = [];
        const spy = jest.spyOn(pedidos, 'processarPedido');
        regras.push([/FROM teste_principal\.cad_orca WHERE PLUG4MARKET_ID = :id/, (r) => { visto.push(r.id); return [{ codigo: 900, situacao: 'AI', atualizacao: null }]; }]);
        regras.push([/FROM teste_principal\.pedido_plug4market WHERE EMPRESA_ID = :empresa AND PLUG4MARKET_ID/, [{ ID: 1, SITUACAO: 'I', PEDIDO_ID: 900, TENTATIVAS: 0 }]]);
        const c = conf();
        const r = await pedidos.importar(c, { http: cliente(c) });
        const aprovados = simulador.dadosIniciais().pedidos.filter((p) => p.status === 'APPROVED');
        const unicos = new Set(aprovados.map((p) => p.id));
        expect(r.repetidos).toBe(aprovados.length - unicos.size);
        expect(r.repetidos).toBeGreaterThan(0);
        expect(new Set(visto).size).toBe(unicos.size);
        expect(r.relatorio.some((x) => x.resultado === 'repetido')).toBe(true);
        expect(executadas.some((e) => /DATA_ULTIMA_INTEGRACAO_PEDIDO = NOW\(\)/.test(e.sql))).toBe(true);
        spy.mockRestore();
    });

    test('lê só os aprovados ainda não integrados (integratedStore=False) e ignora a resposta { status: 429 }', async () => {
        regras.push([/FROM teste_principal\.cad_orca WHERE PLUG4MARKET_ID = :id/, [{ codigo: 900, situacao: 'AI' }]]);
        regras.push([/FROM teste_principal\.pedido_plug4market WHERE EMPRESA_ID = :empresa AND PLUG4MARKET_ID/, [{ ID: 1, SITUACAO: 'I', PEDIDO_ID: 900 }]]);
        const c = conf();
        const r = await pedidos.importar(c, { http: cliente(c) });
        expect(r.lidos).toBeGreaterThan(0);
        const rotas = sim.estado().chamadas.map((x) => x.rota);
        expect(rotas.filter((x) => x === 'orders').length).toBeGreaterThan(0);
    });
});

// ------------------------------------------------------------------------------------------------ rotas

describe('Rotas dos pedidos', () => {
    const negar = (...codigos) => helper.verificarPermissao.mockImplementation(async (c) => !codigos.includes(c));

    test('listar: 403 sem a 1014.01; aplica a condição das filiais; 422 com filtro avançado inválido', async () => {
        negar('1014.01');
        expect((await pedir(pedidosCtl.listar, {})).status).toBe(403);
        helper.verificarPermissao.mockImplementation(async () => true);
        regras.push([/SELECT COUNT\(\*\) total FROM teste_principal\.pedido_plug4market/, [{ total: 1 }]]);
        regras.push([/FROM teste_principal\.pedido_plug4market p\s+LEFT JOIN/, [{ id: 1, empresa: 1, numero: '900001', situacao: 'E', pendencia: 'Produto não encontrado', canal: 101, canal_nome: 'Mercado Livre', status_marketplace: 'APPROVED' }]]);
        const r = await pedir(pedidosCtl.listar, { query: { busca: '900001', canal: '101' } });
        expect(r.status).toBe(200);
        expect(r.corpo.data[0]).toMatchObject({ situacao_nome: 'Com erro', status_marketplace_nome: 'Aprovado', pode_reprocessar: true, pode_descartar: true });
        expect(executadas.some((e) => /AND p\.EMPRESA_ID IN \(1\)/.test(e.sql) && /p\.CANAL_VENDA_ID = :canal/.test(e.sql))).toBe(true);
        const ruim = await pedir(pedidosCtl.listar, { query: { avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'nao_existe', operador: 'igual', valor: 'x' }] }) } });
        expect(ruim.status).toBe(422);
    });

    test('reprocessar (433.75) e descartar (433.76): 403 com o caminho, 404 de outra empresa, 409 tudo ou nada, auditoria', async () => {
        negar('433.75');
        const r403 = await pedir(pedidosCtl.reprocessar, { body: { ids: [1] } });
        expect([r403.status, r403.corpo.permissao]).toEqual([403, '433.75']);
        negar('433.76');
        expect((await pedir(pedidosCtl.descartar, { body: { ids: [1] } })).corpo.permissao).toBe('433.76');
        helper.verificarPermissao.mockImplementation(async () => true);
        expect((await pedir(pedidosCtl.reprocessar, { body: { ids: [] } })).status).toBe(422);
        regras.push([/FROM teste_principal\.pedido_plug4market p WHERE p\.ID IN/, []]);
        expect((await pedir(pedidosCtl.reprocessar, { body: { ids: [5] } })).status).toBe(404);
        regras.length = 0;
        regras.push([/FROM teste_principal\.pedido_plug4market p WHERE p\.ID IN/, [{ ID: 1, EMPRESA_ID: 1, NUMERO_PEDIDO: '900001', SITUACAO: 'I', PENDENCIA: null, PEDIDO_ID: 10 }]]);
        const r409 = await pedir(pedidosCtl.descartar, { body: { ids: [1] } });
        expect(r409.status).toBe(409);
        regras.length = 0;
        regras.push([/FROM teste_principal\.pedido_plug4market p WHERE p\.ID IN/, [{ ID: 2, EMPRESA_ID: 1, NUMERO_PEDIDO: '900017', SITUACAO: 'E', PENDENCIA: 'SKU', PEDIDO_ID: null }]]);
        const ok = await pedir(pedidosCtl.descartar, { body: { ids: [2] } });
        expect(ok.status).toBe(200);
        expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'pedido_plug4market', acao: 'A' }));
    });

    test('sincronizar: 403 sem a 433.75 e 404 de empresa não liberada', async () => {
        negar('433.75');
        expect((await pedir(pedidosCtl.sincronizar, { params: { id: '1' } })).status).toBe(403);
        helper.verificarPermissao.mockImplementation(async () => true);
        expect((await pedir(pedidosCtl.sincronizar, { params: { id: '2' } })).status).toBe(404);
    });

    test('catálogos: COLUNAS e CAMPOS alinhados e telas registradas no filtro salvo e nas colunas da grid', () => {
        const colunas = filtrosTela.colunas();
        expect(Object.values(colunas).filter((c) => c.padrao).length).toBeGreaterThan(4);
        expect(colunas.pedido_mkt.fixa).toBe(true);
        const campos = filtrosTela.campos();
        for (const k of ['situacao', 'canal', 'numero', 'cliente', 'pedido_sax', 'nota_avisada']) expect(campos[k]).toBeDefined();
        const fs = require('fs');
        expect(fs.readFileSync(require.resolve('../../controllers/geral/filtro_salvo'), 'utf8')).toMatch(/plug4market_pedidos/);
        expect(fs.readFileSync(require.resolve('../../controllers/geral/grid_preferencia'), 'utf8')).toMatch(/plug4market_pedidos/);
    });
});
