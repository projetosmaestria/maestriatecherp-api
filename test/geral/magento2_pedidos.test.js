/*
 * Magento 2 — importação de pedidos (services/integracao/magento2/conversao.js e pedidos.js), sem banco e sem rede:
 * situação (pago → AI, pendente → EA, cancelado), cliente novo/existente/visitante, SKU ambíguo, item não encontrado,
 * frete e transportadora, pagamento sem de-para, idempotência, orçamento pago vira pedido, cancelamento (antes e depois de
 * faturado), novas tentativas e a trava WEB/desktop. Os pedidos vêm do simulador do demo (demo/magento2_simulado.js).
 * Rodar: npx jest test/geral/magento2_pedidos.test.js
 */
const linhas = new Map(); // pedido_magento2 por "empresa:entity"
const sqls = [];
let skus = {};
let clientes = [];
let transportadoras = {};
let proximoId = 1;

function mockResponder(sql, r = {}) {
    sqls.push({ sql, r });
    if (/INSERT INTO teste_principal\.pedido_magento2/.test(sql)) {
        const k = `${r.empresa}:${r.entity}`;
        const atual = linhas.get(k);
        if (atual) Object.assign(atual, { STATUS_MAGENTO: r.status, STATE_MAGENTO: r.state });
        else linhas.set(k, { ID: proximoId++, EMPRESA_ID: r.empresa, ENTITY_ID: r.entity, INCREMENT_ID: r.increment, SITUACAO: 'P', TENTATIVAS: 0, PEDIDO_ID: null, PENDENCIA: null, UPDATED_AT_MAGENTO: null, VERSAO_PEDIDO: null, PROXIMA_TENTATIVA: null });
        return [1, 1];
    }
    if (/FROM teste_principal\.pedido_magento2 WHERE EMPRESA_ID = :empresa AND ENTITY_ID = :entity/.test(sql)) {
        const l = linhas.get(`${r.empresa}:${r.entity}`);
        return l ? [{ ...l, PODE_TENTAR: l.PROXIMA_TENTATIVA && l.PROXIMA_TENTATIVA <= '2000-01-01' ? 'S' : 'N' }] : [];
    }
    if (/^UPDATE teste_principal\.pedido_magento2 SET/.test(sql.trim())) {
        const l = [...linhas.values()].find((x) => x.ID === r.id);
        if (l) for (const [k, v] of Object.entries(r)) if (k !== 'id') l[k] = v;
        return [{}, 1];
    }
    if (/produto_magento2_ids/.test(sql)) return Object.entries(skus).filter(([s]) => (r.skus || []).includes(s)).flatMap(([sku, ps]) => ps.map((produto) => ({ sku, produto, ativo: 'S' })));
    if (/FROM teste_publico\.cad_forn WHERE TRIM\(MAGENTO2_ID\)/.test(sql)) {
        const c = (r.metodos || []).map((m) => transportadoras[m]).find(Boolean);
        return c ? [{ codigo: c }] : [];
    }
    if (/FROM teste_publico\.cad_clie/.test(sql)) return clientes.filter((c) => c.doc.replace(/\D/g, '') === r.d);
    if (/SELECT TOTAL_GERAL AS total FROM teste_principal\.cad_orca/.test(sql)) return [{ total: 100 }];
    if (/FROM teste_financeiro\.tip_rece WHERE CODIGO IN/.test(sql)) return (r.ids || []).map((codigo) => ({ codigo, cartao: codigo === 6 ? 'S' : 'N', dias_compensacao: 30 }));
    if (/SITUACAO = 'E' AND TENTATIVAS </.test(sql)) return [];
    return [];
}

