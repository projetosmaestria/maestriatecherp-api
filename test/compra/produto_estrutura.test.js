/*
 * Estrutura (composição) do produto (controllers/compra/produto_estrutura.js): regras do desktop (CadProdutos.pas) —
 * componente com unidade de saída de fator 1, não pode ser o próprio produto nem se repetir, quantidade > 0, perda ≥ 0,
 * inteiros em unidade não fracionável — mais a recusa de ciclo, a gravação no lugar (item 1..n) e o log por componente.
 * Sem banco: as consultas são respondidas pelo mock conforme o SQL.
 * Rodar: npx jest test/compra/produto_estrutura
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(), transaction: jest.fn() }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v }));
jest.mock('../../services/precos', () => ({}));
jest.mock('../../utils/parametros_cliente', () => ({ sistema: jest.fn(async () => ({})), empresaDoLogin: jest.fn(async () => null) }));

const publico = require('../../databases/sq_publico');
const { interno } = require('../../controllers/compra/produto_estrutura');

const sqls = [];
/** Responde as consultas pelo primeiro padrão que casar com o SQL; o resto devolve vazio. */
function responder(regras) {
	publico.query.mockImplementation(async (sql, opcoes) => {
		sqls.push({ sql, repl: opcoes && opcoes.replacements });
		for (const [padrao, resposta] of regras) if (padrao.test(sql)) return typeof resposta === 'function' ? resposta(sql, opcoes && opcoes.replacements) : resposta;
		return [];
	});
}

// Componentes cadastrados: 20 (fracionável, unidade base), 21 (não fracionável), 22 (sem unidade de saída com fator 1)
const COMPONENTES = {
	20: { codigo: 20, descricao: 'Tubo 1/2', fracionavel: 'S', base: 1 },
	21: { codigo: 21, descricao: 'Parafuso', fracionavel: 'N', base: 1 },
	22: { codigo: 22, descricao: 'Chapa', fracionavel: 'S', base: 0 },
};
// Estrutura gravada no banco (pai -> filhos), para a busca de ciclo
let ESTRUTURAS = {};
const BASICO = () => [
	[/FROM cad_prod p LEFT JOIN unid_prod u ON/, (sql, r) => (COMPONENTES[r.subproduto] ? [COMPONENTES[r.subproduto]] : [])],
	[/SELECT PRODUTO p, SUBPRODUTO s FROM com_prod WHERE PRODUTO IN/, (sql, r) => r.pais.flatMap((p) => (ESTRUTURAS[p] || []).map((s) => ({ p, s })))],
];

beforeEach(() => {
	publico.query.mockReset();
	sqls.length = 0;
	ESTRUTURAS = {};
	responder(BASICO());
});

const atual = (id, subproduto, quantidade, perda = 0) => ({ id, subproduto, quantidade, perda, origem: 'ESTRUTURA', descricao: `Comp ${subproduto}`, unidade: 'UN' });

describe('validação das linhas', () => {
	test('sem lista no corpo: mantém a gravada', async () => {
		const problemas = [];
		expect(await interno.montarEstrutura(undefined, [], 10, problemas)).toEqual({ estrutura: null, mudou: false });
		expect(problemas).toEqual([]);
	});

	test('linha válida, com número no formato brasileiro', async () => {
		const problemas = [];
		const r = await interno.montarEstrutura([{ subproduto: 20, quantidade: '1,5', perda: '0,15' }], [], 10, problemas);
		expect(problemas).toEqual([]);
		expect(r.mudou).toBe(true);
		expect(r.estrutura[0]).toMatchObject({ subproduto: 20, quantidade: 1.5, perda: 0.15, origem: 'ESTRUTURA' });
	});

	test('quantidade zero, perda negativa, componente vazio e o próprio produto', async () => {
		const problemas = [];
		await interno.montarEstrutura([
			{ subproduto: 20, quantidade: 0 },
			{ subproduto: 21, quantidade: 1, perda: -1 },
			{ subproduto: 0, quantidade: 1 },
			{ subproduto: 10, quantidade: 1 },
		], [], 10, problemas);
		expect(problemas).toEqual(expect.arrayContaining([
			'Estrutura, item 1: a quantidade deve ser maior que zero',
			'Estrutura, item 2: a perda não pode ser negativa',
			'Estrutura, item 3: escolha o componente',
			'Estrutura, item 4: o produto não pode ser componente dele mesmo',
		]));
	});

	test('componente repetido', async () => {
		const problemas = [];
		await interno.montarEstrutura([{ subproduto: 20, quantidade: 1 }, { subproduto: 20, quantidade: 2 }], [], 10, problemas);
		expect(problemas.some((p) => /20 aparece mais de uma vez/.test(p))).toBe(true);
	});

	test('componente sem unidade de saída com fator 1 e unidade não fracionável com quantidade quebrada', async () => {
		const problemas = [];
		await interno.montarEstrutura([{ subproduto: 22, quantidade: 1 }, { subproduto: 21, quantidade: 1.5 }, { subproduto: 99, quantidade: 1 }], [], 10, problemas);
		expect(problemas.some((p) => /Chapa\): o componente precisa ter a unidade padrão de saída com fator 1/.test(p))).toBe(true);
		expect(problemas.some((p) => /Parafuso\): a unidade do componente não é fracionável/.test(p))).toBe(true);
		expect(problemas).toContain('Estrutura, item 3: componente 99 não encontrado');
	});

	test('linha que não mudou não é conferida de novo (componente antigo fora da regra continua)', async () => {
		const problemas = [];
		const r = await interno.montarEstrutura([{ id: 5, subproduto: 22, quantidade: 1 }], [atual(5, 22, 1)], 10, problemas);
		expect(problemas).toEqual([]);
		expect(r.mudou).toBe(false);
		expect(sqls.some((s) => /FROM cad_prod p LEFT JOIN unid_prod/.test(s.sql))).toBe(false);
	});

	test('ordem trocada conta como alteração', async () => {
		const r = await interno.montarEstrutura([{ id: 6, subproduto: 21, quantidade: 1 }, { id: 5, subproduto: 20, quantidade: 1 }], [atual(5, 20, 1), atual(6, 21, 1)], 10, []);
		expect(r.mudou).toBe(true);
	});
});

