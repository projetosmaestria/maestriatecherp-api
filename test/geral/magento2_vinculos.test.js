/*
 * Magento 2 — marcação do produto e da grade para a loja, por empresa (sem banco): validação, SKU em uso, gravação só do
 * que mudou, aplicar aos produtos da grade, permissões, fila e "Enviar agora".
 * Rodar: npx jest test/geral/magento2_vinculos.test.js
 */
const regras = [];
const executadas = [];
const responder = (sql, o = {}) => {
    executadas.push({ sql: sql.replace(/\s+/g, ' ').trim(), repl: o.replacements || {}, transaction: o.transaction });
    const r = regras.find(([p]) => p.test(sql));
    if (!r) return [];
    return typeof r[1] === 'function' ? r[1](o.replacements || {}, sql) : r[1];
};
jest.mock('../../databases/sq_principal', () => ({ transaction: jest.fn(async (fn) => fn('TX')), query: jest.fn(async (sql, o = {}) => responder(sql, o)) }));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste' }));
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarPermissao: jest.fn(async () => true) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async (req, f) => Number(f) !== 9) }));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const v = require('../../services/integracao/magento2/vinculos');
const ctl = require('../../controllers/integracao/magento2_vinculos');

const pedir = (fn, req) => new Promise((ok) => {
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(d) { ok({ status: this.statusCode, corpo: d }); return this; } };
    Promise.resolve(fn({ userId: 7, headers: {}, query: {}, body: {}, params: { tipo: 'produto', id: '101' }, ...req }, res));
});
const gravacoes = () => executadas.filter((e) => /^(INSERT|UPDATE|DELETE)/.test(e.sql));
const LOJAS = [{ id: 5, codigo_loja: 1, descricao: 'Varejo', ativo: 'S' }, { id: 6, codigo_loja: 2, descricao: 'Atacado', ativo: 'S' }, { id: 7, codigo_loja: 3, descricao: 'Outlet', ativo: 'N' }];
const atual = (extra = {}) => new Map([[1, { marcado: true, integrar: 'N', ativo: 'S', visibilidade: '4', sku: 'SKU-1', lojas: [5], ...extra }]]);

beforeEach(() => {
    regras.length = 0; executadas.length = 0; jest.clearAllMocks();
    helper.verificarPermissao.mockImplementation(async () => true);
    regras.push(
        [/FROM teste_principal\.integracao_magento2 i LEFT JOIN/, [{ empresa: 1, ativo: 1, web: 1, nome: 'Matriz' }, { empresa: 2, ativo: 0, web: 0, nome: 'Filial' }, { empresa: 9, ativo: 1, web: 1, nome: 'Outra' }]],
        [/integracao_magento2_lojas/, [{ empresa: 2, loja: 6 }, { empresa: 2, loja: 7 }]],
        [/FROM teste_principal\.loja_magento2/, LOJAS],
        [/LEFT JOIN teste_publico\.\w+ o ON/, []],
        [/SELECT EMPRESA_ID AS empresa FROM teste_publico\.grade_magento2_filial/, [{ empresa: 1 }]],
        [/^SELECT EMPRESA_ID AS empresa, INTEGRAR_MAGENTO2/, [{ empresa: 1, integrar: 'N', ativo: 'S', visibilidade: '4' }]],
        [/TRIM\(MAGENTO2_ID\) AS sku/, [{ empresa: 1, sku: 'SKU-1' }]],
        [/SELECT DISTINCT EMPRESA_ID AS empresa, LOJA_MAGENTO2_ID/, [{ empresa: 1, loja: 5 }]],
        [/cad_prod WHERE GRADE = :g/, [{ c: 101 }, { c: 102 }]],
        [/teste_publico\.cad_prod WHERE CODIGO/, [{ codigo: 101, descricao: 'Camiseta', ativo: 'S', grade: 20 }]],
        [/teste_publico\.grades WHERE CODIGO/, [{ codigo: 20, descricao: 'Camisetas', ativo: 'S' }]],
    );
});

