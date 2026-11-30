/*
 * Alterar item na engenharia do produto (controllers/compra/produto_engenharia.js): regras do desktop
 * (u_trocaItemEngenharia.pas) — novo componente obrigatório, diferente do atual, com custo médio, ao menos um produto
 * marcado, recusa se o novo já está na estrutura — e as do cadastro (unidade base, próprio produto, ciclo, fração).
 * Sem banco: as consultas são respondidas pelo mock conforme o SQL.
 * Rodar: npx jest test/compra/produto_engenharia
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(), transaction: jest.fn() }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v }));
jest.mock('../../services/precos', () => ({ custoMedio: { atualizarCompostos: jest.fn(async () => ({ atualizados: [100], pendencia: false })) } }));

const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const precos = require('../../services/precos');
const engenharia = require('../../controllers/compra/produto_engenharia');

const { conferirTroca, descendentes } = engenharia.interno;

const comp = (x) => ({ codigo: 20, descricao: 'Eletrodo E7018', ativo: 'S', custo_medio: 27.9, unidade: 'KG', fracionavel: 'S', base: true, ...x });
const uso = (produto, x = {}) => ({ id: produto * 10, produto, seq: 1, quantidade: 2, perda: 0, origem: 'ESTRUTURA', descricao: `Produto ${produto}`, ativo: 'S', ...x });
const USOS = [uso(100), uso(101, { quantidade: 0.5 }), uso(102)];
const base = (x = {}) => ({ antigo: 10, novo: 20, selecionados: [100, 101, 102], usos: USOS, componente: comp(), atual: { codigo: 10, unidade: 'KG' }, ...x });

describe('conferirTroca (sem banco)', () => {
	test('troca válida devolve uma linha por estrutura, sem problemas', () => {
		const r = conferirTroca(base());
		expect(r.problemas).toEqual([]);
		expect(r.linhas.map((l) => [l.produto, l.de, l.para, l.quantidade])).toEqual([[100, 10, 20, 2], [101, 10, 20, 0.5], [102, 10, 20, 2]]);
	});

	test('novo obrigatório e diferente do atual', () => {
		expect(conferirTroca(base({ novo: 0 })).problemas).toEqual(['Escolha o novo componente.']);
		expect(conferirTroca(base({ novo: 10, componente: comp({ codigo: 10 }) })).problemas[0]).toMatch(/diferente do componente a substituir/);
	});

	test('novo não encontrado, sem unidade base e sem custo médio (desktop)', () => {
		expect(conferirTroca(base({ componente: null })).problemas.join()).toMatch(/não encontrado/);
		expect(conferirTroca(base({ componente: comp({ base: false }) })).problemas.join()).toMatch(/fator 1/);
		expect(conferirTroca(base({ componente: comp({ custo_medio: 0 }) })).problemas.join()).toMatch(/sem custo médio/);
	});

	test('sem produto marcado e produto que não usa mais o componente', () => {
		expect(conferirTroca(base({ selecionados: [] })).problemas.join()).toMatch(/Marque ao menos um produto/);
		expect(conferirTroca(base({ selecionados: [999] })).problemas.join()).toMatch(/não tem mais o componente/);
	});

	test('o próprio produto da estrutura não pode virar componente dele', () => {
		const r = conferirTroca(base({ novo: 100, componente: comp({ codigo: 100 }), selecionados: [100] }));
		expect(r.problemas.join()).toMatch(/componente dele mesmo/);
	});

	test('ciclo: o novo componente já tem o produto na estrutura dele', () => {
		const r = conferirTroca(base({ descendentes: new Map([[101, [20, 55, 101]]]) }));
		expect(r.problemas).toHaveLength(1);
		expect(r.problemas[0]).toMatch(/Produto 101 - Produto 101: .*20 › 55 › 101.*circular/);
	});

	test('repetido: o novo já está na estrutura de produtos marcados (lista os produtos, como o desktop)', () => {
		const r = conferirTroca(base({ jaTem: new Set([100, 102]) }));
		expect(r.problemas).toEqual(['O novo componente já faz parte da estrutura de: 100 - Produto 100; 102 - Produto 102. Desmarque esses produtos ou ajuste a estrutura deles no cadastro.']);
	});

	test('unidade não fracionável exige quantidade inteira', () => {
		const r = conferirTroca(base({ componente: comp({ fracionavel: 'N', unidade: 'UN' }) }));
		expect(r.problemas).toHaveLength(1);
		expect(r.problemas[0]).toMatch(/Produto 101.*não é fracionável/);
	});

	test('avisos: unidade diferente e componente inativo (não bloqueiam)', () => {
		const r = conferirTroca(base({ componente: comp({ unidade: 'UN', ativo: 'N' }) }));
		expect(r.problemas).toEqual([]);
		expect(r.avisos.join(' ')).toMatch(/unidade do novo componente \(UN\) é diferente da do atual \(KG\)/);
		expect(r.avisos.join(' ')).toMatch(/inativo/);
	});
});

describe('descendentes', () => {
	test('caminho de cada produto na estrutura do novo, sem repetir em ciclo antigo', async () => {
		const ESTR = { 20: [55], 55: [101, 56], 56: [20] };
		publico.query.mockImplementation(async (sql, { replacements }) => replacements.pais.flatMap((p) => (ESTR[p] || []).map((s) => ({ p, s }))));
		const d = await descendentes(20);
		expect(d.get(101)).toEqual([20, 55, 101]);
		expect(d.get(56)).toEqual([20, 55, 56]);
		expect(d.has(20)).toBe(false);
	});
});

describe('endpoints', () => {
	const resposta = () => {
		const res = { statusCode: 200 };
		res.status = jest.fn((c) => { res.statusCode = c; return res; });
		res.json = jest.fn((b) => { res.body = b; return res; });
		res.send = res.json;
		return res;
	};
	// Banco: componente 10 (atual) usado por 100 e 101; 20 (novo) sem estrutura e sem uso
	const COMPONENTES = { 10: { codigo: 10, descricao: 'Eletrodo E6013', ativo: 'S', custo_medio: 21.3, unidade: 'KG', fracionavel: 'S', base: 1 }, 20: { codigo: 20, descricao: 'Eletrodo E7018', ativo: 'S', custo_medio: 27.9, unidade: 'KG', fracionavel: 'S', base: 1 } };
	const updates = [];
	beforeEach(() => {
		updates.length = 0;
		auditoria.registrar.mockClear();
		helper.verificarPermissao.mockImplementation(async () => true);
		publico.transaction.mockImplementation(async (fn) => fn('T'));
		publico.query.mockImplementation(async (sql, { replacements }) => {
			if (/^UPDATE com_prod/.test(sql)) { updates.push(replacements); return [{}, {}]; }
			if (/FROM cad_prod p LEFT JOIN unid_prod u/.test(sql)) return COMPONENTES[replacements.codigo] ? [COMPONENTES[replacements.codigo]] : [];
			if (/WHERE c.SUBPRODUTO = :componente/.test(sql)) return replacements.componente === 10 ? [uso(100), uso(101)] : [];
			return [];
		});
	});

	test('sem 009.43 responde 403 com o caminho', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '009.43');
		const res = resposta();
		await engenharia.trocar({ params: { id: 10 }, body: { novo: 20, produtos: [100] } }, res);
		expect(res.statusCode).toBe(403);
		expect(res.body.message).toMatch(/Altera Item na Engenharia \(009\.43\)/);
		expect(updates).toHaveLength(0);
	});

	test('problema responde 422 com a lista e não grava', async () => {
		const res = resposta();
		await engenharia.trocar({ params: { id: 10 }, body: { novo: 10, produtos: [100] } }, res);
		expect(res.statusCode).toBe(422);
		expect(res.body.problemas.length).toBeGreaterThan(0);
		expect(updates).toHaveLength(0);
	});

	test('grava só os marcados, recalcula o custo pelo novo e registra o histórico de cada produto', async () => {
		const res = resposta();
		await engenharia.trocar({ params: { id: 10 }, body: { novo: 20, produtos: [101] } }, res);
		expect(res.statusCode).toBe(200);
		expect(updates).toEqual([{ novo: 20, antigo: 10, ids: [1010] }]);
		expect(precos.custoMedio.atualizarCompostos).toHaveBeenCalledWith(20, expect.objectContaining({ transaction: 'T', tipo: 'P' }));
		expect(auditoria.registrar).toHaveBeenCalledTimes(1);
		const log = auditoria.registrar.mock.calls[0][1];
		expect(log).toMatchObject({ tabela: 'cad_prod', registroId: 101, acao: 'A' });
		expect(log.antes).toEqual({ estrutura_10: '2 KG', estrutura_20: '' });
		expect(log.depois).toEqual({ estrutura_10: '', estrutura_20: '2 KG' });
	});

	test('sem recalcular o custo não chama o serviço de preços', async () => {
		precos.custoMedio.atualizarCompostos.mockClear();
		const res = resposta();
		await engenharia.trocar({ params: { id: 10 }, body: { novo: 20, produtos: [100, 101], recalcular_custo: false } }, res);
		expect(res.statusCode).toBe(200);
		expect(res.body.message).toMatch(/não foi recalculado/);
		expect(precos.custoMedio.atualizarCompostos).not.toHaveBeenCalled();
	});
});