jest.mock('../../databases/sq_principal', () => ({
    transaction: jest.fn(async (fn) => fn('TX')),
    query: jest.fn(async (sql, o = {}) => mockResponder(sql, o.replacements || {})),
}));
jest.mock('../../utils/banco_empresa', () => ({
    ...jest.requireActual('../../utils/banco_empresa'), multiEmpresa: () => false, banco: (n) => `teste_${n}`, prefixo: () => 'teste',
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../services/geral/cliente', () => ({ create: jest.fn(async () => ({ codigo: 900 })), update: jest.fn(async () => ({})) }));
jest.mock('../../models/geral/cliente', () => ({ rawAttributes: { nome: { allowNull: false, type: { key: 'STRING' } }, limite_credito: { allowNull: false, type: { key: 'DECIMAL' } } } }));
jest.mock('../../utils/parametros_cliente', () => ({ regras: async () => ({}) }));
jest.mock('../../services/vendas/pedido_versao', () => ({ calcular: jest.fn(async () => ({ versao: 'EA.aaaa' })) }));
jest.mock('../../services/fiscal/tributacao/transacao_venda', () => ({ codigoDoParametro: jest.fn(async () => 1) }));
jest.mock('../../services/precos', () => ({ bloqueio: { conferir: jest.fn(async () => []) } }));
jest.mock('../../controllers/vendas/pedido_venda_parametros', () => ({ preencherPadroes: jest.fn(async () => {}) }));
jest.mock('../../controllers/vendas/pedido_venda_gravacao', () => {
    const r2 = (v) => Math.round(v * 100) / 100;
    return {
        interno: {
            inserir: jest.fn(async () => 500),
            atualizar: jest.fn(async () => {}),
            gravarProdutos: jest.fn(async () => {}),
            gravarParcelas: jest.fn(async () => {}),
            gravarImpostosItens: jest.fn(async () => {}),
            validarCodigos: jest.fn(async () => {}),
            resumoParaLog: jest.fn(async () => ({ situacao: 'x' })),
            ratearDesconto: jest.fn((itens, total) => { const atual = itens.reduce((s, i) => s + i.desconto, 0); if (itens.length) itens[0].desconto = r2(itens[0].desconto + total - atual); }),
            totais: (p) => ({ TOTAL_PRODUTOS: r2(p.reduce((s, i) => s + i.bruto, 0)), DESC_PROD: r2(p.reduce((s, i) => s + i.desconto, 0)), TOTAL_SERVICOS: 0, DESC_SERV: 0 }),
            calcularImpostos: jest.fn(async (_req, { efetivo, produtos }) => ({
                cabecalho: {}, avisos: [],
                totalGeral: r2(produtos.reduce((s, i) => s + i.bruto - i.desconto, 0) + (efetivo.VALOR_FRETE || 0) + (efetivo.OUTRAS_DESPESAS || 0) + (efetivo.ADIC_FINANCEIRO || 0)),
            })),
        },
    };
});
jest.mock('../../controllers/vendas/pedido_venda', () => ({
    interno: {
        agora: () => ({ data: '2026-11-19', hora: '10:00:00' }), paraLatin1: (t) => t, dataBr: (d) => d, entidade: () => 'Pedido de venda',
        LOG: { tabela: 'cad_orca', rotulos: {} }, SITUACOES: { EA: 'Em aberto', AI: 'Aprovado', CA: 'Cancelado' },
        registroParaAcao: jest.fn(async () => null), executar: jest.fn(async () => {}), gravarObservacao: jest.fn(async () => {}),
    },
}));

const { montarPedido } = require('../../demo/magento2_simulado');
const conversao = require('../../services/integracao/magento2/conversao');
const pedidos = require('../../services/integracao/magento2/pedidos');
const gravacao = require('../../controllers/vendas/pedido_venda_gravacao').interno;
const vendas = require('../../controllers/vendas/pedido_venda').interno;
const clienteService = require('../../services/geral/cliente');
const versao = require('../../services/vendas/pedido_versao');
const auditoria = require('../../utils/auditoria');
const transacaoVenda = require('../../services/fiscal/tributacao/transacao_venda');

const AGORA = Date.parse('2026-11-01T12:00:00Z');
const SKUS = ['MAG-CAM-001', 'MAG-CAL-002', 'MAG-TEN-003', 'MAG-BON-004', 'MAG-MOC-005', 'MAG-GAR-006'];
const conf = (extra = {}) => ({
    id: 1, empresaId: 1, ativo: true, processadoPor: 'WEB', atributoDocumento: 'cpf', vendedorPadrao: 2, setorPedido: 1, tabelaPrecoPedido: null,
    transportadoraPadrao: null, transportadoraPorEstado: false, fretePedido: 'C', formaPagamentoPadrao: null, tipoRecebimentoPadrao: 5, websiteId: null, ...extra,
});
const REGRAS = { depara: { pagarme_creditcard: { tipo_recebimento_id: 6 }, pagarme_pix: { tipo_recebimento_id: 5 }, pagarme_billet: { tipo_recebimento_id: 5 } }, tipoPadrao: 5, tipos: { 5: { cartao: false, dias_compensacao: 0 }, 6: { cartao: true, dias_compensacao: 30 } }, formas: {} };
const ctx = (extra = {}) => ({ http: { chamar: jest.fn(async () => ({})) }, regras: REGRAS, ...extra });
const inseriu = () => gravacao.inserir.mock.calls.map((c) => c[1]);
const linha = (entity) => linhas.get(`1:${entity}`);

beforeEach(() => {
    jest.clearAllMocks();
    linhas.clear(); sqls.length = 0; proximoId = 1;
    skus = Object.fromEntries(SKUS.map((s, i) => [s, [i + 1]]));
    clientes = []; transportadoras = {};
    gravacao.inserir.mockImplementation(async () => 500);
    versao.calcular.mockImplementation(async () => ({ versao: 'EA.aaaa' }));
    transacaoVenda.codigoDoParametro.mockImplementation(async () => 1);
    vendas.registroParaAcao.mockImplementation(async () => null);
});

describe('Conversão do pedido da loja (pura)', () => {
    test('situação: processing é pago, new é pendente, canceled e closed são cancelados', () => {
        expect(conversao.situacaoDaLoja({ state: 'processing', status: 'processing' })).toBe('pago');
        expect(conversao.situacaoDaLoja({ state: 'new', status: 'pending', grand_total: 10, total_paid: 0 })).toBe('pendente');
        expect(conversao.situacaoDaLoja({ state: 'canceled' })).toBe('cancelado');
        expect(conversao.situacaoDaLoja({ state: 'closed' })).toBe('cancelado');
        expect(conversao.situacaoSax('pago')).toBe('AI');
        expect(conversao.situacaoSax('pendente')).toBe('EA');
    });
    test('CPF/CNPJ: taxvat, depois vat_id do endereço, depois o atributo do cliente; inválido não vale', () => {
        const p = montarPedido(0, AGORA);
        expect(conversao.documentoDoPedido(p).origem).toBe('customer_taxvat');
        const semTaxvat = { ...p, customer_taxvat: '', billing_address: { ...p.billing_address, vat_id: '11.222.333/0001-81' } };
        expect(conversao.documentoDoPedido(semTaxvat)).toMatchObject({ documento: '11222333000181', origem: 'billing_address.vat_id' });
        const semNada = { ...p, customer_taxvat: '', billing_address: { vat_id: '' }, extension_attributes: {} };
        expect(conversao.documentoDoPedido(semNada).documento).toBe('');
        expect(conversao.documentoDoPedido(semNada, { custom_attributes: [{ attribute_code: 'documento', value: '529.982.247-25' }] }, 'documento').documento).toBe('52998224725');
        expect(conversao.documentoDoPedido({ customer_taxvat: '123' })).toMatchObject({ documento: '', invalido: '123' });
    });
    test('grade: entra a variação (filho) com o preço do pai; bundle de preço fixo divide o valor entre os filhos', () => {
        const itens = conversao.itens({ items: [
            { item_id: 1, sku: 'CAM-AZ-M', product_type: 'configurable', qty_ordered: 2, price: 64.9 },
            { item_id: 2, sku: 'CAM-AZ-M', product_type: 'simple', qty_ordered: 2, price: 0, parent_item_id: 1 },
            { item_id: 3, sku: 'KIT', product_type: 'bundle', qty_ordered: 1, price: 100, row_total: 100 },
            { item_id: 4, sku: 'A', product_type: 'simple', qty_ordered: 1, price: 0, parent_item_id: 3 },
            { item_id: 5, sku: 'B', product_type: 'simple', qty_ordered: 3, price: 0, parent_item_id: 3 },
        ] });
        expect(itens.map((i) => [i.sku, i.quantidade, i.unitario])).toEqual([['CAM-AZ-M', 2, 64.9], ['A', 1, 25], ['B', 3, 25]]);
        expect(itens[1].bundle.sku).toBe('KIT');
    });
    test('frete, loja e endereço do pedido', () => {
        const p = montarPedido(1, AGORA);
        expect(conversao.frete(p)).toMatchObject({ valor: 19.9, metodo: 'transportadora_padrao' });
        expect(conversao.chavesDaLoja(p)).toContain('Loja Demonstração Loja Principal Português');
        expect(conversao.endereco(p.billing_address)).toMatchObject({ endereco: 'Rua das Palmeiras', numero: '101', bairro: 'Centro', estado: 'PR', cep: '80010-000' });
    });
});

describe('Importação de um pedido', () => {
    test('pedido pago entra como pedido aprovado (AI), com transação, frete, setor, vendedor e parcelas', async () => {
        const p = montarPedido(1, AGORA); // PIX pago
        const r = await pedidos.processarPedido(conf(), p, ctx());
        expect(r).toMatchObject({ resultado: 'importado', pedido_id: 500, situacao: 'AI' });
        const cab = inseriu()[0];
        expect(cab).toMatchObject({ SITUACAO: 'AI', TIPO: '1', FILIAL: 1, CLIENTE: 900, VENDEDOR: 2, SETOR: 1, TRANSACAO: 1, VALOR_FRETE: 19.9, FRETE: 'C', MAGENTO2: 'S', MAGENTO2_ID: p.entity_id, ID_INTERNA: p.increment_id });
        expect(cab.DATA_PEDIDO).toBe('2026-11-19');
        expect(gravacao.gravarParcelas.mock.calls[0][1]).toEqual([expect.objectContaining({ tipo_receb: 5, valor: p.grand_total })]);
        expect(linha(p.entity_id)).toMatchObject({ SITUACAO: 'I', PEDIDO_ID: 500, VERSAO_PEDIDO: 'EA.aaaa' });
        expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'cad_orca', acao: 'I', registroId: 500 }));
    });
    test('pendente de pagamento (boleto) entra como orçamento (EA), sem datas de pedido; não exige transação', async () => {
        transacaoVenda.codigoDoParametro.mockImplementation(async () => 0);
        const p = montarPedido(2, AGORA);
        await pedidos.processarPedido(conf(), p, ctx());
        expect(inseriu()[0]).toMatchObject({ SITUACAO: 'EA' });
        expect(inseriu()[0].DATA_PEDIDO).toBeUndefined();
    });
    test('pago sem transação de venda: erro com a pendência, nada gravado', async () => {
        transacaoVenda.codigoDoParametro.mockImplementation(async () => 0);
        const r = await pedidos.processarPedido(conf(), montarPedido(1, AGORA), ctx());
        expect(r.resultado).toBe('erro');
        expect(r.pendencia).toMatch(/transação/);
        expect(gravacao.inserir).not.toHaveBeenCalled();
    });
    test('cliente existente pelo CPF (com formatação): não cadastra de novo e só preenche o que está vazio', async () => {
        const p = montarPedido(1, AGORA);
        const doc = p.customer_taxvat;
        clientes = [{ codigo: 77, nome: 'Já Cadastrado', doc: `${doc.slice(0, 3)}.${doc.slice(3, 6)}.${doc.slice(6, 9)}-${doc.slice(9)}`, email: 'antigo@exemplo.com.br', telefone: '', celular: '', endereco: 'Rua Antiga', cidade: 'Curitiba' }];
        await pedidos.processarPedido(conf(), p, ctx());
        expect(clienteService.create).not.toHaveBeenCalled();
        const novos = clienteService.update.mock.calls[0][0];
        expect(novos.codigo).toBe(77);
        expect(novos.email).toBeUndefined(); // já tinha
        expect(novos.endereco).toBeUndefined(); // já tinha endereço
        expect(novos.celular || novos.telefone).toBeTruthy();
        expect(inseriu()[0].CLIENTE).toBe(77);
    });
    test('cliente novo é cadastrado pelo serviço de clientes, com auditoria', async () => {
        await pedidos.processarPedido(conf(), montarPedido(1, AGORA), ctx());
        expect(clienteService.create).toHaveBeenCalledWith(expect.objectContaining({ tipo: 'F', nome: 'Bruno Teixeira Lima', pais: '1058', ativo: 'S', limite_credito: 0 }));
        expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'cad_clie', acao: 'I', registroId: 900 }));
    });
    test('visitante (sem conta na loja) é aceito', async () => {
        const p = montarPedido(3, AGORA);
        expect(p.customer_id).toBeNull();
        const r = await pedidos.processarPedido(conf(), p, ctx());
        expect(r.resultado).toBe('importado');
        expect(clienteService.create.mock.calls[0][0].nome).toBe('Diego Fontes Andrade');
    });
    test('SKU ligado a dois produtos: erro "SKU ambíguo", nada gravado e o cliente não é cadastrado', async () => {
        skus['MAG-CAL-002'] = [2, 9];
        const p = montarPedido(1, AGORA); // MAG-CAL-002 + MAG-MOC-005
        const r = await pedidos.processarPedido(conf(), p, ctx());
        expect(r.resultado).toBe('erro');
        expect(r.pendencia).toMatch(/MAG-CAL-002 ligado a mais de um produto \(2, 9\)/);
        expect(gravacao.inserir).not.toHaveBeenCalled();
        expect(clienteService.create).not.toHaveBeenCalled();
        expect(linha(p.entity_id)).toMatchObject({ SITUACAO: 'E', TENTATIVAS: 1 });
    });
    test('item não encontrado: o pedido não é gravado pela metade', async () => {
        delete skus['MAG-MOC-005'];
        const r = await pedidos.processarPedido(conf(), montarPedido(1, AGORA), ctx());
        expect(r.pendencia).toMatch(/Produto não encontrado: SKU MAG-MOC-005/);
        expect(gravacao.inserir).not.toHaveBeenCalled();
        expect(gravacao.gravarProdutos).not.toHaveBeenCalled();
    });
    test('frete: transportadora pelo método de envio da loja; sem cadastro, a padrão da integração', async () => {
        transportadoras = { transportadora_padrao: 44 };
        await pedidos.processarPedido(conf({ transportadoraPadrao: 55 }), montarPedido(1, AGORA), ctx());
        expect(inseriu()[0].TRANSPORTADORA).toBe(44);
        transportadoras = {};
        linhas.clear();
        await pedidos.processarPedido(conf({ transportadoraPadrao: 55, fretePedido: 'F' }), montarPedido(1, AGORA), ctx());
        expect(inseriu()[1]).toMatchObject({ TRANSPORTADORA: 55, FRETE: 'F' });
    });
    test('pagamento: cartão em 3x vira 3 parcelas e os juros da loja entram como acréscimo', async () => {
        const p = montarPedido(0, AGORA); // pagarme_creditcard 3x com juros
        await pedidos.processarPedido(conf(), p, ctx());
        expect(gravacao.gravarParcelas.mock.calls[0][1]).toHaveLength(3);
        expect(inseriu()[0].ADIC_FINANCEIRO).toBeGreaterThan(0);
    });
    test('método sem de-para: importa com o tipo padrão e fica a pendência (não bloqueia)', async () => {
        const p = montarPedido(4, AGORA); // loja_credito_cliente
        const r = await pedidos.processarPedido(conf(), p, ctx());
        expect(r).toMatchObject({ resultado: 'importado', pendencia: 'Método de pagamento sem de-para' });
        expect(linha(p.entity_id)).toMatchObject({ SITUACAO: 'I', PENDENCIA: 'Método de pagamento sem de-para' });
    });
    test('vendedor e setor ausentes: erro com as duas pendências juntas', async () => {
        const r = await pedidos.processarPedido(conf({ vendedorPadrao: null, setorPedido: null }), montarPedido(1, AGORA), ctx());
        expect(r.pendencia).toMatch(/Sem vendedor.*Sem setor/);
    });
});