describe('validação', () => {
    test('o que não vem fica como está', () => {
        const r = v.validar({ empresas: [{ empresa_id: 1, integrar: 's' }] }, [1], atual({ visibilidade: '1', ativo: 'N' }), LOJAS);
        expect(r).toEqual({ erros: [], empresas: [{ empresa: 1, integrar: 'S', ativo: 'N', visibilidade: '1', sku: 'SKU-1', lojas: [5] }] });
    });
    test('lista os problemas de uma vez', () => {
        const erros = v.validar({ empresas: [{ empresa_id: 3 }, { empresa_id: 1, integrar: 'X', visibilidade: '2', sku: 'x'.repeat(51), lojas: [7, 99] }, { empresa_id: 1 }] }, [1], atual(), LOJAS).erros.join('|');
        for (const p of [/Empresa 3: sem a integração/, /se vai para a loja/, /visibilidade inválida/, /passa de 50/, /"Outlet" está inativa/, /não existe mais/, /repetida/]) expect(erros).toMatch(p);
        expect(v.validar({}, [1], atual(), LOJAS).erros).toHaveLength(1);
        expect(v.validar({ empresas: [{ empresa_id: 1, sku: 'a\nb', lojas: 5 }] }, [1], atual(), LOJAS).erros).toHaveLength(2);
    });
    test('loja inativa já marcada continua valendo', () => {
        expect(v.validar({ empresas: [{ empresa_id: 1, lojas: [7, 5] }] }, [1], atual({ lojas: [7] }), LOJAS)).toMatchObject({ erros: [], empresas: [{ lojas: [7, 5] }] });
    });
});

describe('gravação', () => {
    test('SKU e lojas só mudam quando alterados', async () => {
        await v.gravar('produto', 101, [{ empresa: 1, integrar: 'S', ativo: 'S', visibilidade: '4', sku: 'SKU-1', lojas: [5] }], atual(), 'TX');
        expect(gravacoes().every((e) => /produto_magento2_filial/.test(e.sql) && e.transaction === 'TX')).toBe(true);
        executadas.length = 0;
        await v.gravar('grade', 20, [{ empresa: 1, integrar: 'S', ativo: 'S', visibilidade: '1', sku: '', lojas: [6] }], atual(), 'TX');
        const sql = gravacoes().map((e) => e.sql).join('\n');
        expect(sql).toMatch(/DELETE FROM teste_publico\.grade_magento2_ids/);
        expect(sql).not.toMatch(/INSERT INTO teste_publico\.grade_magento2_ids/);
        expect(gravacoes().find((e) => /DELETE FROM teste_principal\.grade_magento2_lojas/.test(e.sql)).repl.saem).toEqual([5]);
        expect(gravacoes().find((e) => /INSERT INTO teste_principal\.grade_magento2_lojas/.test(e.sql)).repl).toMatchObject({ loja: 6, id: 20, empresa: 1 });
        expect(sql).not.toMatch(/PRAZO_ADICIONAL/);
    });
});

