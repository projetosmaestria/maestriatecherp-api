/*
 * Magento 2 — etapa 6: "Enviar à loja Magento 2" (Produtos > Mais ações, POST /integracao/magento2/produto/:id/enviar),
 * sem banco: 403 sem a 433.68 (nada na fila), 422 código inválido, 404 produto inexistente, 409 sem empresa liberada ou
 * sem marcação, fila do produto + fotos e da grade marcada só nas empresas liberadas, log do desktop; gancho do estoque
 * (variação de grade marcada) e da Alteração dinâmica (PRODUTO e GRADE para o Magento 2).
 * Rodar: npx jest test/geral/magento2_catalogo_rotas.test.js
 */
const mockConsultas = [];
let mockEmpresas = [];
jest.mock('../../databases/sq_principal', () => ({
    query: jest.fn(async (sql, o = {}) => { mockConsultas.push({ sql, repl: o.replacements || {} }); return /integracao_magento2 i WHERE i\.ATIVO/.test(sql) ? mockEmpresas : []; }),
}));
jest.mock('../../databases/sq_publico', () => ({
    query: jest.fn(async (sql) => {
        if (/produto_magento2_filial pm/.test(sql)) return [{ id: 11, empresa: 1 }];
        if (/grade_magento2_filial gm/.test(sql)) return [{ id: 4, empresa: 1 }];
        return [];
    }),
}));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste' }));
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarPermissao: jest.fn(async () => true) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async (req, f) => Number(f) !== 3) }));
jest.mock('../../services/integracao/magento2/catalogo_dados', () => ({
    produto: jest.fn(async (c) => (c === 10 ? { codigo: 10, grade: 4 } : (c === 11 ? { codigo: 11, grade: 0 } : null))),
    enfileirar: jest.fn(async () => {}),
}));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const dados = require('../../services/integracao/magento2/catalogo_dados');
const filaCtl = require('../../controllers/integracao/magento2_fila');
const estoqueIntegracoes = require('../../services/estoque/integracoes');
const alteracao = require('../../services/vendas/produto_alteracao/integracoes');

function pedir(fn, req) {
    return new Promise((ok) => {
        const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(d) { ok({ status: this.statusCode, corpo: d }); return this; } };
        Promise.resolve(fn({ userId: 7, headers: {}, params: {}, query: {}, body: {}, ...req }, res));
    });
}

beforeEach(() => {
    jest.clearAllMocks();
    mockConsultas.length = 0;
    mockEmpresas = [];
    helper.verificarPermissao.mockImplementation(async () => true);
});

describe('Enviar à loja Magento 2', () => {
    test('sem a 433.68: 403 com o caminho e nada na fila', async () => {
        helper.verificarPermissao.mockImplementation(async (c) => c !== '433.68');
        const r = await pedir(filaCtl.enviarProduto, { params: { id: '10' } });
        expect(r.status).toBe(403);
        expect(r.corpo.message).toContain('433.68');
        expect(dados.enfileirar).not.toHaveBeenCalled();
    });
    test('código inválido 422; produto inexistente 404', async () => {
        expect((await pedir(filaCtl.enviarProduto, { params: { id: 'x' } })).status).toBe(422);
        expect((await pedir(filaCtl.enviarProduto, { params: { id: '99' } })).status).toBe(404);
    });
    test('sem empresa liberada com a integração, ou sem marcação: 409 explicando onde marcar', async () => {
        mockEmpresas = [{ empresa: 3, processado: 'WEB', produto_marcado: 'S', grade_marcada: null }];
        let r = await pedir(filaCtl.enviarProduto, { params: { id: '11' } });
        expect(r.status).toBe(409);
        mockEmpresas = [{ empresa: 1, processado: 'WEB', produto_marcado: 'N', grade_marcada: null }];
        r = await pedir(filaCtl.enviarProduto, { params: { id: '11' } });
        expect(r.status).toBe(409);
        expect(r.corpo.message).toMatch(/Integrações > Magento 2/);
        expect(dados.enfileirar).not.toHaveBeenCalled();
    });
    test('variação de grade marcada: grade, fotos da grade, produto e fotos na fila de cada empresa liberada; empresa não liberada fica de fora', async () => {
        mockEmpresas = [
            { empresa: 1, processado: 'WEB', produto_marcado: null, grade_marcada: 'S' },
            { empresa: 2, processado: '', produto_marcado: 'S', grade_marcada: 'N' },
            { empresa: 3, processado: 'WEB', produto_marcado: 'S', grade_marcada: 'S' },
        ];
        const r = await pedir(filaCtl.enviarProduto, { params: { id: '10' } });
        expect(r.status).toBe(200);
        expect(dados.enfileirar.mock.calls).toEqual([[1, 'GRADE', 4], [1, 'FOTO_GRADE', 4], [1, 'PRODUTO', 10], [1, 'FOTO_PRODUTO', 10], [2, 'PRODUTO', 10], [2, 'FOTO_PRODUTO', 10]]);
        expect(r.corpo.empresas).toEqual([{ empresa: 1, grade: true, por: 'WEB' }, { empresa: 2, grade: false, por: 'DESKTOP' }]);
        expect(r.corpo.message).toMatch(/empresa\(s\) 2: pelo SAX desktop/);
        expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '5', expect.stringContaining('PRODUTO 10'));
    });
});

describe('Ganchos', () => {
    test('estoque: variação de grade marcada também gera ESTOQUE_PRODUTO do Magento 2', async () => {
        const m2 = estoqueIntegracoes.INTEGRACOES.find((i) => i.api === 'MAGENTO2');
        expect(m2.tabelas).toContain('publico.grade_magento2_filial');
        let sql = '';
        const linhas = await m2.linhas({ PRI: 'p', PUB: 'u', produto: 10, setor: 1, q: async (s) => { sql = s; return [{ EMPRESA_ID: 1 }]; } });
        expect(sql).toMatch(/grade_magento2_filial g ON g\.GRADE_ID = cp\.GRADE/);
        expect(linhas).toEqual([{ objeto: 'ESTOQUE_PRODUTO', idObjeto: 10, prioridade: 8, empresa: 1, valor: '' }]);
    });
    test('Alteração dinâmica: produto marcado → PRODUTO (5); variação de grade marcada → GRADE (11)', async () => {
        const regra = alteracao.REGRAS_ALTERACAO.find((r) => r.api === 'MAGENTO2');
        expect(regra.precisa({ principal: new Set(['integracao_magento2']), publico: new Set(['produto_magento2_filial']) })).toBe(true);
        const linhas = await regra.linhas(null, [10, 11], { PRI: 'p', PUB: 'u', e: { publico: new Set(['grade_magento2_filial']) } });
        expect(linhas).toEqual([{ id: 11, objeto: 'PRODUTO', prioridade: 5, empresa: 1 }, { id: 4, objeto: 'GRADE', prioridade: 11, empresa: 1 }]);
    });
});
