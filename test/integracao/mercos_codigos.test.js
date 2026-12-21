/*
 * Testes do código da Mercos por empresa (services/integracao/mercos/codigos.js): conta única, adoção do código do
 * desktop (direto com uma conta só; com contas diferentes só depois de conferir na Mercos), leitura sem gravar (efetivo),
 * busca reversa e gravação (coluna do desktop só com conta única; colaborador respeita o índice único do desktop).
 * Banco simulado em memória; nunca chama a Mercos real.
 * Rodar: npx jest test/integracao/mercos_codigos
 */
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));

const estado = { linhas: [], legado: {}, executados: [] };
jest.mock('../../databases/sq_principal', () => ({
    query: async (sql, { replacements: p = {} } = {}) => {
        const s = sql.replace(/\s+/g, ' ');
        if (/^DELETE FROM publico\.mercos_codigo_empresa/.test(s.trim())) {
            estado.linhas = estado.linhas.filter((x) => !(x.e === p.e && x.o === p.o && x.r === p.r));
            return [];
        }
        if (/FROM publico\.mercos_codigo_empresa WHERE EMPRESA_ID = :e AND OBJETO = :o AND REGISTRO_ID = :r/.test(s)) {
            const l = estado.linhas.find((x) => x.e === p.e && x.o === p.o && x.r === p.r);
            return l ? [{ m: l.m }] : [];
        }
        if (/FROM publico\.mercos_codigo_empresa WHERE EMPRESA_ID = :e AND OBJETO = :o AND MERCOS_ID = :m/.test(s)) {
            const l = estado.linhas.find((x) => x.e === p.e && x.o === p.o && x.m === p.m && (p.r === undefined || x.r !== p.r));
            return l ? [{ r: l.r }] : [];
        }
        if (/^INSERT IGNORE INTO publico\.mercos_codigo_empresa/.test(s.trim())) {
            if (!estado.linhas.find((x) => x.e === p.e && x.o === p.o && x.r === p.r)) estado.linhas.push({ e: p.e, o: p.o, r: p.r, m: p.m });
            return [];
        }
        if (/^INSERT INTO publico\.mercos_codigo_empresa/.test(s.trim())) {
            const l = estado.linhas.find((x) => x.e === p.e && x.o === p.o && x.r === p.r);
            if (l) l.m = p.m; else estado.linhas.push({ e: p.e, o: p.o, r: p.r, m: p.m });
            return [];
        }
        const sel = s.match(/SELECT (\w+) AS (\w) FROM publico\.(\w+) WHERE (\w+) = :(\w)(?: AND (\w+) <> :r)?/);
        if (sel && !/item_caracteristica/.test(s)) {
            const [, , , tabela, campo] = sel;
            const t = estado.legado[tabela] || {};
            if (campo === 'MERCOS_ID') {
                return Object.entries(t).filter(([id, m]) => String(m) === String(p.m ?? p.v) && Number(id) !== p.r).map(([id]) => ({ r: Number(id), c: Number(id) }));
            }
            return t[p.r] !== undefined ? [{ m: t[p.r] }] : [];
        }
        if (/^UPDATE publico\.(\w+) SET MERCOS_ID = :v/.test(s.trim())) {
            const tabela = s.trim().match(/^UPDATE publico\.(\w+)/)[1];
            estado.executados.push({ tabela, r: p.r, v: p.v });
            (estado.legado[tabela] = estado.legado[tabela] || {})[p.r] = p.v;
            return [];
        }
        if (/item_caracteristica_grade_mercos/.test(s)) { estado.executados.push({ tabela: 'item_caracteristica_grade_mercos', sql: s.trim().slice(0, 6), p }); return []; }
        throw new Error(`SQL não simulado: ${s}`);
    },
}));

const codigos = require('../../services/integracao/mercos/codigos');

const umaConta = () => { codigos.config.contas = async () => new Map([[1, 'tok'], [2, 'tok']]); };
const duasContas = () => { codigos.config.contas = async () => new Map([[1, 'tokA'], [2, 'tokB']]); };

beforeEach(() => {
    estado.linhas = [];
    estado.legado = { cad_pgru: { 5: 900, 6: 0 }, cad_vend: { 2: 7101, 3: 7102 }, tab_precos: { 1: 30 } };
    estado.executados = [];
    umaConta();
});
afterAll(() => { codigos.config.contas = null; });

describe('conta única', () => {
    test('mesmo token em todas as empresas ativas = conta única', () => {
        expect(codigos.calcular(new Map([[1, 'a'], [2, 'a']]), 1)).toBe(true);
        expect(codigos.calcular(new Map([[1, 'a'], [2, 'b']]), 1)).toBe(false);
        expect(codigos.calcular(new Map([[1, 'a'], [2, '']]), 2)).toBe(true);
        expect(codigos.calcular(new Map(), 1)).toBe(true);
    });
});