describe('Idempotência, atualização e cancelamento', () => {
    test('o mesmo pedido duas vezes não duplica', async () => {
        const p = montarPedido(1, AGORA);
        await pedidos.processarPedido(conf(), p, ctx());
        const r = await pedidos.processarPedido(conf(), p, ctx());
        expect(r.resultado).toBe('sem_mudanca');
        expect(gravacao.inserir).toHaveBeenCalledTimes(1);
    });
    test('outra execução já gravou (linha travada com PEDIDO_ID): não insere de novo', async () => {
        const p = montarPedido(1, AGORA);
        await pedidos.processarPedido(conf(), p, ctx());
        linha(p.entity_id).SITUACAO = 'P';
        linha(p.entity_id).UPDATED_AT_MAGENTO = null;
        const salvo = linha(p.entity_id).PEDIDO_ID;
        linha(p.entity_id).PEDIDO_ID = null;
        // na transação a linha volta com o pedido gravado pela outra execução
        const db = require('../../databases/sq_principal');
        db.transaction.mockImplementationOnce(async (fn) => { linha(p.entity_id).PEDIDO_ID = salvo; return fn('TX'); });
        const r = await pedidos.processarPedido(conf(), p, ctx());
        expect(r.resultado).toBe('sem_mudanca');
        expect(gravacao.inserir).toHaveBeenCalledTimes(1);
    });
    test('orçamento pago depois na loja vira pedido aprovado, se não foi alterado no SAX', async () => {
        const p = montarPedido(2, AGORA);
        await pedidos.processarPedido(conf(), p, ctx());
        vendas.registroParaAcao.mockImplementation(async () => ({ situacao: 'EA' }));
        const pago = { ...p, state: 'processing', status: 'processing', total_paid: p.grand_total, updated_at: '2026-11-02 10:00:00' };
        const r = await pedidos.processarPedido(conf(), pago, ctx());
        expect(r.resultado).toBe('aprovado');
        expect(vendas.executar.mock.calls[0][0]).toMatch(/SET SITUACAO = 'AI'/);
    });
    test('orçamento pago, mas alterado no SAX depois da importação: pendência, não aprova', async () => {
        const p = montarPedido(2, AGORA);
        await pedidos.processarPedido(conf(), p, ctx());
        versao.calcular.mockImplementation(async () => ({ versao: 'EA.outra' }));
        vendas.registroParaAcao.mockImplementation(async () => ({ situacao: 'EA' }));
        const r = await pedidos.processarPedido(conf(), { ...p, state: 'processing', status: 'processing', total_paid: p.grand_total, updated_at: '2026-11-02 10:00:00' }, ctx());
        expect(r).toMatchObject({ resultado: 'pendencia' });
        expect(r.pendencia).toMatch(/alterado no SAX/);
        expect(vendas.executar).not.toHaveBeenCalled();
    });
    test('cancelado na loja: cancela no SAX o pedido não faturado (CA, motivo nas observações)', async () => {
        const p = montarPedido(1, AGORA);
        await pedidos.processarPedido(conf(), p, ctx());
        vendas.registroParaAcao.mockImplementation(async () => ({ situacao: 'AI', faturado: 0, separado: 0, separacao: 'N' }));
        const r = await pedidos.processarPedido(conf(), { ...p, state: 'canceled', status: 'canceled', updated_at: '2026-11-02 10:00:00' }, ctx());
        expect(r.resultado).toBe('cancelado');
        expect(vendas.executar.mock.calls[0][0]).toMatch(/SET SITUACAO = 'CA', DATA_CANCELAMENTO/);
        expect(vendas.gravarObservacao.mock.calls[0][2]).toMatch(/Motivo do cancelamento : pedido \d+ cancelado na loja Magento 2/);
        expect(linha(p.entity_id).SITUACAO).toBe('C');
    });
    test('cancelado na loja depois de faturado no SAX: pendência, nada é cancelado', async () => {
        const p = montarPedido(1, AGORA);
        await pedidos.processarPedido(conf(), p, ctx());
        vendas.registroParaAcao.mockImplementation(async () => ({ situacao: 'FI', faturado: 3, separado: 0, separacao: 'N' }));
        const r = await pedidos.processarPedido(conf(), { ...p, state: 'canceled', status: 'canceled', updated_at: '2026-11-02 10:00:00' }, ctx());
        expect(r.pendencia).toMatch(/já foi faturado/);
        expect(vendas.executar).not.toHaveBeenCalled();
        expect(linha(p.entity_id)).toMatchObject({ SITUACAO: 'I' });
    });
    test('cancelado antes de entrar no SAX: só registra (C), sem pedido', async () => {
        const p = montarPedido(9, AGORA);
        const r = await pedidos.processarPedido(conf(), p, ctx());
        expect(r.resultado).toBe('cancelado');
        expect(gravacao.inserir).not.toHaveBeenCalled();
    });
    test('novas tentativas: espera crescente e, na 5ª, para (só manual)', async () => {
        delete skus['MAG-MOC-005'];
        const p = montarPedido(1, AGORA);
        for (let i = 1; i <= 5; i += 1) await pedidos.processarPedido(conf(), p, ctx({ forcar: true }));
        expect(linha(p.entity_id)).toMatchObject({ SITUACAO: 'E', TENTATIVAS: 5, PROXIMA_TENTATIVA: null });
        // sem mudança na loja e fora da hora: não tenta de novo sozinho
        const r = await pedidos.processarPedido(conf(), p, ctx());
        expect(r.resultado).toBe('sem_mudanca');
    });
});

