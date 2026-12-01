/*
 * Magento 2 — rotas dos pedidos importados (controllers/integracao/magento2_pedidos.js), sem banco e sem rede:
 * 403 (1014.01/315.01 consultar, 433.69 sincronizar/reprocessar, 433.70 descartar), 404 de empresa não liberada,
 * 422 (ids vazios, filtro avançado inválido), 409 (tudo ou nada; trava desktop) e auditoria do descarte.
 * Rodar: npx jest test/geral/magento2_pedidos_controller.test.js
 */
const mockExecutadas = [];
let mockLinhas = [];
jest.mock('../../databases/sq_principal', () => ({
    transaction: jest.fn(async (fn) => fn('TX')),
    query: jest.fn(async (sql, o = {}) => {
        mockExecutadas.push({ sql, r: o.replacements || {} });
        if (/COUNT\(\*\) total/.test(sql)) return [{ total: mockLinhas.length }];
        if (/FROM teste_principal\.pedido_magento2 p WHERE p\.ID IN/.test(sql)) return mockLinhas.filter((l) => (o.replacements.ids || []).includes(l.ID) && !/EMPRESA_ID IN \(1\)/.test('') && l.EMPRESA_ID === 1);
        if (/FROM teste_principal\.pedido_magento2 p/.test(sql)) return [];
        return [];
    }),
}));
jest.mock('../../utils/helper.util', () => ({
    ...jest.requireActual('../../utils/helper.util'),
    verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({
    ...jest.requireActual('../../utils/banco_empresa'), multiEmpresa: () => false, banco: (n) => `teste_${n}`, prefixo: () => 'teste',
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({
    liberada: jest.fn(async (req, f) => Number(f) === 1),
    condicao: jest.fn(async () => ' AND p.EMPRESA_ID IN (1)'),
}));
jest.mock('../../services/integracao/magento2/configuracao', () => ({ configuracao: jest.fn(async () => null) }));
jest.mock('../../services/integracao/magento2/pedidos', () => {
    const real = jest.requireActual('../../services/integracao/magento2/pedidos');
    return { ...real, importar: jest.fn(async () => ({ lidos: 2, importados: 2, aprovados: 0, cancelados: 0, com_erro: 0, com_pendencia: 0 })), reprocessar: jest.fn(async () => []) };
});

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const configuracao = require('../../services/integracao/magento2/configuracao');
const pedidos = require('../../services/integracao/magento2/pedidos');
const ctl = require('../../controllers/integracao/magento2_pedidos');

function pedir(fn, req) {
    return new Promise((ok) => {
        const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(d) { ok({ status: this.statusCode, corpo: d }); return this; } };
        Promise.resolve(fn({ userId: 7, headers: {}, params: {}, query: {}, body: {}, ...req }, res));
    });
}
const negar = (...codigos) => helper.verificarPermissao.mockImplementation(async (c) => !codigos.includes(c));
const gravou = () => mockExecutadas.some((e) => /^\s*(INSERT|UPDATE|DELETE)/i.test(e.sql));

beforeEach(() => {
    jest.clearAllMocks();
    mockExecutadas.length = 0;
    mockLinhas = [
        { ID: 1, EMPRESA_ID: 1, ENTITY_ID: 1001, INCREMENT_ID: '100000101', SITUACAO: 'E', PENDENCIA: 'Produto não encontrado', PEDIDO_ID: null },
        { ID: 2, EMPRESA_ID: 1, ENTITY_ID: 1002, INCREMENT_ID: '100000102', SITUACAO: 'I', PENDENCIA: null, PEDIDO_ID: 50 },
        { ID: 3, EMPRESA_ID: 1, ENTITY_ID: 1003, INCREMENT_ID: '100000103', SITUACAO: 'I', PENDENCIA: 'Método de pagamento sem de-para', PEDIDO_ID: 51 },
    ];
    helper.verificarPermissao.mockImplementation(async () => true);
    configuracao.configuracao.mockImplementation(async () => ({ empresaId: 1, ativo: true, processadoPor: 'WEB' }));
});

describe('Permissões', () => {
    test('listar sem 1014.01 nem 315.01: 403 com o caminho', async () => {
        negar('1014.01', '315.01');
        const r = await pedir(ctl.listar, {});
        expect(r.status).toBe(403);
        expect(r.corpo.message).toContain('1014 - Parâmetros das integrações');
    });
    test('sincronizar sem 433.69: 403 e não importa', async () => {
        negar('433.69');
        const r = await pedir(ctl.sincronizar, { params: { id: '1' } });
        expect(r.status).toBe(403);
        expect(r.corpo.message).toContain('Sincronizar Pedidos Magento2 (433.69)');
        expect(pedidos.importar).not.toHaveBeenCalled();
    });
    test('reprocessar sem 433.69: 403 e nada gravado', async () => {
        negar('433.69');
        const r = await pedir(ctl.reprocessar, { body: { ids: [1] } });
        expect(r.status).toBe(403);
        expect(gravou()).toBe(false);
    });
    test('descartar sem 433.70: 403, nada gravado e sem auditoria', async () => {
        negar('433.70');
        const r = await pedir(ctl.descartar, { body: { ids: [1] } });
        expect(r.status).toBe(403);
        expect(r.corpo.message).toContain('Excluir Pendências Magento2 (433.70)');
        expect(gravou()).toBe(false);
        expect(auditoria.registrar).not.toHaveBeenCalled();
    });
});

describe('Empresas liberadas (filiais)', () => {
    test('a listagem filtra pelas empresas liberadas', async () => {
        await pedir(ctl.listar, {});
        expect(mockExecutadas[0].sql).toContain('AND p.EMPRESA_ID IN (1)');
    });
    test('detalhe de pedido de empresa não liberada: 404', async () => {
        const r = await pedir(ctl.detalhe, { params: { id: '9' } });
        expect(r.status).toBe(404);
    });
    test('sincronizar empresa não liberada: 404', async () => {
        const r = await pedir(ctl.sincronizar, { params: { id: '2' } });
        expect(r.status).toBe(404);
        expect(pedidos.importar).not.toHaveBeenCalled();
    });
    test('reprocessar pedido de empresa não liberada: 404, nenhum reprocessado', async () => {
        mockLinhas.push({ ID: 4, EMPRESA_ID: 2, ENTITY_ID: 1, INCREMENT_ID: 'x', SITUACAO: 'E' });
        const r = await pedir(ctl.reprocessar, { body: { ids: [1, 4] } });
        expect(r.status).toBe(404);
        expect(pedidos.reprocessar).not.toHaveBeenCalled();
    });
});

describe('Validação e vínculos', () => {
    test('sem ids: 422', async () => {
        expect((await pedir(ctl.reprocessar, { body: {} })).status).toBe(422);
        expect((await pedir(ctl.descartar, { body: { ids: [] } })).status).toBe(422);
    });
    test('filtro avançado inválido: 422', async () => {
        const r = await pedir(ctl.listar, { query: { avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'nao_existe', operador: 'igual', valor: 1 }] }) } });
        expect(r.status).toBe(422);
    });
    test('descartar com um pedido sem pendência: 409, nada descartado (tudo ou nada)', async () => {
        const r = await pedir(ctl.descartar, { body: { ids: [1, 2] } });
        expect(r.status).toBe(409);
        expect(r.corpo.message).toContain('100000102');
        expect(gravou()).toBe(false);
    });
    test('reprocessar pedido importado sem pendência: 409', async () => {
        const r = await pedir(ctl.reprocessar, { body: { ids: [2] } });
        expect(r.status).toBe(409);
        expect(pedidos.reprocessar).not.toHaveBeenCalled();
    });
    test('integração processada pelo desktop: 409 ao sincronizar e ao reprocessar', async () => {
        const erro = new pedidos.ErroImportacao('Os pedidos desta empresa são importados pelo SAX desktop.');
        pedidos.importar.mockImplementationOnce(async () => { throw erro; });
        expect((await pedir(ctl.sincronizar, { params: { id: '1' } })).status).toBe(409);
        configuracao.configuracao.mockImplementation(async () => ({ empresaId: 1, ativo: true, processadoPor: 'DESKTOP' }));
        expect((await pedir(ctl.reprocessar, { body: { ids: [1] } })).status).toBe(409);
    });
});

describe('Descarte e auditoria', () => {
    test('com erro vira descartado; importado com pendência só perde o aviso; auditoria de cada um', async () => {
        const r = await pedir(ctl.descartar, { body: { ids: [1, 3] } });
        expect(r.status).toBe(200);
        const updates = mockExecutadas.filter((e) => /^\s*UPDATE teste_principal\.pedido_magento2/.test(e.sql));
        expect(updates.map((u) => [u.r.id, u.r.situacao])).toEqual([[1, 'G'], [3, 'I']]);
        expect(auditoria.registrar).toHaveBeenCalledTimes(2);
        expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'pedido_magento2', acao: 'A', registroId: 1 }));
    });
    test('sincronizar devolve o resumo da importação', async () => {
        const r = await pedir(ctl.sincronizar, { params: { id: '1' } });
        expect(r.status).toBe(200);
        expect(r.corpo.message).toMatch(/2 pedido\(s\) lido\(s\): 2 importado/);
    });
});
