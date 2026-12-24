/*
 * Regras de IPI e II por empresa (filial): o usuário vê as regras de todas as empresas e as das empresas liberadas a ele
 * (services/geral/regra_ipi com `filiais`), sem banco. A janela "Regras do produto" está em test/compra/produto_regras_empresas.test.js.
 * Rodar: npx jest test/geral/regra_ipi_filiais
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '' }));
jest.mock('../../services/financeiro/baixa/banco', () => {
	class ErroBaixa extends Error { constructor(status, mensagem, detalhes) { super(mensagem); this.status = status; this.detalhes = detalhes; } }
	return { ErroBaixa, PUB: () => 'publico', PRI: () => 'principal', r2: Number, consultar: jest.fn(), executar: jest.fn(), inserir: jest.fn(), emTransacao: (t, fn) => fn('tr') };
});

const b = require('../../services/financeiro/baixa/banco');
const consulta = require('../../services/geral/regra_ipi/consulta');
const gravacao = require('../../services/geral/regra_ipi/gravacao');
const regras = require('../../services/geral/regra_ipi/regras');

const corpo = (extra = {}) => ({ descricao: 'REGRA', ent_sai: 'S', ipi: { cst: '50', aliquota: '10' }, ...extra });
const trans = (...itens) => ({ tipo: 'E', itens: itens.map(([codigo, filial]) => ({ codigo, filial })) });
let banco;
/** Põe a regra no "banco": colunas pela própria normalização, itens de transação [codigo, filial]. */
function guardar(codigo, extra = {}) {
	const n = regras.normalizar(corpo(extra));
	banco[codigo] = { colunas: { ...n.colunas, CODIGO: codigo }, itens: n.itens.map((x) => ({ tipo: x.tipo, codigo: x.codigo, filial: x.filial })) };
}