describe('rotas', () => {
    const salvar = (body, params) => pedir(ctl.salvar, { body, ...(params ? { params } : {}) });
    test('consulta: empresas liberadas, lojas padrão só para quem não tem marcação, grade marcada', async () => {
        const { status, corpo } = await pedir(ctl.obter, {});
        expect(status).toBe(200);
        expect(corpo.empresas.map((e) => e.empresa_id)).toEqual([1, 2]);
        expect(corpo.empresas[0]).toMatchObject({ integrar: 'N', sku: 'SKU-1', lojas: [5], grade_marcada: 'S', processado_por: 'WEB' });
        expect(corpo.empresas[1]).toMatchObject({ integracao_ativa: 'N', ativo: 'S', lojas: [6], grade_marcada: 'N' }); // a 7 está inativa
    });
    test('tipo e código inválidos', async () => {
        expect((await pedir(ctl.obter, { params: { tipo: 'constructor', id: '1' } })).status).toBe(404);
        expect((await pedir(ctl.obter, { params: { tipo: 'produto', id: '1x' } })).status).toBe(422);
        regras.unshift([/cad_prod WHERE CODIGO/, []]);
        expect((await pedir(ctl.obter, {})).status).toBe(404);
    });
    test('sem permissão nada é gravado', async () => {
        helper.verificarPermissao.mockImplementation(async (c) => c === '1014.01');
        expect((await pedir(ctl.obter, {})).corpo).toMatchObject({ pode_alterar: false, pode_enviar: false });
        expect((await salvar({ empresas: [{ empresa_id: 1 }] })).status).toBe(403);
        expect((await pedir(ctl.enviar, {})).status).toBe(403);
        expect(gravacoes()).toHaveLength(0);
    });
    test('SKU de outro registro: 422 e nada gravado; a mensagem não leva marcação', async () => {
        regras.unshift([/grade_magento2_ids i\s+LEFT JOIN/, [{ registro: 30, descricao: '<b>Calças</b>' }]]);
        const r = await salvar({ empresas: [{ empresa_id: 1, integrar: 'S', sku: 'NOVO' }] });
        expect(r.status).toBe(422);
        expect(r.corpo.usados).toEqual([{ empresa: 1, sku: 'NOVO', tipo: 'grade', registro: 30, descricao: '<b>Calças</b>' }]);
        expect(r.corpo.message).toContain('&lt;b&gt;');
        expect(gravacoes()).toHaveLength(0);
        expect((await salvar({ empresas: [{ empresa_id: 1, integrar: 'N', sku: 'sku-1' }] })).status).toBe(200); // o mesmo SKU não é conferido
    });
    test('empresa não liberada é recusada', async () => {
        expect((await salvar({ empresas: [{ empresa_id: 9, integrar: 'S' }] })).status).toBe(422);
        expect(gravacoes()).toHaveLength(0);
    });
    test('marcado e alterado entra na fila só da empresa ligada; sem mudança não entra', async () => {
        let lida = 0;
        regras.unshift([/^SELECT EMPRESA_ID AS empresa, INTEGRAR_MAGENTO2/, () => { lida += 1; const i = lida === 1 ? 'N' : 'S'; return [{ empresa: 1, integrar: i, ativo: 'S', visibilidade: '4' }, { empresa: 2, integrar: i, ativo: 'S', visibilidade: '4' }]; }]);
        const body = { empresas: [{ empresa_id: 1, integrar: 'S' }, { empresa_id: 2, integrar: 'S' }] };
        const r = await salvar(body);
        expect(r.corpo.na_fila).toEqual([1]);
        const fila = () => gravacoes().filter((e) => /pendencias_integracao/.test(e.sql));
        expect(fila().map((e) => [e.repl.objeto, e.repl.id, e.repl.empresa])).toEqual([['PRODUTO', 101, 1]]);
        expect(auditoria.registrar.mock.calls[0][1]).toMatchObject({ tabela: 'cad_prod', registroId: 101, acao: 'A', antes: { e1_integrar: 'Não' }, depois: { e1_integrar: 'Sim', e1_lojas: 'Varejo' } });
        executadas.length = 0;
        expect((await salvar(body)).corpo.na_fila).toEqual([]);
        expect(fila()).toHaveLength(0);
    });
    test('grade: aplicar aos produtos leva só o integrar e o ativo', async () => {
        const r = await salvar({ aplicar_produtos: 'S', empresas: [{ empresa_id: 1, integrar: 'S', ativo: 'N', visibilidade: '1' }] }, { tipo: 'grade', id: '20' });
        expect(r.corpo.message).toMatch(/aplicada a 2 produto/);
        expect(gravacoes().find((e) => /UPDATE teste_publico\.produto_magento2_filial/.test(e.sql)).repl).toMatchObject({ ids: [101, 102], integrar: 'S', ativo: 'N', visibilidade: null });
    });
    test('enviar agora a grade: 409 sem marcação; marcada põe a grade e as fotos na fila', async () => {
        const params = { tipo: 'grade', id: '20' };
        expect((await pedir(ctl.enviar, { params })).status).toBe(409);
        regras.unshift([/^SELECT EMPRESA_ID AS empresa, INTEGRAR_MAGENTO2/, [{ empresa: 1, integrar: 'S', ativo: 'S', visibilidade: '4' }]]);
        const r = await pedir(ctl.enviar, { params });
        expect(r.corpo.empresas).toEqual([{ empresa: 1, grade: true, por: 'WEB' }]);
        expect(gravacoes().map((e) => e.repl.objeto)).toEqual(['GRADE', 'FOTO_GRADE']);
    });
});
