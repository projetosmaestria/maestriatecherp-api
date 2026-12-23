// Modelos de DRE: contas, variáveis e fórmula no mesmo bloco (tipo "misto"). Sem banco (consultas falsas).
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'dp', banco: (s) => `dp_${s}`, config: () => '0', porEmpresa: (criar) => () => criar(), multiEmpresa: () => false }));
jest.mock('../../databases/sq_financeiro', () => ({ query: jest.fn(async () => []), escape: (v) => `'${v}'`, define: () => ({}), transaction: jest.fn() }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []), escape: (v) => `'${v}'`, define: () => ({}), transaction: jest.fn() }));

const calculo = require('../../services/financeiro/dre_calculo');
const dre = require('../../services/financeiro/dre');
const filiais = require('../../utils/filiais_usuario');
const bancoFinanceiro = require('../../databases/sq_financeiro');
const bancoPrincipal = require('../../databases/sq_principal');

const MES = '2026-01';
const VARIAVEL = { variavel_id: 1, variavel_identificador: 'impostos', variavel_nome: 'Impostos', variavel_origem: 'D', variavel_ativo: 'S' };

/** Modelo: 1 = contas (1.01), 2 = misto (conta 2.01 − variável 1 + bloco 1), 3 = fórmula que abate o 2. */
function banco({ sinal = '+' } = {}) {
	jest.spyOn(filiais, 'permitidas').mockResolvedValue(null);
	bancoPrincipal.query.mockImplementation(async (sql) => (/FROM plano_financeiro/.test(sql) ? [
		{ CODIGO: 10, COD_CONTABIL: '1.01', NOME: 'Vendas', ATIVO: 'S' }, { CODIGO: 20, COD_CONTABIL: '2.01', NOME: 'Despesas', ATIVO: 'S' },
	] : []));
	bancoFinanceiro.query.mockImplementation(async (sql) => {
		if (/information_schema\.TABLES/.test(sql)) return [{ qtd: /dre_modelo_bloco_variavel/.test(sql) ? 1 : 0 }];
		if (/dre_modelo WHERE CODIGO/.test(sql)) return [{ codigo: 1, nome: 'M', ativo: 'S' }];
		if (/dre_modelo_bloco B LEFT JOIN/.test(sql)) return [
			{ codigo: 11, ordem: 1, nome: 'Receita', tipo: 'contas', sinal: '+' },
			{ codigo: 12, ordem: 2, nome: 'Margem', tipo: 'misto', sinal, ...VARIAVEL },
			{ codigo: 13, ordem: 3, nome: 'Resultado', tipo: 'formula', sinal: '+' },
		];
		if (/dre_modelo_bloco_conta/.test(sql)) return [{ bloco: 11, plano: 10 }, { bloco: 12, plano: 20 }];
		if (/dre_modelo_bloco_formula/.test(sql)) return [{ bloco: 12, bloco_ordem: 1, operador: '+' }, { bloco: 13, bloco_ordem: 2, operador: '-' }];
		if (/dre_modelo_bloco_variavel/.test(sql)) return [{ bloco: 12, variavel: 1, operador: '-' }];
		if (/dre_variavel WHERE CODIGO IN/.test(sql)) return [VARIAVEL];
		if (/FROM .*dre_variavel_valor/.test(sql)) return [{ variavel: 1, periodo: MES, valor: '100' }];
		if (/ct_receb/.test(sql) && !/ct_pagar/.test(sql)) return [{ PERIODO: MES, PLANO: 10, VALOR: 1000 }];
		if (/ct_pagar/.test(sql) && !/ct_receb/.test(sql)) return [{ PERIODO: MES, PLANO: 20, VALOR: 300 }];
		return [];
	});
}
const apurar = () => dre.apurar({ userId: 1 }, 1, { de: MES, ate: MES });

afterEach(() => { jest.restoreAllMocks(); bancoFinanceiro.query.mockReset(); bancoPrincipal.query.mockReset(); });