describe('Importação da empresa', () => {
    const http = (lista) => ({
        chamar: jest.fn(async (m, rota) => (rota === 'store/storeViews' ? [{ id: 1, website_id: 1 }, { id: 2, website_id: 9 }] : {})),
        listarTodos: jest.fn(async (rota, criterios, { aoReceberPagina }) => { await aoReceberPagina(lista, 1); return { items: lista }; }),
    });
    test('processada pelo desktop ou desligada: recusa (409) sem chamar a loja', async () => {
        const h = http([]);
        await expect(pedidos.importar(conf({ processadoPor: 'DESKTOP' }), { http: h })).rejects.toThrow(/SAX desktop/);
        await expect(pedidos.importar(conf({ ativo: false }), { http: h })).rejects.toThrow(/desligada/);
        expect(h.listarTodos).not.toHaveBeenCalled();
    });
    test('incremental pelo updated_at com folga, só das lojas do site, e grava a última leitura', async () => {
        const lista = [montarPedido(1, AGORA), montarPedido(2, AGORA)];
        const h = http(lista);
        const r = await pedidos.importar(conf({ websiteId: 1, ultimaLeituraPedidos: '2026-11-01 10:00:00' }), { http: h });
        expect(r).toMatchObject({ lidos: 2, importados: 2 });
        const [, criterios] = h.listarTodos.mock.calls[0];
        expect(criterios.filtros).toEqual([[{ campo: 'updated_at', valor: '2026-11-01 09:50:00', condicao: 'gteq' }], [{ campo: 'store_id', valor: [1], condicao: 'in' }]]);
        const maior = lista.map((p) => p.updated_at).sort().pop();
        expect(sqls.find((s) => /SET ULTIMA_LEITURA_PEDIDOS/.test(s.sql)).r.data).toBe(maior);
    });
});

describe('Pendência: texto curto para a grid', () => {
    test('junta sem repetir e corta em 200', () => {
        expect(pedidos.textoPendencia(['a', 'a', 'b'])).toBe('a · b');
        expect(pedidos.textoPendencia(['x'.repeat(300)])).toHaveLength(200);
        expect(pedidos.ajustarParcelas([{ valor: 1 }, { valor: 1 }, { valor: 1 }], 100).map((p) => p.valor)).toEqual([33.33, 33.33, 33.34]);
    });
});
