/*
 * Magento 2 — lojas (sites) e vendedor de cada loja (controllers/integracao/magento2_lojas.js), sem banco:
 *   /integracao/magento2/lojas                  403, 422 (código obrigatório e sem repetição), 404, 409 em uso, auditoria
 *   /integracao/magento2/empresa/:id/vendedores 403, 404 filial não liberada, 422 com a lista, inclui/altera/remove
 * Rodar: npx jest test/geral/magento2_lojas.test.js
 */
const regras = [];
const executadas = [];
jest.mock('../../databases/sq_principal', () => ({
    transaction: jest.fn(async (fn) => fn('TX')),
    query: jest.fn(async (sql, o = {}) => {
        executadas.push({ sql, repl: o.replacements || {}, tx: o.transaction });
        const r = regras.find(([p]) => p.test(sql));
        return r ? (typeof r[1] === 'function' ? r[1](o.replacements || {}) : r[1]) : [];
    }),
}));
jest.mock('../../models/parametro/empresa', () => ({ findOne: jest.fn(async ({ where }) => ({ codigo: where.codigo })) }));
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarPermissao: jest.fn(async () => true) }));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste' }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async (req, f) => Number(f) === 1) }));
jest.mock('../../services/integracao/magento2/configuracao', () => ({ linha: jest.fn(async () => ({ ID: 9 })) }));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const configuracao = require('../../services/integracao/magento2/configuracao');
const ctl = require('../../controllers/integracao/magento2_lojas');

const pedir = (fn, req) => new Promise((ok) => {
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(d) { ok({ status: this.statusCode, corpo: d }); return this; } };
    fn({ userId: 7, params: {}, query: {}, body: {}, ...req }, res);
});
const so = (...codigos) => helper.verificarPermissao.mockImplementation(async (c) => codigos.includes(c));
const gravacoes = () => executadas.filter((e) => /^\s*(INSERT|UPDATE|DELETE)/i.test(e.sql));

let loja; let usos; let repetida; let vendedores;
beforeEach(() => {
    jest.clearAllMocks();
    regras.length = 0; executadas.length = 0;
    loja = { id: 3, codigo_loja: 1, descricao: 'Loja A', ativo: 'S' };
    usos = {}; repetida = null;
    vendedores = [{ id: 1, loja: 'Loja A', vendedor_id: 5, vendedor_nome: 'Ana', existe: 5, ativo: 'S' }, { id: 2, loja: 'Loja B', vendedor_id: 6, vendedor_nome: 'Beto', existe: 6, ativo: 'N' }];
    helper.verificarPermissao.mockImplementation(async () => true);
    configuracao.linha.mockImplementation(async () => ({ ID: 9 }));
    const uso = (t) => [new RegExp(`COUNT\\(DISTINCT .* FROM teste_principal\\.${t} WHERE`), () => [{ qtd: usos[t] || 0 }]];
    regras.push(
        uso('produto_magento2_lojas'), uso('grade_magento2_lojas'), uso('padronizado_magento2_lojas'), uso('integracao_magento2_lojas'),
        [/GROUP BY LOJA_MAGENTO2_ID/, []],
        [/FROM teste_principal\.loja_magento2 WHERE LOJA_MAGENTO2_ID/, () => (repetida ? [repetida] : [])],
        [/FROM teste_principal\.loja_magento2/, () => (loja ? [loja] : [])],
        [/^INSERT INTO teste_principal\.loja_magento2/, [11, 1]],
        [/FROM teste_principal\.vendedores_sax_magento2/, () => vendedores],
        [/FROM teste_publico\.cad_vend WHERE CODIGO IN/, (r) => [{ codigo: 5, ativo: 'S' }, { codigo: 6, ativo: 'N' }, { codigo: 7, ativo: 'S' }].filter((c) => r.codigos.includes(c.codigo))],
        [/^INSERT INTO teste_principal\.vendedores_sax_magento2/, [20, 1]],
        [/FROM teste_principal\.pedido_magento2/, [{ resumo: '{"loja":"Loja A","store_id":1}' }, { resumo: '{"loja":"loja a","store_id":1}' }, { resumo: '{cortado' }]],
    );
});

