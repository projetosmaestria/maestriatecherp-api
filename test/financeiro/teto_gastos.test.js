/*
 * Testes do teto de gastos (services/financeiro/teto_gastos.js), sem banco: parâmetro desligado, permissão 115.22,
 * cenário e valor do mês, consumido com a empresa do cenário e sem o próprio título, soma das parcelas da mesma
 * competência e mensagem com os valores.
 * Rodar: npx jest test/financeiro/teto_gastos
 */
jest.mock('../../databases/sq_financeiro', () => ({ query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'dp' }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn() }));

const db = require('../../databases/sq_financeiro');
const helper = require('../../utils/helper.util');
const teto = require('../../services/financeiro/teto_gastos');

let regras = [];
let executados = [];
const quando = (padrao, resposta) => regras.unshift([padrao, resposta]);
const req = { userId: 7 };

beforeEach(() => {
	regras = [];
	executados = [];
	jest.clearAllMocks();
	helper.verificarPermissao.mockResolvedValue(false);
	db.query.mockImplementation(async (sql, opcoes = {}) => {
		executados.push({ sql, repl: opcoes.replacements || {} });
		const regra = regras.find(([padrao]) => padrao.test(sql));
		if (!regra) return [];
		return typeof regra[1] === 'function' ? regra[1](opcoes.replacements || {}) : regra[1];
	});
	quando(/ATIVAR_TETO_GASTOS/, [{ v: 'S' }]);
	quando(/FROM dp_principal\.cenarios/, (r) => (r.ano === 2026 && r.centro === 5 && r.projeto === 0 && r.atividade === 0 ? [{ CODIGO: 3, FILIAL: 1 }] : []));
	quando(/SELECT VALOR_DEZ v FROM dp_principal\.cenario_previsao/, (r) => (r.plano === 33 ? [{ v: 1000 }] : []));
	quando(/FROM dp_financeiro\.ct_pagar p LEFT JOIN dp_financeiro\.ct_rateio/, [{ v: 700 }]);
	quando(/plano_financeiro WHERE CODIGO/, [{ NOME: 'Propaganda e marketing' }]);
	quando(/centro_custo WHERE CODIGO/, [{ NOME: 'Vendas externas' }]);
});

const lanc = (valor, extra = {}) => ({ plano: 33, centro: 5, projeto: 0, atividade: 0, competencia: '12/2026', valor, ...extra });

describe('teto de gastos', () => {
	test('parâmetro desligado: não consulta cenário', async () => {
		quando(/ATIVAR_TETO_GASTOS/, [{ v: 'N' }]);
		expect(await teto.conferir(req, [lanc(5000)])).toEqual([]);
		expect(executados.some((e) => /cenarios/.test(e.sql))).toBe(false);
	});

	test('dentro do teto: grava', async () => {
		expect(await teto.conferir(req, [lanc(300)])).toEqual([]);
	});

	test('acima do teto sem 115.22: bloqueia com teto, já lançado e excesso', async () => {
		const b = await teto.conferir(req, [lanc(400)]);
		expect(b[0]).toMatch(/não tem permissão/);
		expect(b[1]).toMatch(/Competência 12\/2026/);
		expect(b[1]).toMatch(/33 - Propaganda e marketing/);
		expect(b[1]).toMatch(/5 - Vendas externas/);
		expect(b[1]).toMatch(/R\$\s1\.000,00/);
		expect(b[1]).toMatch(/R\$\s700,00/);
		expect(b[1]).toMatch(/passaria do teto em R\$\s100,00\.$/);
		expect(helper.verificarPermissao).toHaveBeenCalledWith('115.22', 7);
	});

	test('com 115.22: não confere', async () => {
		helper.verificarPermissao.mockResolvedValue(true);
		expect(await teto.conferir(req, [lanc(400)])).toEqual([]);
		expect(executados.some((e) => /cenarios/.test(e.sql))).toBe(false);
	});

	test('parcelas da mesma competência somam; outra competência sem cenário passa', async () => {
		const b = await teto.conferir(req, [lanc(200), lanc(200), lanc(5000, { competencia: '01/2027' })]);
		expect(b).toHaveLength(2);
		expect(b[1]).toMatch(/este lançamento \(R\$\s400,00\)/);
	});

	test('sem cenário para o centro de custo ou sem valor para o plano: passa', async () => {
		expect(await teto.conferir(req, [lanc(5000, { centro: 9 })])).toEqual([]);
		expect(await teto.conferir(req, [lanc(5000, { plano: 40 })])).toEqual([]);
	});

	test('consumido: empresa do cenário, dimensões informadas e sem o próprio título', async () => {
		await teto.conferir(req, [lanc(100)], { ignorar: [55] });
		const consumo = executados.find((e) => /ct_rateio/.test(e.sql));
		expect(consumo.sql).toMatch(/p\.FILIAL = :filial/);
		expect(consumo.sql).toMatch(/p\.CODIGO NOT IN \(:ignorar\)/);
		expect(consumo.sql).not.toMatch(/:projeto/);
		expect(consumo.repl).toMatchObject({ filial: 1, competencia: '12/2026', plano: 33, centro: 5, ignorar: [55] });
	});

	test('exigir lança ErroTetoGastos com status 403 e o caminho da permissão', async () => {
		await expect(teto.exigir(req, [lanc(400)])).rejects.toMatchObject({ status: 403 });
		try { await teto.exigir(req, [lanc(400)]); } catch (e) { expect(e.mensagem).toMatch(/115\.22/); }
	});

	test('doTitulo usa os campos do título a pagar (centro_custo = plano, depart = centro)', () => {
		expect(teto.doTitulo({ centro_custo: 33, depart: 5, id_projeto: null, id_atividade: 2, competencia: '12/2026', valor: '10.00' }))
			.toEqual({ plano: 33, centro: 5, projeto: null, atividade: 2, competencia: '12/2026', valor: '10.00' });
	});
});