test('o bloco misto soma contas, variáveis e fórmula, e as partes fecham com o valor da linha', async () => {
	banco();
	const { linhas: [receita, margem, resultado] } = await apurar();
	expect(receita.valores[MES]).toBe(1000);
	expect(margem.valores[MES]).toBe(600); // -300 - 100 + 1000
	expect(margem.composicao).toMatchObject({ contas: { [MES]: -300 }, variaveis: { [MES]: -100 }, formula: { [MES]: 1000 }, contas_brutas: { [MES]: -300 } });
	expect(margem.composicao.referencias).toEqual([{ ordem: 1, nome: 'Receita', operador: '+', valores: { [MES]: 1000 } }]);
	expect(margem.arvore.map((n) => n.valores[MES])).toEqual([-300]);
	expect(margem.variaveis.map((v) => [v.codigo, v.operador, v.valores[MES]])).toEqual([[1, '-', 100]]);
	expect(margem.editavel).toBe(true);
	expect(receita.composicao).toBeNull();
	expect(resultado.valores[MES]).toBe(-600);
});

test('sinal "-": vale sobre o total e as partes acompanham', async () => {
	banco({ sinal: '-' });
	const { linhas: [, margem, resultado] } = await apurar();
	expect(margem.valores[MES]).toBe(-600);
	const { contas, variaveis, formula } = margem.composicao;
	expect([contas[MES], variaveis[MES], formula[MES]]).toEqual([300, 100, -1000]);
	expect(margem.arvore[0].valores[MES]).toBe(300);
	// O misto com fórmula é um resultado: abater troca o sinal
	expect(resultado.valores[MES]).toBe(600);
});

test('abater um misto sem fórmula é como contas e variáveis: sempre −|valor|', () => {
	const blocos = (formula) => [
		{ ordem: 1, tipo: 'contas', sinal: '+' }, { ordem: 2, tipo: 'misto', sinal: '+', formula },
		{ ordem: 3, tipo: 'formula', formula: [{ bloco_ordem: 2, operador: '-' }] },
	];
	expect(calculo.calcularPeriodo(blocos([]), { 1: 0, 2: -50 })[3]).toBe(-50);
	expect(calculo.calcularPeriodo(blocos([{ bloco_ordem: 1, operador: '+' }]), { 1: 0, 2: -50 })[3]).toBe(50);
});

test('bloco só de fórmula continua sem usar o sinal', () => {
	const r = calculo.calcularPeriodo([{ ordem: 1, tipo: 'contas', sinal: '+' }, { ordem: 2, tipo: 'formula', sinal: '-', formula: [{ bloco_ordem: 1, operador: '+' }] }], { 1: 80 });
	expect(r[2]).toBe(80);
});

test('misto com uma só parte preenchida grava o tipo dela', () => {
	expect(calculo.tipoDoBloco({ tipo: 'misto', contas: [1] })).toBe('contas');
	expect(calculo.tipoDoBloco({ tipo: 'misto', contas: [], variaveis: [{ variavel_id: 1 }] })).toBe('variavel');
	expect(calculo.tipoDoBloco({ tipo: 'misto', formula: [{ bloco_ordem: 1 }] })).toBe('formula');
	expect(calculo.tipoDoBloco({ tipo: 'misto', contas: [1], formula: [{ bloco_ordem: 1 }] })).toBe('misto');
	expect(calculo.tipoDoBloco({})).toBe('contas');
});

test('validação do misto: ao menos uma parte, e cada parte com a regra dela', () => {
	const validar = (b) => calculo.validarBlocos([{ ordem: 1, nome: 'A', tipo: 'contas', contas: [1] }, { ordem: 2, nome: 'B', tipo: 'misto', ...b }]).join(' ');
	expect(validar({})).toMatch(/ao menos uma conta, uma variável ou um bloco da fórmula/);
	expect(validar({ contas: [1], variaveis: [{ variavel_id: 1 }], formula: [{ bloco_ordem: 1, operador: '+' }] })).toBe('');
	expect(validar({ contas: [1], variaveis: [{ variavel_id: null }] })).toMatch(/selecione uma variável/);
	expect(validar({ contas: [1], formula: [{ bloco_ordem: 2 }] })).toMatch(/próprio bloco/);
	expect(validar({ contas: [1], formula: [{ bloco_ordem: 3 }] })).toMatch(/blocos anteriores/);
});