describe('Lojas (sites)', () => {
    test.each([['listar', '490.01'], ['incluir', '490.02'], ['alterar', '490.03'], ['excluir', '490.04']])('%s: a %s sozinha libera; sem nenhuma, 403 com caminho que dá para liberar', async (acao, codigo) => {
        const req = { params: { id: '3' }, body: { codigo_loja: 2, descricao: 'Nova', ativo: 'S' } };
        so(codigo);
        expect((await pedir(ctl[acao], req)).status).toBeLessThan(300);
        so();
        executadas.length = 0;
        const r = await pedir(ctl[acao], req);
        expect(r.status).toBe(403);
        expect(r.corpo.message).toContain('1014 - Parâmetros das integrações');
        expect(executadas).toHaveLength(0);
    });
    test('incluir: grava e registra no log', async () => {
        const r = await pedir(ctl.incluir, { body: { codigo_loja: '2', descricao: ' Loja Nova ', ativo: 'S' } });
        expect(r.status).toBe(201);
        expect(r.corpo.data).toMatchObject({ id: 11, codigo_loja: 2, descricao: 'Loja Nova', ativo: 'S' });
        expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'loja_magento2', registroId: 11, acao: 'I' }));
    });
    test.each([[{ codigo_loja: '', descricao: '' }, 2], [{ codigo_loja: 0, descricao: 'x' }, 1], [{ codigo_loja: '1.5', descricao: 'x' }, 1], [{ codigo_loja: 99999999999, descricao: 'x' }, 1], [{ codigo_loja: 1, descricao: 'x'.repeat(101) }, 1]])('campos inválidos %j: 422 e nada gravado', async (body, qtd) => {
        const r = await pedir(ctl.incluir, { body });
        expect(r.status).toBe(422);
        expect(r.corpo.campos).toHaveLength(qtd);
        expect(gravacoes()).toHaveLength(0);
    });
    test('código repetido: 422 com o nome da outra loja', async () => {
        repetida = { id: 4, descricao: 'Outra' };
        const r = await pedir(ctl.alterar, { params: { id: '3' }, body: { codigo_loja: 8 } });
        expect(r.status).toBe(422);
        expect(r.corpo.message).toContain('"Outra"');
        expect(executadas.find((e) => /LOJA_MAGENTO2_ID = :codigo/.test(e.sql)).repl).toEqual({ codigo: 8, id: 3 });
    });
    test('alterar: só o que veio muda; loja inexistente 404', async () => {
        const r = await pedir(ctl.alterar, { params: { id: '3' }, body: { ativo: 'N' } });
        expect(r.corpo.data).toEqual({ id: 3, codigo_loja: 1, descricao: 'Loja A', ativo: 'N' });
        loja = null;
        expect((await pedir(ctl.alterar, { params: { id: '3' }, body: { ativo: 'N' } })).status).toBe(404);
        expect((await pedir(ctl.excluir, { params: { id: 'x' } })).status).toBe(404);
    });
    test('excluir em uso: 409 com o que usa, sem apagar nem registrar', async () => {
        usos = { produto_magento2_lojas: 12, grade_magento2_lojas: 1 };
        const r = await pedir(ctl.excluir, { params: { id: '3' } });
        expect(r.status).toBe(409);
        expect(r.corpo.message).toMatch(/12 produtos, 1 grade\. Se ela não é mais usada, inative-a/);
        expect(gravacoes()).toHaveLength(0);
        expect(auditoria.registrar).not.toHaveBeenCalled();
    });
    test('excluir sem uso: apaga na mesma transação da conferência', async () => {
        const r = await pedir(ctl.excluir, { params: { id: '3' } });
        expect(r.status).toBe(200);
        expect(gravacoes()).toEqual([expect.objectContaining({ repl: { id: 3 }, tx: 'TX' })]);
        expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ acao: 'E' }));
    });
});

describe('Vendedor de cada loja', () => {
    const salvar = (lista, id = '1') => pedir(ctl.salvarVendedores, { params: { id }, body: { vendedores: lista } });
    test('consulta: vendedores e lojas dos pedidos sem repetir', async () => {
        const r = await pedir(ctl.vendedores, { params: { id: '1' } });
        expect(r.corpo.data.map((v) => v.vendedor_ativo)).toEqual(['S', 'N']);
        expect(r.corpo.lojas_dos_pedidos).toEqual([{ loja: 'Loja A', codigo: 1 }]);
    });
    test('sem 1014.03 nem 315.03: 403 (a 490 não vale); filial não liberada: 404', async () => {
        so('490.03', '1014.01');
        expect((await salvar([])).status).toBe(403);
        helper.verificarPermissao.mockImplementation(async () => true);
        expect((await salvar([], '2')).status).toBe(404);
        expect(gravacoes()).toHaveLength(0);
    });
    test('422: sem lista, sem integração, repetida, sem vendedor, inexistente e inativo novo', async () => {
        expect((await salvar(undefined)).status).toBe(422);
        const r = await salvar([{ loja: 'X', vendedor_id: 5 }, { loja: 'x', vendedor_id: 5 }, { loja: 'Y' }, { loja: 'Z', vendedor_id: 99 }, { loja: 'W', vendedor_id: 6 }, { loja: '', vendedor_id: 5 }]);
        expect(r.status).toBe(422);
        expect(r.corpo.campos.join('|')).toMatch(/repetida.*Y: escolha.*99 não existe.*6 está inativo.*Linha 6: informe a loja/);
        configuracao.linha.mockImplementation(async () => null);
        expect((await salvar([{ loja: 'X', vendedor_id: 5 }])).corpo.message).toContain('conexão da integração');
        expect(gravacoes()).toHaveLength(0);
    });
    test('mantém o que não mudou (mesmo inativo), altera, inclui e remove, com log de cada um', async () => {
        const r = await salvar([{ loja: 'loja b', vendedor_id: 6 }, { loja: 'Loja C', vendedor_id: 7 }]);
        expect(r.status).toBe(200);
        expect(r.corpo.alteracoes).toBe(3);
        expect(gravacoes().map((e) => e.sql.trim().split(' ')[0])).toEqual(['UPDATE', 'INSERT', 'DELETE']);
        expect(gravacoes()[1].repl).toEqual({ loja: 'Loja C', vendedor_id: 7, integracao: 9 });
        expect(auditoria.registrar.mock.calls.map((c) => c[1].acao)).toEqual(['A', 'I', 'E']);
        jest.clearAllMocks(); executadas.length = 0;
        expect((await salvar([{ loja: 'Loja A', vendedor_id: 5 }, { loja: 'Loja B', vendedor_id: 6 }])).corpo.alteracoes).toBe(0);
        expect(gravacoes()).toHaveLength(0);
    });
});
