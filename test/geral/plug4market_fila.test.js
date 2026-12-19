/*
 * Xkey Marketplace — etapa 3 (sem banco; o marketplace é o simulador demo/plug4market_simulado.js em porta aleatória):
 *   estoque (tipo de saldo do anúncio, fator do setor, anúncio desligado encerra, SKU da grade, fórmula vazia), preço (tabela
 *   do anúncio, promoção com validade, canais menos o Mercado Livre, sellerId e listingType, preço zerado), retorno
 *   (confirmação, nota só autorizada, etiqueta gravada onde o desktop lê e nova tentativa sem reenviar a nota, rastreio,
 *   entregue), fila (tentativas, esgotada com aviso no sino, aguardar não gasta tentativa, objeto desconhecido fica para o desktop,
 *   ordem da rodada: pedidos antes do estoque) e as rotas da fila (403/404/409/422/auditoria).
 * Rodar: npx jest test/geral/plug4market_fila.test.js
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
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async (req, f) => Number(f) === 1) }));
jest.mock('../../services/integracao/plug4market/log', () => ({ registrar: jest.fn() }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => 1) }));

const helper = require('../../utils/helper.util');
const notificacao = require('../../utils/notificacao');
const auditoria = require('../../utils/auditoria');
const http = require('../../services/integracao/plug4market/cliente_http');
const estoque = require('../../services/integracao/plug4market/estoque');
const precos = require('../../services/integracao/plug4market/precos');
const retorno = require('../../services/integracao/plug4market/retorno');
const fila = require('../../services/integracao/plug4market/fila');
const filaCtl = require('../../controllers/integracao/plug4market_fila');
const simulador = require('../../demo/plug4market_simulado');

let sim;
let porta;
beforeAll(async () => { sim = simulador.criar(); porta = await sim.ouvir(0); });
afterAll(async () => { await sim.fechar(); });

const conf = (extra = {}) => ({
    id: 10, empresaId: 1, ativo: true, processadoPor: 'WEB', urlBase: `http://127.0.0.1:${porta}`, usuario: simulador.USUARIO, senha: simulador.SENHA,
    cnpjEmpresa: simulador.LOJAS[0], tokenWeb: null, validadeTokenWeb: null, tokenDesktop: {}, skuProduto: 'CODIGO', sincronizarEstoque: 'ESTOQUE_ATUAL', formulaEstoque: '',
    sellerIdMercadoLivre: '', flags: { integrar_estoque: true, integrar_preco: true, recuperar_etiqueta_ao_faturar: true, ...(extra.flags || {}) },
    codigos: { tabela_preco_produto_id: 1, ...(extra.codigos || {}) }, ...extra,
});
const cliente = (c) => http.criarCliente(c, { esperar: jest.fn(), persistir: false, cache: new Map(), janelas: new Map() });
const estado = () => sim.estado().dados;
const chamadas = () => sim.estado().chamadas;
const pedir = (fn, req) => new Promise((ok) => {
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(d) { ok({ status: this.statusCode, corpo: d }); return this; } };
    Promise.resolve(fn({ userId: 7, headers: {}, params: {}, query: {}, body: {}, ...req }, res));
});
const configSim = (c) => fetch(`http://127.0.0.1:${porta}/_simulador/config`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(c) });

beforeEach(async () => {
    jest.clearAllMocks();
    regras.length = 0;
    executadas.length = 0;
    helper.verificarPermissao.mockImplementation(async () => true);
    await fetch(`http://127.0.0.1:${porta}/_simulador/reiniciar`, { method: 'POST' });
});

// ------------------------------------------------------------------------------------------------ estoque

describe('Estoque', () => {
    test('tipo de saldo do anúncio: disponível (fixo + prazo), reserva, reserva percentual e negativo = 0', () => {
        expect(estoque.saldoDoAnuncio({ tipo_saldo: 'DISPONIVEL', saldo_fixo: 7, prazo_adicional: 3 }, 100)).toEqual({ stock: 7, crossDockingDays: 3 });
        expect(estoque.saldoDoAnuncio({ tipo_saldo: 'RESERVA', saldo_fixo: 5 }, 12)).toEqual({ stock: 7, crossDockingDays: 0 });
        expect(estoque.saldoDoAnuncio({ tipo_saldo: 'RESERVA', saldo_fixo: 50 }, 12).stock).toBe(0);
        expect(estoque.saldoDoAnuncio({ tipo_saldo: 'RESERVA_PERCENTUAL', saldo_fixo: 10 }, 25).stock).toBe(23); // 25 - trunc(2,5)
        expect(estoque.saldoDoAnuncio({ tipo_saldo: 'SALDO_REAL' }, -4).stock).toBe(0);
    });

    test('anúncio com "integrar" desligado encerra a lista (como o desktop) e sem SKU é pulado', () => {
        const lista = estoque.anunciosValidos([{ integrar: 'S', sku: 'A' }, { integrar: 'S', sku: '0' }, { integrar: 'N', sku: 'B' }, { integrar: 'S', sku: 'C' }]);
        expect(lista.map((a) => a.sku)).toEqual(['A']);
    });

    test('saldo: soma dos setores da integração × FATOR_QTDE, pela rotina de estoque (funEstoqueAtual)', async () => {
        const calc = jest.fn(async (produto, setor) => (setor === 1 ? 10 : 3));
        const saldo = await estoque.saldoDoProduto(conf(), 5, { estoqueReal: calc, setoresDoProduto: [{ setor: 1, fator: 1 }, { setor: 2, fator: 2 }] });
        expect(saldo).toBe(16);
        expect(calc).toHaveBeenCalledWith(5, 1, 1, 'S', 'funEstoqueAtual');
    });

    test('fórmula customizada vazia é erro de configuração (não manda 0)', () => {
        expect(() => estoque.formulaDoCalculo(conf({ sincronizarEstoque: 'ESTOQUE_CUSTOMIZADO' }))).toThrow(/fórmula/);
        expect(estoque.formulaDoCalculo(conf({ sincronizarEstoque: 'ESTOQUE_REAL' }))).toBeNull();
    });

    test('envia PUT /products/{sku} com stock e crossDockingDays; grade manda o SKU da grade em productId', async () => {
        const c = conf();
        const r = await estoque.enviarItem(c, cliente(c), 5, {
            anuncios: [{ id: 1, integrar: 'S', sku: 'P4M-ARG-001', tipo_saldo: 'SALDO_REAL' }], skuGrade: '', estoqueReal: async () => 42, setoresDoProduto: [{ setor: 1, fator: 1 }],
        });
        expect(r.ok).toBe(true);
        expect(estado().produtos.find((p) => p.sku === 'P4M-ARG-001').stock).toBe(42);
        const r2 = await estoque.enviarItem(c, cliente(c), 6, {
            anuncios: [{ id: 2, integrar: 'S', sku: 'P4M-REJ-002', tipo_saldo: 'DISPONIVEL', saldo_fixo: 9, prazo_adicional: 2 }], skuGrade: '77',
        });
        expect(r2.ok).toBe(true);
        const p = estado().produtos.find((x) => x.sku === 'P4M-REJ-002');
        expect([p.stock, p.crossDockingDays]).toEqual([9, 2]);
    });

    test('SKU que o marketplace não tem → erro claro; estoque desligado → nada', async () => {
        const c = conf();
        const r = await estoque.enviarItem(c, cliente(c), 5, { anuncios: [{ id: 1, integrar: 'S', sku: 'NAO-EXISTE', tipo_saldo: 'DISPONIVEL', saldo_fixo: 1 }], skuGrade: '' });
        expect(r).toMatchObject({ ok: false });
        expect(r.mensagem).toMatch(/não existe no Xkey Marketplace/);
        expect((await estoque.enviarItem(conf({ flags: { integrar_estoque: false } }), null, 5)).nada).toBe(true);
    });
});

// ------------------------------------------------------------------------------------------------ preço

describe('Preço', () => {
    const ctx = (linhas) => ({ produto: { indexado: false }, indice: 0, linhas });
    const hoje = '2026-11-29';

    test('preço da tabela do anúncio, promoção só marcada e dentro da validade, canais sem o Mercado Livre (7)', () => {
        const m = precos.montarCorpo({
            conf: conf({ sellerIdMercadoLivre: 'SELLER9' }), anuncio: { sku: 'P4M-ARG-001', tabela_preco_id: 2 }, hoje, agora: new Date('2026-11-29T10:00:00'),
            ctx: ctx([{ TABELA: 2, PRECO: 50, PROMOCAO: 45, VALID_PROM: '2026-12-10', PROMOCIONAL_MARCADO: 'S' }, { TABELA: 3, PRECO: 60, PROMOCAO: 0 }]),
            canais: [{ canal_venda_id: 7, tabela_preco_id: 3 }, { canal_venda_id: 101, tabela_preco_id: 3, tipo_listagem: 'CLASSICO' }, { canal_venda_id: 102, tabela_preco_id: null, tipo_listagem: 'NENHUM' }],
        });
        expect(m.corpo).toMatchObject({ productId: 'P4M-ARG-001', price: 50, salePrice: 45, saleDateEnd: '2026-12-10T23:59:59Z' });
        expect(m.corpo.salesChannels).toEqual([
            { id: 101, price: 60, sellerId: 'SELLER9', listingType: 'CLASSICO' },
            { id: 102, price: 50, sellerId: 'SELLER9', forSale: expect.objectContaining({ salePrice: 45 }) },
        ]);
    });

    test('promoção vencida ou desmarcada não vai; preço zerado e tabela sem linha são problemas', () => {
        const base = { conf: conf(), anuncio: { sku: 'X' }, hoje };
        expect(precos.montarCorpo({ ...base, ctx: ctx([{ TABELA: 1, PRECO: 10, PROMOCAO: 8, VALID_PROM: '2026-11-01', PROMOCIONAL_MARCADO: 'S' }]) }).corpo.salePrice).toBeUndefined();
        expect(precos.montarCorpo({ ...base, ctx: ctx([{ TABELA: 1, PRECO: 10, PROMOCAO: 8, VALID_PROM: '2026-12-01', PROMOCIONAL_MARCADO: 'N' }]) }).corpo.salePrice).toBeUndefined();
        expect(precos.montarCorpo({ ...base, ctx: ctx([{ TABELA: 1, PRECO: 0 }]) }).problema).toMatch(/zerado/);
        expect(precos.montarCorpo({ ...base, ctx: ctx([]) }).problema).toMatch(/não tem preço/);
        expect(precos.montarCorpo({ ...base, conf: conf({ codigos: { tabela_preco_produto_id: null } }), ctx: ctx([]) }).problema).toMatch(/sem tabela/);
    });

    test('envia o preço ao marketplace pelo PUT; SKU recusado vira erro', async () => {
        const c = conf();
        const opcoes = { anuncios: [{ id: 1, integrar: 'S', sku: 'P4M-TIN-003' }], ctx: ctx([{ TABELA: 1, PRECO: 299.9 }]), canais: [], skuGrade: '' };
        expect((await precos.enviarItem(c, cliente(c), 3, opcoes)).ok).toBe(true);
        expect(estado().produtos.find((p) => p.sku === 'P4M-TIN-003').price).toBe(299.9);
        await configSim({ recusarSkus: ['P4M-TIN-003'] });
        const r = await precos.enviarItem(c, cliente(c), 3, opcoes);
        expect(r.ok).toBe(false);
        expect(r.mensagem).toMatch(/bloqueado no canal/);
    });
});

// ------------------------------------------------------------------------------------------------ retorno

describe('Retorno ao marketplace', () => {
    const pedidoSax = (extra = {}) => ({ codigo: 500, situacao: 'FI', filial: 1, plug4market: 'S', plug4market_id: 'P4M-1013', canal: 26, id_interna: '900013', registro: 9, nota_avisada: null, ...extra });
    const nota = (extra = {}) => ({ codigo: 77, pedido: 500, numero: 1234, serie: '1', chave: '4'.repeat(44), situacao_nfe: 'A', cancelada: 'N', transportadora: 3, filial: 1, data_hora: '2026-11-29T10:00:00Z', emissao: '2026-11-29', ...extra });
    let etiquetas;
    function bancoRetorno({ n = nota(), p = pedidoSax() } = {}) {
        etiquetas = [];
        regras.push([/FROM teste_principal\.cad_nf n LEFT JOIN/, () => (n ? [n] : [])]);
        regras.push([/FROM teste_principal\.cad_orca o\s+LEFT JOIN teste_principal\.pedido_plug4market/, () => (p ? [p] : [])]);
        regras.push([/FROM teste_principal\.xml_fatur/, [{ xml: '<nfeProc>...</nfeProc>' }]]);
        regras.push([/SELECT ID AS id FROM teste_principal\.etiqueta_nf_plug4market/, () => etiquetas.map((e, i) => ({ id: i + 1 }))]);
        regras.push([/INSERT INTO teste_principal\.etiqueta_nf_plug4market/, (r) => { etiquetas.push(r); return [1]; }]);
        regras.push([/FROM teste_publico\.cad_forn/, [{ nome: 'Transportadora Fictícia', site: 'https://rastreio.exemplo.ficticio' }]]);
    }
    const pedidoNoSim = () => estado().pedidos.find((x) => x.id === 'P4M-1013');

    test('nota não autorizada espera sem gastar tentativa; cancelada não vai', async () => {
        bancoRetorno({ n: nota({ situacao_nfe: 'N' }) });
        expect(await retorno.processarNota(conf(), null, 77)).toMatchObject({ ok: false, aguardar: true });
        regras.length = 0;
        bancoRetorno({ n: nota({ cancelada: 'S' }) });
        expect((await retorno.processarNota(conf(), null, 77)).nada).toBe(true);
    });

    test('nota autorizada vai pelo invoice com chave, série, número, XML e data; a etiqueta é gravada em etiqueta_nf_plug4market', async () => {
        bancoRetorno();
        const p = pedidoNoSim();
        p.saleChannel = '26'; p.status = 'APPROVED';
        const c = conf();
        const r = await retorno.processarNota(c, cliente(c), 77);
        expect(r.ok).toBe(true);
        expect(p.status).toBe('INVOICED');
        expect(p.invoices[0]).toMatchObject({ nfeNumber: '1234', nfeSerialNumber: '1', nfeAccessKey: '4'.repeat(44), xml: '(recebido)' });
        expect(etiquetas).toHaveLength(1);
        expect(etiquetas[0].nota).toBe(77);
        expect(Buffer.isBuffer(etiquetas[0].etiqueta) && etiquetas[0].etiqueta.toString('latin1').startsWith('%PDF')).toBe(true);
        expect(r.mensagem).toMatch(/etiqueta gravada/);
    });

    test('etiqueta ainda não disponível: aguarda com nota_enviada; na nova tentativa só busca a etiqueta (a nota não vai de novo)', async () => {
        bancoRetorno();
        const p = pedidoNoSim();
        p.saleChannel = '26'; p.status = 'APPROVED';
        await configSim({ etiquetaIndisponivel: 1 });
        const c = conf();
        const r1 = await retorno.processarNota(c, cliente(c), 77, { conteudo: '', data_cadastro: '2026-11-29 10:00:00' });
        expect(r1).toMatchObject({ ok: false, aguardar: true, conteudo: { nota_enviada: true, etiqueta_tentativas: 1 } });
        expect(etiquetas).toHaveLength(0);
        const invoices = () => chamadas().filter((x) => /invoice$/.test(x.rota)).length;
        expect(invoices()).toBe(1);
        const conteudo = JSON.stringify({ cadastro: '2026-11-29 10:00:00', aguardar: true, ...r1.conteudo });
        const r2 = await retorno.processarNota(c, cliente(c), 77, { conteudo, data_cadastro: '2026-11-29 10:00:00' });
        expect(r2.ok).toBe(true);
        expect(invoices()).toBe(1);
        expect(etiquetas).toHaveLength(1);
    });

    test('etiqueta indisponível depois do limite vira pendência para o usuário; canal sem etiqueta não busca', async () => {
        bancoRetorno();
        const p = pedidoNoSim();
        p.saleChannel = '26'; p.status = 'INVOICED';
        await configSim({ etiquetaIndisponivel: 5 });
        const c = conf();
        const conteudo = JSON.stringify({ cadastro: 'x', nota_enviada: true, etiqueta_tentativas: retorno.MAX_TENTATIVAS_ETIQUETA - 1 });
        expect(await retorno.processarNota(c, cliente(c), 77, { conteudo, data_cadastro: 'x' })).toMatchObject({ ok: false, definitivo: true });
        regras.length = 0;
        bancoRetorno({ p: pedidoSax({ canal: 101 }) });
        expect(retorno.pedeEtiqueta(c, { canal: 101 })).toBe(false);
        expect(retorno.pedeEtiqueta(conf({ flags: { recuperar_etiqueta_ao_faturar: false, imprimir_etiqueta_ao_faturar: false } }), { canal: 26 })).toBe(false);
    });

    test('confirmação (STATUS_PEDIDO) manda orderIdStore = código do pedido no SAX', async () => {
        regras.push([/FROM teste_principal\.cad_orca o\s+LEFT JOIN/, [pedidoSax({ plug4market_id: 'P4M-1003', situacao: 'AI' })]]);
        const c = conf();
        expect((await retorno.processarConfirmacao(c, cliente(c), 500)).ok).toBe(true);
        const p = estado().pedidos.find((x) => x.id === 'P4M-1003');
        expect([p.integratedStore, p.orderIdStore]).toEqual([true, '500']);
    });

    test('rastreio antes da nota no marketplace espera; depois vai com a transportadora e o site; entregue precisa da data', async () => {
        regras.push([/FROM teste_principal\.codigo_rastreamento WHERE CODIGO/, [{ codigo: 4, cod: 'BR123', nf: 77, orcamento: 500, entrega: null }]]);
        bancoRetorno();
        const c = conf();
        const p = pedidoNoSim();
        p.status = 'APPROVED';
        expect(await retorno.processarRastreio(c, cliente(c), 4)).toMatchObject({ aguardar: true });
        p.status = 'INVOICED';
        expect((await retorno.processarRastreio(c, cliente(c), 4)).ok).toBe(true);
        expect(p.shipment).toEqual({ trackingNumber: 'BR123', shippingCarrier: 'Transportadora Fictícia', trackingUrl: 'https://rastreio.exemplo.ficticio' });
        expect(await retorno.processarEntregue(c, cliente(c), 4)).toMatchObject({ aguardar: true });
    });
});

// ------------------------------------------------------------------------------------------------ fila

describe('Fila', () => {
    const linha = (extra = {}) => ({ id: 1, objeto: 'ESTOQUE_PRODUTO', id_objeto: 5, empresa: 1, prioridade: 3, resultado: null, conteudo: '', data_cadastro: '2026-11-29 10:00:00', data_integracao: null, ...extra });

    test('situação: aguardando, com erro, esgotada, só pelo desktop (objeto que a web não conhece) e espera crescente', () => {
        expect(fila.situacao(linha())).toBe('aguardando');
        expect(fila.situacao(linha({ objeto: 'PRODUTO' }))).toBe('aguardando'); // catálogo pela web desde a etapa 6b
        expect(fila.situacao(linha({ objeto: 'PRECO_PADRONIZADO' }))).toBe('catalogo');
        const c = (t) => JSON.stringify({ cadastro: '2026-11-29 10:00:00', tentativas: t });
        expect(fila.situacao(linha({ resultado: 'x', conteudo: c(2) }))).toBe('com_erro');
        expect(fila.situacao(linha({ resultado: 'x', conteudo: c(5) }))).toBe('esgotada');
        // renovada pelo SAX depois do erro: tentativas voltam a zero
        expect(fila.tentativasDe(linha({ conteudo: c(5), data_cadastro: '2026-11-29 11:00:00' }))).toBe(0);
        const agora = Date.parse('2026-11-29T10:10:00');
        expect(fila.podeTentar(linha({ resultado: 'x', conteudo: c(1), data_integracao: '2026-11-29 10:06:00' }), { agora })).toBe(false);
        expect(fila.podeTentar(linha({ resultado: 'x', conteudo: c(1), data_integracao: '2026-11-29 10:04:00' }), { agora })).toBe(true);
        expect(fila.podeTentar(linha({ objeto: 'FOTO_PRODUTO' }), { manual: true })).toBe(true);
        expect(fila.podeTentar(linha({ objeto: 'PRECO_PADRONIZADO' }), { manual: true })).toBe(false);
    });

    test('processar: sucesso apaga; erro conta tentativa; a 5ª esgota e avisa no sino (433.74 e supervisores); aguardar não gasta', async () => {
        let linhas = [
            linha({ id: 1, objeto: 'STATUS_PEDIDO', id_objeto: 500 }),
            linha({ id: 2, objeto: 'ESTOQUE_PRODUTO', id_objeto: 5, resultado: 'erro', conteudo: JSON.stringify({ cadastro: '2026-11-29 10:00:00', tentativas: 4 }), data_integracao: '2026-11-29 00:00:00' }),
            linha({ id: 3, objeto: 'NOTA_FISCAL', id_objeto: 77 }),
            linha({ id: 4, objeto: 'PRECO_PADRONIZADO', id_objeto: 5 }), // só o desktop envia: a web pula
        ];
        regras.push([/GET_LOCK/, [{ ok: 1 }]]);
        regras.push([/FROM teste_principal\.pendencias_integracao WHERE API = 'PLUG4MARKET'/, () => linhas]);
        regras.push([/FROM teste_principal\.cad_orca o\s+LEFT JOIN/, [{ codigo: 500, plug4market: 'S', plug4market_id: 'P4M-1003', canal: 101, registro: 9 }]]);
        regras.push([/FROM teste_principal\.cad_nf n LEFT JOIN/, [{ codigo: 77, pedido: 500, numero: 1, situacao_nfe: 'N', cancelada: 'N' }]]);
        regras.push([/FROM teste_publico\.produto_plug4market_anuncio/, [{ id: 1, integrar: 'S', sku: 'NAO-EXISTE', tipo_saldo: 'DISPONIVEL', saldo_fixo: 3 }]]);
        regras.push([/FROM teste_publico\.cad_prod p LEFT JOIN teste_publico\.grades/, [{ grade: 0 }]]);
        regras.push([/FROM teste_publico\.cad_vend v/, [{ usuario: 7 }, { usuario: 8 }]]);
        const c = conf();
        const r = await fila.processar({ empresaId: 1, configuracoes: () => c, http: cliente });
        expect(r).toMatchObject({ processadas: 3, enviadas: 1, erros: 1, aguardando: 1 });
        expect(executadas.some((e) => /DELETE FROM teste_principal\.pendencias_integracao WHERE ID = :id/.test(e.sql) && e.repl.id === 1)).toBe(true);
        const upd = executadas.filter((e) => /UPDATE teste_principal\.pendencias_integracao SET RESULTADO/.test(e.sql));
        const erro = JSON.parse(upd.find((e) => e.repl.id === 2).repl.json);
        const espera = JSON.parse(upd.find((e) => e.repl.id === 3).repl.json);
        expect([erro.tentativas, espera.tentativas, espera.aguardar]).toEqual([5, 0, true]);
        expect(notificacao.criar).toHaveBeenCalledTimes(2);
        expect(notificacao.criar.mock.calls[0][1]).toMatchObject({ tipo: 'PLUG4MARKET_FILA', link: 'param/integracoes/xkey-marketplace/1' });
        expect(executadas.find((e) => /FROM teste_publico\.cad_vend v/.test(e.sql)).sql).toMatch(/433\.74/);
        linhas = [];
    });

    test('empresa processada pelo desktop: a rotina não envia (o reenvio manual explica)', async () => {
        regras.push([/GET_LOCK/, [{ ok: 1 }]]);
        regras.push([/FROM teste_principal\.pendencias_integracao WHERE API = 'PLUG4MARKET'/, [linha()]]);
        const desktop = conf({ processadoPor: 'DESKTOP' });
        expect((await fila.processar({ configuracoes: () => desktop, http: cliente })).processadas).toBe(0);
        const m = await fila.processar({ ids: [1], manual: true, configuracoes: () => desktop, http: cliente });
        expect(m.itens[0].mensagem).toMatch(/SAX desktop/);
    });

    test('rodada: importa os pedidos ANTES da varredura e da fila (estoque já com os pedidos novos)', async () => {
        const ordem = [];
        const pedidos = require('../../services/integracao/plug4market/pedidos');
        const importar = jest.spyOn(pedidos, 'importar').mockImplementation(async () => { ordem.push('pedidos'); return { lidos: 0 }; });
        const varrer = jest.spyOn(retorno, 'varrer').mockImplementation(async () => { ordem.push('varredura'); return {}; });
        regras.push([/GET_LOCK/, () => { ordem.push('fila'); return [{ ok: 1 }]; }]);
        await fila.rodada(conf({ flags: { sincronizar_pedidos: true } }));
        expect(ordem).toEqual(['pedidos', 'varredura', 'fila']);
        ordem.length = 0;
        await fila.rodada(conf({ flags: { sincronizar_pedidos: false } }));
        expect(ordem).toEqual(['varredura', 'fila']);
        importar.mockRestore(); varrer.mockRestore();
    });

    test('cron: a rodada só é agendada com PLUG4MARKET_AGENDADO=S e nunca com SAX_SEM_CRON', () => {
        const cron = require('../../services/integracao/plug4market/cron');
        expect(cron.TAREFAS.map((t) => t.nome)).toEqual(['rodada']);
        expect(cron.ligado({})).toBe(false);
        expect(cron.ligado({ PLUG4MARKET_AGENDADO: 'S' })).toBe(true);
        expect(cron.ligado({ PLUG4MARKET_AGENDADO: 'S', SAX_SEM_CRON: '1' })).toBe(false);
    });
});

// ------------------------------------------------------------------------------------------------ rotas da fila

describe('Rotas da fila', () => {
    const negar = (...codigos) => helper.verificarPermissao.mockImplementation(async (c) => !codigos.includes(c));

    test('403 com o caminho da permissão do desktop (433.74 / 433.76) e 404 para empresa não liberada', async () => {
        negar('433.74');
        const r = await pedir(filaCtl.reenviar, { params: { id: '1' }, body: { ids: [1] } });
        expect(r.status).toBe(403);
        expect(r.corpo.message).toMatch(/433\.74/);
        negar('433.76');
        expect((await pedir(filaCtl.excluir, { params: { id: '1' }, body: { ids: [1] } })).status).toBe(403);
        helper.verificarPermissao.mockImplementation(async () => true);
        expect((await pedir(filaCtl.listar, { params: { id: '2' } })).status).toBe(404);
    });

    test('422 sem pendências escolhidas; 409 com pendência só do desktop; excluir grava auditoria e marca o retorno', async () => {
        expect((await pedir(filaCtl.reenviar, { params: { id: '1' }, body: { ids: [] } })).status).toBe(422);
        regras.push([/FROM teste_principal\.pendencias_integracao WHERE API = 'PLUG4MARKET' AND EMPRESA_ID/, [{ id: 4, objeto: 'PRECO_PADRONIZADO', id_objeto: 5, conteudo: '', data_cadastro: 'x' }]]);
        expect((await pedir(filaCtl.reenviar, { params: { id: '1' }, body: { ids: [4] } })).status).toBe(409);
        regras.length = 0;
        regras.push([/FROM teste_principal\.pendencias_integracao WHERE API = 'PLUG4MARKET' AND EMPRESA_ID/, [{ id: 5, objeto: 'NOTA_FISCAL', id_objeto: 77, resultado: 'x', conteudo: '', data_cadastro: 'x' }]]);
        const r = await pedir(filaCtl.excluir, { params: { id: '1' }, body: { ids: [5] } });
        expect(r.status).toBe(200);
        expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'pendencias_integracao', acao: 'E' }));
        expect(executadas.some((e) => /RETORNO_NOTA_ID = GREATEST/.test(e.sql))).toBe(true);
    });

    test('"Sincronizar agora" sem a 433.75 não lê os pedidos (só a fila)', async () => {
        negar('433.75');
        const configuracao = require('../../services/integracao/plug4market/configuracao');
        const c = conf({ flags: { sincronizar_pedidos: true } });
        const spyConf = jest.spyOn(configuracao, 'configuracao').mockImplementation(async () => c);
        const spyRodada = jest.spyOn(fila, 'rodada').mockImplementation(async (x, o) => ({ pedidos: o.pedidos ? { lidos: 1 } : null, varredura: {}, fila: { processadas: 0, enviadas: 0, erros: 0, aguardando: 0 } }));
        const r = await pedir(filaCtl.sincronizar, { params: { id: '1' } });
        expect(r.status).toBe(200);
        expect(spyRodada.mock.calls[0][1].pedidos).toBe(false);
        expect(r.corpo.message).toMatch(/falta a permissão 433\.75/);
        spyConf.mockRestore(); spyRodada.mockRestore();
    });
});