describe('ciclo', () => {
	test('componente que já usa o produto (em qualquer nível) é recusado', async () => {
		ESTRUTURAS = { 20: [30], 30: [10] };
		const problemas = [];
		await interno.montarEstrutura([{ subproduto: 20, quantidade: 1 }], [], 10, problemas);
		expect(problemas.some((p) => /já usa o produto na estrutura dele \(20 › 30 › 10\)/.test(p))).toBe(true);
	});
	test('sem ciclo passa; produto novo não confere', async () => {
		ESTRUTURAS = { 20: [30], 30: [40] };
		const problemas = [];
		await interno.montarEstrutura([{ subproduto: 20, quantidade: 1 }], [], 10, problemas);
		await interno.montarEstrutura([{ subproduto: 20, quantidade: 1 }], [], 0, problemas);
		expect(problemas).toEqual([]);
	});
});

describe('gravação', () => {
	test('remove as que saíram, mantém o CODIGO das que ficam, renumera 1..n e insere as novas', async () => {
		const atuais = [atual(5, 20, 1), atual(6, 21, 2), atual(7, 22, 3)];
		const linhas = [
			{ id: 6, subproduto: 21, quantidade: 2, perda: 0, atual: atuais[1] },
			{ id: 0, subproduto: 40, quantidade: 4, perda: 0.5, atual: null },
			{ id: 5, subproduto: 20, quantidade: 1.5, perda: 0, atual: atuais[0] },
		];
		await interno.gravarEstrutura(10, linhas, atuais, {});
		const feitos = sqls.map((s) => [s.sql.replace(/\s+/g, ' ').trim(), s.repl]);
		expect(feitos[0][0]).toMatch(/^DELETE FROM com_prod WHERE PRODUTO = :produto AND CODIGO IN/);
		expect(feitos[0][1].removidas).toEqual([7]);
		expect(feitos[1][0]).toMatch(/SET SEQ = -CODIGO/);
		expect(feitos[2][1]).toMatchObject({ seq: 1, id: 6, subproduto: 21 });
		expect(feitos[2][0]).not.toMatch(/SINCRONIZADO/);
		expect(feitos[3][0]).toMatch(/^INSERT INTO com_prod/);
		expect(feitos[3][1]).toMatchObject({ seq: 2, subproduto: 40, quantidade: 4, perda: 0.5 });
		expect(feitos[4][0]).toMatch(/SINCRONIZADO = 0/);
		expect(feitos[4][1]).toMatchObject({ seq: 3, id: 5, quantidade: 1.5 });
	});
});

describe('log e totais', () => {
	test('uma linha por componente com o rótulo do componente', () => {
		const linhas = [{ subproduto: 20, descricao: 'Tubo', quantidade: 2, perda: 0.1, unidade: 'M' }, { subproduto: 21, descricao: 'Parafuso', quantidade: 4, perda: 0, unidade: 'UN' }];
		expect(interno.camposLog(linhas)).toEqual({ estrutura_20: '2 M + perda 0,1', estrutura_21: '4 UN' });
		expect(interno.rotulosLog(linhas, [])).toEqual({ estrutura_20: 'Estrutura: 20 - Tubo', estrutura_21: 'Estrutura: 21 - Parafuso' });
	});
	test('totais como o rodapé do desktop', () => {
		const t = interno.totais([
			{ quantidade: 2, total_custo_medio: 10, total_ult_custo: 12 },
			{ quantidade: 1.5, total_custo_medio: 3.25, total_ult_custo: 4 },
		]);
		expect(t).toEqual({ componentes: 2, quantidade: 3.5, custo_medio: 13.25, ult_custo: 16 });
	});
	test('sem Visualizar custos: tira os custos também dos níveis abaixo', () => {
		const linhas = [{ custo_medio: 1, total_custo_medio: 2, ult_custo: 3, total_ult_custo: 4, filhos: [{ custo_medio: 5, total_custo_medio: 6, ult_custo: 7, total_ult_custo: 8 }] }];
		interno.ocultarCustos(linhas);
		expect(linhas[0].custo_medio).toBeNull();
		expect(linhas[0].filhos[0].total_ult_custo).toBeNull();
	});
});
