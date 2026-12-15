/*
 * Consultas de Compras > Movimentação de estoque e Evolução de estoque (controllers/compra/movimentacao_estoque.js e
 * evolucao_estoque.js), sem banco: mvto_produtos.QUANTIDADE já está na unidade base e não pode ser multiplicada pelo
 * fator outra vez (o erro mostrava o movimento 408701, 20 UND = 125 M2, como 781,25 M2 / "125 UND"); a quantidade do
 * documento é QUANTIDADE / FATOR_QTDE; a posição pode ser exibida na unidade base, de entrada ou de saída.
 * Rodar: npx jest test/estoque/movimentacao_consultas
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), ehSupervisor: () => true, verificarDecodificarPk: (v) => v }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => '') }));

const principal = require('../../databases/sq_principal');
const controller = require('../../controllers/compra/movimentacao_estoque');

const res = () => {
	const r = { statusCode: 200, corpo: null };
	r.status = (c) => { r.statusCode = c; return r; };
	r.json = (c) => { r.corpo = c; return r; };
	return r;
};

// Produto 5722 (M2 fator 1 saída, UND fator 6,25 entrada) no setor 1: saldo 20 UND = 125 M2 e a nota 408701
const CADASTRO_5722 = { codigo: 5722, descricao: 'CHAPA ACRILICO 5MM', referencia: '', outro_cod: '', codigo_barras: '005722', ativo: 'S', estoque_min: 12.5, custo_medio: 205.4992, grupo_nome: 'CHAPA', unidade: 'M2', unidade_entrada: 'UND|6.2500000', unidade_saida: 'M2|1.0000000' };
const sqls = [];

beforeEach(() => {
	sqls.length = 0;
	principal.query.mockImplementation(async (sql) => {
		sqls.push(sql);
		if (/FROM `teste_publico`\.cad_vend/.test(sql)) return [{ supervisor: 'S' }];
		if (/SELECT CODIGO codigo FROM `teste_principal`\.setores/.test(sql)) return [{ codigo: 1 }];
		if (/FORMULA_ESTOQUE_REAL/.test(sql)) return [{ formula: '+funEstoqueGeral' }];
		if (/FROM `teste_principal`\.prod_setor ps/.test(sql) && /SUM\(/.test(sql) && /GROUP BY ps\.PRODUTO/.test(sql)) return [{ produto: 5722, qtd: 125 }];
		if (/COUNT\(\*\) linhas/.test(sql)) return [{ linhas: 2, produtos: 1 }];
		if (/venda_quantidade/.test(sql)) return [{ produto: 5722, venda_quantidade: 0, venda_custo: 0, entradas: 125, saidas: 0, movimentos: 1, liquido_periodo: 125, liquido_depois: 0 }];
		if (/FROM `teste_publico`\.cad_prod p/.test(sql)) return [CADASTRO_5722];
		if (/MAX\(m\.DATA_MVTO\)/.test(sql)) return [{ produto: 5722, ultimo: '2026-10-05' }];
		if (/SELECT COUNT\(\*\) total/.test(sql)) return [{ total: 1 }];
		if (/m\.CODIGO codigo, m\.CHAVE_MVTO chave/.test(sql)) {
			return [{ codigo: 408701, chave: 34659, tipo: 'F', ent_sai: 'E', data: '2026-10-05', hora: '17:50', produto: 5722, descricao: 'CHAPA ACRILICO 5MM',
				unidade_mov: 'UND', fator_qtde: 6.25, quantidade_mov: 20, quantidade: 125, cfop: '2.128', total: 25687.4, custo_medio: 1166.76976, setor: 1, setor_nome: 'EST ALMOXARIFADO', filial: 1 }];
		}
		if (/FROM `teste_principal`\.cad_nf n/.test(sql)) return [{ codigo: 34659, numero: 26896, filial: 1, serie: 'PE', participante: 'CRISTAL E CORES', cli_for: 'F' }];
		if (/SUM\(IF\(m\.ENT_SAI = 'E'/.test(sql)) return [];
		return [];
	});
});

const semFatorDuplo = () => sqls.filter((s) => /mvto_produtos/.test(s)).forEach((s) => expect(s).not.toMatch(/QUANTIDADE \* m\.FATOR_QTDE/));

test('movimentos: 408701 = 20 UND no documento e 125 M2 na unidade base', async () => {
	const r = res();
	await controller.movimentos({ query: { setor: '1', produto: '5722' }, userId: 1 }, r);
	expect(r.statusCode).toBe(200);
	const m = r.corpo.data[0];
	expect(m).toMatchObject({ quantidade: 125, unidade: 'M2', quantidade_mov: 20, unidade_mov: 'UND', fator_qtde: 6.25, quantidade_base: 125 });
	const sql = sqls.find((s) => /m\.CODIGO codigo, m\.CHAVE_MVTO chave/.test(s));
	expect(sql).toContain('(m.QUANTIDADE / IFNULL(NULLIF(m.FATOR_QTDE, 0), 1)) quantidade_mov, m.QUANTIDADE quantidade');
	semFatorDuplo();
});

test('movimentos na unidade de entrada: 125 M2 = 20 UND', async () => {
	const r = res();
	await controller.movimentos({ query: { setor: '1', produto: '5722', unidade: 'entrada' }, userId: 1 }, r);
	expect(r.corpo.data[0]).toMatchObject({ quantidade: 20, unidade: 'UND', fator_unidade: 6.25, quantidade_base: 125 });
	expect(r.corpo.unidade.escolha).toBe('entrada');
});

test('posição por produto: entradas e saldo sem multiplicar de novo (base), e na unidade de entrada', async () => {
	const r = res();
	await controller.produtos({ query: { setor: '1', situacao: 'todos', ativo: '' }, userId: 1 }, r);
	const p = r.corpo.data[0];
	expect(p).toMatchObject({ estoque_atual: 125, entradas: 125, saldo_inicial: 0, saldo_final: 125, unidade: 'M2', fator_unidade: 1 });
	semFatorDuplo();
	const venda = sqls.find((s) => /venda_quantidade/.test(s));
	expect(venda).toContain('SUM(IF(m.DATA_MVTO <= :data_final AND m.ENT_SAI = \'E\' AND 1 = 1, m.QUANTIDADE, 0)) entradas');

	const r2 = res();
	await controller.produtos({ query: { setor: '1', situacao: 'todos', ativo: '', unidade: 'entrada' }, userId: 1 }, r2);
	const e = r2.corpo.data[0];
	expect(e).toMatchObject({ estoque_atual: 20, entradas: 20, saldo_final: 20, estoque_min: 2, unidade: 'UND', fator_unidade: 6.25 });
	// custo por UND = custo por M2 × 6,25; o valor do estoque não muda com a unidade
	expect(e.custo_medio).toBeCloseTo(1284.37, 2);
	expect(e.valor_estoque).toBe(p.valor_estoque);
});

test('estoque atual: linha de setor com fator zerado usa o fator da unidade ligada (ou 1)', async () => {
	const r = res();
	await controller.produtos({ query: { setor: '1', situacao: 'todos' }, userId: 1 }, r);
	const sql = sqls.find((s) => /FROM `teste_principal`\.prod_setor ps/.test(s) && /GROUP BY ps\.PRODUTO/.test(s));
	expect(sql).toContain('LEFT JOIN `teste_publico`.unid_prod ups ON ups.CODIGO = ps.ID_UNID_PROD');
	expect(sql).toContain('IF(ps.FATOR_QTDE > 0, ps.FATOR_QTDE, IF(IFNULL(ups.FATOR_QTDE, 0) > 0, ups.FATOR_QTDE, 1))');
});

test('resumo: informa a unidade e as linhas com fator zerado; por tipo na unidade escolhida', async () => {
	const r = res();
	await controller.resumo({ query: { setor: '1', unidade: 'saida' }, userId: 1 }, r);
	expect(r.statusCode).toBe(200);
	expect(r.corpo.unidade.escolha).toBe('saida');
	expect(r.corpo.fator_zerado).toEqual({ linhas: 2, produtos: 1 });
	const porTipo = sqls.find((s) => /GROUP BY m\.TIPO/.test(s));
	expect(porTipo).toContain("WHERE PADR_SAI = 'S' GROUP BY PRODUTO) ux ON ux.PRODUTO = m.PRODUTO");
	expect(porTipo).toContain('(m.QUANTIDADE / IFNULL(ux.fator, 1))');
	semFatorDuplo();
});

test('evolução de estoque: movimentos sem multiplicar pelo fator e saldo pela linha (fator zerado = unidade)', async () => {
	const evolucao = require('../../controllers/compra/evolucao_estoque');
	const fn = evolucao.painel;
	const r = res();
	await fn({ query: { ano: '2026', setor: '1' }, userId: 1 }, r);
	const mov = sqls.find((s) => /liquido/.test(s) && /mvto_produtos/.test(s));
	expect(mov).toContain("SUM(IF(m.ENT_SAI = 'E', 1, -1) * m.QUANTIDADE) liquido");
	semFatorDuplo();
});

describe('estoqueReal.calcularPosicao com somenteFormula', () => {
	const formula = { componentes: [{ chave: 'estoque_geral', ativo: true, sinal: 1 }, { chave: 'compra', ativo: false, sinal: 1 }, { chave: 'transferencia_saida', ativo: true, sinal: -1 }] };
	const consultasDe = (trecho) => sqls.filter((s) => s.includes(trecho)).length;

	test('sem a opção calcula todas as partes (a Movimentação de estoque mostra cada uma)', async () => {
		await controller.estoqueReal.calcularPosicao({ setores: [1], produto: null, produtos: [] }, formula);
		expect(consultasDe('cad_comp CC')).toBe(1);
		expect(consultasDe('cad_orca CO')).toBeGreaterThan(0);
	});

	test('com a opção calcula só o estoque atual, as partes ativas e as extras pedidas', async () => {
		await controller.estoqueReal.calcularPosicao({ setores: [1], produto: null, produtos: [] }, formula, { somenteFormula: true, extras: ['venda'] });
		expect(consultasDe('prod_setor ps')).toBe(1);
		expect(consultasDe('M.ORIGEM IN (:setores)')).toBe(1);
		expect(consultasDe('cad_comp CC')).toBe(0);
		expect(consultasDe("CO.SITUACAO IN ('AI', 'AP', 'FP')")).toBe(1);
		expect(consultasDe("CO.SITUACAO = 'EA'")).toBe(0);
	});
});