beforeEach(() => {
	banco = {};
	jest.clearAllMocks();
	b.inserir.mockResolvedValue(99);
	b.consultar.mockImplementation(async (sql, r = {}) => {
		if (/^SELECT \* FROM publico\.regras_ipi_ii/.test(sql)) return banco[r.codigo] ? [banco[r.codigo].colunas] : [];
		if (/^SELECT TIPO AS tipo/.test(sql)) return banco[r.codigo].itens;
		if (/^SELECT UF AS uf/.test(sql)) return [{ uf: '*' }];
		if (/^SELECT FILIAL FROM principal\.empresas/.test(sql)) return [{ FILIAL: r.f }];
		// A transação 77 não existe mais no cadastro
		if (/principal\.transacoes x/.test(sql) && r.cods) return r.cods.filter((c) => c !== 77).flatMap((c) => [1, 2, 3].map((f) => ({ codigo: c, filial: f, nome: `T${c}`, detalhe: `Empresa ${f}` })));
		if (/COUNT\(\*\) AS (total|n)/.test(sql)) return [{ total: 0, n: 0 }];
		return [];
	});
	// A regra nova (99) é relida depois de gravar
	b.executar.mockImplementation(async () => {});
});
const sqls = () => b.consultar.mock.calls.map((c) => c[0]);
const itensGravados = () => b.executar.mock.calls.filter((c) => /INSERT INTO publico\.itens_regra_ipi_ii \(/.test(c[0])).map((c) => `${c[1].codigo}/${c[1].filial}`);

describe('listagem, buscas e empresas', () => {
	test('condição: todas (sem filtro), algumas e nenhuma empresa', () => {
		expect(consulta.condicoes({}, null).where).toBe('1 = 1');
		expect(consulta.condicoes({}, [1, 3]).where).toContain('IFNULL(r.FILIAL, 0) IN (0,1,3)');
		expect(consulta.condicoes({}, []).where).toContain('IFNULL(r.FILIAL, 0) IN (0)');
	});

	test('a contagem e a listagem usam a mesma condição, também com filtro avançado de outra empresa', async () => {
		const avancado = JSON.stringify({ op: 'E', itens: [{ campo: 'filial', operador: 'em', valor: [2] }] });
		await consulta.listar({ avancado }, { filiais: [1] });
		expect(sqls().length).toBeGreaterThan(1);
		for (const s of sqls()) expect(s).toContain('IFNULL(r.FILIAL, 0) IN (0,1)');
	});

	test('busca de transações e opções de empresa só com as liberadas; produtos sem filtro', async () => {
		await consulta.buscar('T', { filial: '2' }, [1]);
		expect(sqls()[0]).toContain('x.FILIAL IN (1)');
		b.consultar.mockClear();
		await consulta.buscar('T', {}, []);
		expect(sqls()[0]).toContain('1 = 0');
		b.consultar.mockClear();
		await consulta.buscar('P', {}, [1]);
		expect(sqls()[0]).not.toContain('FILIAL IN');
		b.consultar.mockClear();
		await consulta.opcoesEmpresas([1]);
		expect(sqls()[0]).toContain('x.FILIAL IN (1)');
		expect(await consulta.opcoesEmpresas([])).toEqual([]);
	});
});

describe('leitura', () => {
	test('regra de empresa não liberada não aparece; de todas e da liberada, sim; supervisor vê todas', async () => {
		guardar(1, { filial: 2 });
		guardar(2);
		expect(await consulta.ler(1, null, { filiais: [1] })).toBeNull();
		expect((await consulta.ler(1, null, { filiais: [2] })).filial).toBe(2);
		expect((await consulta.ler(2, null, { filiais: [] })).filial).toBe(0);
		expect((await consulta.ler(1)).filial).toBe(2);
	});

	test('transações de empresa não liberada só como quantidade', async () => {
		guardar(1, { transacoes: trans([5, 1], [6, 2], [7, 3]) });
		const r = await consulta.ler(1, null, { filiais: [1] });
		expect(r.transacoes).toMatchObject({ ocultas: 2, itens: [{ codigo: 5, filial: 1 }] });
		expect(r.transacoes.itens).toHaveLength(1);
		expect((await consulta.ler(1)).transacoes).toMatchObject({ ocultas: 0 });
	});
});

describe('gravação', () => {
	test('empresa não liberada: 422 na regra nova e ao levar a regra para ela', async () => {
		await expect(gravacao.gravar(0, corpo({ filial: 2 }), { filiais: [1] })).rejects.toMatchObject({ status: 422, message: 'Empresa 2 não liberada para você.' });
		guardar(1);
		await expect(gravacao.gravar(1, corpo({ filial: 2 }), { filiais: [1] })).rejects.toMatchObject({ status: 422 });
		expect(b.inserir).not.toHaveBeenCalled();
		expect(b.executar).not.toHaveBeenCalled();
	});

	test('regra de empresa não liberada: 404 ao alterar', async () => {
		guardar(1, { filial: 2 });
		await expect(gravacao.gravar(1, corpo(), { filiais: [1] })).rejects.toMatchObject({ status: 404 });
		expect(b.executar).not.toHaveBeenCalled();
	});

	test('transação de empresa não liberada: 422', async () => {
		await expect(gravacao.gravar(0, corpo({ transacoes: trans([5, 1], [6, 2]) }), { filiais: [1] })).rejects.toMatchObject({ status: 422, message: expect.stringContaining('6 (empresa 2)') });
	});

	test('as transações ocultas continuam na regra, mesmo sem nenhuma visível ou com uma que não existe mais', async () => {
		guardar(1, { transacoes: trans([5, 1], [6, 2], [77, 3]) });
		await gravacao.gravar(1, corpo({ transacoes: trans([8, 1]) }), { filiais: [1] });
		expect(itensGravados()).toEqual(['8/1', '6/2', '77/3']);
		b.executar.mockClear();
		await gravacao.gravar(1, corpo({ transacoes: trans() }), { filiais: [1] });
		expect(itensGravados()).toEqual(['6/2', '77/3']);
	});

	test('com transações ocultas a regra não vira de uma empresa nem geral: 422 sem dizer quais são', async () => {
		guardar(1, { transacoes: trans([5, 1], [6, 2]) });
		for (const mudanca of [{ filial: 1, transacoes: trans([5, 1]) }, { transacoes: { tipo: 'G' } }]) {
			const erro = await gravacao.gravar(1, corpo(mudanca), { filiais: [1] }).catch((e) => e);
			expect(erro).toMatchObject({ status: 422, message: expect.stringContaining('1 transação de empresa não liberada') });
			expect(erro.message).not.toMatch(/\b6\b|empresa 2/);
		}
		expect(b.executar).not.toHaveBeenCalled();
	});

	test('mesmo código de transação de duas empresas não cabe na tabela (índice único): 422 antes de gravar', async () => {
		await expect(gravacao.gravar(0, corpo({ transacoes: trans([5, 1], [5, 2]) }))).rejects.toMatchObject({ status: 422, message: expect.stringContaining('escolha só uma empresa (1, 2)') });
		guardar(1, { transacoes: trans([5, 1], [6, 2]) });
		const erro = await gravacao.gravar(1, corpo({ transacoes: trans([5, 1], [6, 1]) }), { filiais: [1] }).catch((e) => e);
		expect(erro).toMatchObject({ status: 422, message: expect.stringContaining('por uma empresa não liberada') });
		expect(erro.message).not.toContain('empresa 2');
		expect(b.executar).not.toHaveBeenCalled();
	});

	test('supervisor (null) grava sem restrição', async () => {
		guardar(1, { transacoes: trans([5, 1], [6, 2]) });
		await gravacao.gravar(1, corpo({ filial: 1, transacoes: trans([5, 1]) }));
		expect(itensGravados()).toEqual(['5/1']);
	});

	test('regra repetida: o aviso não mostra a empresa nem a transação oculta', async () => {
		guardar(1, { transacoes: trans([5, 1]) });
		guardar(2, { transacoes: trans([5, 1], [6, 2]) });
		const base = b.consultar.getMockImplementation();
		b.consultar.mockImplementation(async (sql, r) => (/^SELECT CODIGO AS codigo, DESCRICAO/.test(sql) ? [{ codigo: 2, descricao: 'OUTRA' }] : base(sql, r)));
		const erro = await gravacao.gravar(1, corpo({ transacoes: trans([5, 1]) }), { filiais: [1] }).catch((e) => e);
		expect(erro).toMatchObject({ status: 409, message: expect.stringContaining('A regra 2 - OUTRA') });
		expect(erro.message).not.toMatch(/\b6\b|empresa 2/);
	});
});

describe('exclusão', () => {
	test('tudo ou nada: com uma regra de empresa não liberada, 404 e nada é excluído', async () => {
		guardar(1);
		guardar(2, { filial: 2 });
		await expect(gravacao.excluir([1, 2], { filiais: [1] })).rejects.toMatchObject({ status: 404 });
		expect(b.executar).not.toHaveBeenCalled();
	});

	test('regra com transações de empresa não liberada: 422; sem elas exclui', async () => {
		guardar(1, { transacoes: trans([5, 1], [6, 2]) });
		guardar(2, { transacoes: trans([5, 1]) });
		await expect(gravacao.excluir([1], { filiais: [1] })).rejects.toMatchObject({ status: 422 });
		expect(b.executar).not.toHaveBeenCalled();
		expect((await gravacao.excluir([2], { filiais: [1] })).map((r) => r.codigo)).toEqual([2]);
	});
});