describe('codigo()', () => {
    test('com uma conta só, adota o código do desktop na empresa', async () => {
        expect(await codigos.codigo(2, 'GRUPO_PRODUTO', 5)).toBe('900');
        expect(estado.linhas).toEqual([{ e: 2, o: 'GRUPO_PRODUTO', r: 5, m: '900' }]);
    });
    test('código 0 do desktop é "sem código"', async () => {
        expect(await codigos.codigo(1, 'GRUPO_PRODUTO', 6)).toBe('');
        expect(estado.linhas).toHaveLength(0);
    });
    test('com contas diferentes, sem conferir, não adota', async () => {
        duasContas();
        expect(await codigos.codigo(2, 'GRUPO_PRODUTO', 5)).toBe('');
        expect(estado.linhas).toHaveLength(0);
    });
    test('com contas diferentes, adota só se a conferência na Mercos confirmar', async () => {
        duasContas();
        const conferir = jest.fn(async (c) => c === '900');
        expect(await codigos.codigo(2, 'GRUPO_PRODUTO', 5, { conferir })).toBe('900');
        expect(conferir).toHaveBeenCalledWith('900');
        estado.linhas = [];
        expect(await codigos.codigo(2, 'GRUPO_PRODUTO', 5, { conferir: async () => false })).toBe('');
    });
    test('a linha da empresa vale sobre o desktop', async () => {
        duasContas();
        estado.linhas.push({ e: 2, o: 'GRUPO_PRODUTO', r: 5, m: '1234' });
        expect(await codigos.codigo(2, 'GRUPO_PRODUTO', 5)).toBe('1234');
    });
    test('objeto desconhecido é erro', async () => {
        await expect(codigos.codigo(1, 'PRODUTO', 1)).rejects.toThrow('Objeto sem código');
    });
});

describe('efetivo()', () => {
    test('não grava e informa a origem', async () => {
        expect(await codigos.efetivo(1, 'COLABORADOR', 2)).toEqual({ codigo: '7101', origem: 'desktop' });
        expect(estado.linhas).toHaveLength(0);
        estado.linhas.push({ e: 1, o: 'COLABORADOR', r: 2, m: '8000' });
        expect(await codigos.efetivo(1, 'COLABORADOR', 2)).toEqual({ codigo: '8000', origem: 'empresa' });
        duasContas();
        expect(await codigos.efetivo(2, 'COLABORADOR', 2)).toEqual({ codigo: '', origem: '' });
    });
});

describe('registro()', () => {
    test('busca reversa pela linha da empresa', async () => {
        estado.linhas.push({ e: 2, o: 'COLABORADOR', r: 3, m: '555' });
        expect(await codigos.registro(2, 'COLABORADOR', '555')).toBe(3);
    });
    test('com uma conta só, acha pelo desktop e adota', async () => {
        expect(await codigos.registro(1, 'COLABORADOR', '7101')).toBe(2);
        expect(estado.linhas).toEqual([{ e: 1, o: 'COLABORADOR', r: 2, m: '7101' }]);
    });
    test('com contas diferentes, o código do desktop não identifica o registro', async () => {
        duasContas();
        expect(await codigos.registro(2, 'COLABORADOR', '7101')).toBe(0);
    });
});

describe('gravar()', () => {
    test('com uma conta só, grava também a coluna do desktop', async () => {
        await codigos.gravar(1, 'TABELA_PRECO', 1, '31');
        expect(estado.linhas).toEqual([{ e: 1, o: 'TABELA_PRECO', r: 1, m: '31' }]);
        expect(estado.executados).toEqual([{ tabela: 'tab_precos', r: 1, v: 31 }]);
    });
    test('com contas diferentes, não mexe no desktop', async () => {
        duasContas();
        await codigos.gravar(2, 'TABELA_PRECO', 1, '77');
        expect(estado.linhas).toEqual([{ e: 2, o: 'TABELA_PRECO', r: 1, m: '77' }]);
        expect(estado.executados).toHaveLength(0);
    });
    test('código vazio apaga a linha da empresa e limpa o desktop com conta única', async () => {
        estado.linhas.push({ e: 1, o: 'TABELA_PRECO', r: 1, m: '30' });
        await codigos.gravar(1, 'TABELA_PRECO', 1, '');
        expect(estado.linhas).toHaveLength(0);
        expect(estado.executados).toEqual([{ tabela: 'tab_precos', r: 1, v: null }]);
    });
    test('colaborador: não repete no desktop um código que já é de outro (índice único)', async () => {
        await codigos.gravar(1, 'COLABORADOR', 3, '7101');
        expect(estado.linhas).toEqual([{ e: 1, o: 'COLABORADOR', r: 3, m: '7101' }]);
        expect(estado.executados).toHaveLength(0);
    });
    test('outroComCodigo: acha o uso na empresa e, com conta única, no desktop', async () => {
        expect(await codigos.outroComCodigo(1, 'COLABORADOR', 3, '7101')).toBe(2);
        estado.linhas.push({ e: 1, o: 'COLABORADOR', r: 2, m: '9999' });
        expect(await codigos.outroComCodigo(1, 'COLABORADOR', 3, '7101')).toBe(0);
        duasContas();
        expect(await codigos.outroComCodigo(2, 'COLABORADOR', 3, '7101')).toBe(0);
    });
});
