// Modelos de DRE: mais de uma variável no mesmo bloco, cada uma somando ou subtraindo. Sem banco (consultas falsas).
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'dp', banco: (s) => `dp_${s}`, config: () => '0', porEmpresa: (criar) => () => criar(), multiEmpresa: () => false }));
jest.mock('../../databases/sq_financeiro', () => ({ query: jest.fn(async () => []), escape: (v) => `'${v}'`, define: () => ({}), transaction: jest.fn() }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []), escape: (v) => `'${v}'`, define: () => ({}), transaction: jest.fn() }));

const calculo = require('../../services/financeiro/dre_calculo');
const dre = require('../../services/financeiro/dre');
const blocoVariavel = require('../../services/financeiro/dre_bloco_variavel');
const filiais = require('../../utils/filiais_usuario');
const bancoFinanceiro = require('../../databases/sq_financeiro');

const VARIAVEIS = [
	{ variavel_id: 1, variavel_identificador: 'impostos', variavel_nome: 'Impostos', variavel_origem: 'D', variavel_ativo: 'S' },
	{ variavel_id: 2, variavel_identificador: 'comissoes', variavel_nome: 'Comissões', variavel_origem: 'D', variavel_ativo: 'S' },
	{ variavel_id: 3, variavel_identificador: 'estorno', variavel_nome: 'Estornos', variavel_origem: 'D', variavel_ativo: 'S' },
];

/** Banco com um modelo de dois blocos: o 11 com as linhas de "gravadas" e a fórmula 12, que abate o 11. */
function banco({ tabela = 1, gravadas = [], sinal = '-' } = {}) {
	jest.spyOn(filiais, 'permitidas').mockResolvedValue(null);
	bancoFinanceiro.query.mockImplementation(async (sql) => {
		if (/information_schema\.TABLES/.test(sql)) return [{ qtd: tabela }];
		if (/dre_modelo WHERE CODIGO/.test(sql)) return [{ codigo: 1, nome: 'M', ativo: 'S' }];
		if (/dre_modelo_bloco B LEFT JOIN/.test(sql)) return [
			{ codigo: 11, ordem: 1, nome: 'Deduções', tipo: 'variavel', sinal, ...VARIAVEIS[0] },
			{ codigo: 12, ordem: 2, nome: 'Resultado', tipo: 'formula', sinal: '+' },
		];
		if (/dre_modelo_bloco_formula/.test(sql)) return [{ bloco: 12, bloco_ordem: 1, operador: '+' }];
		if (/dre_modelo_bloco_variavel/.test(sql)) return gravadas;
		if (/dre_variavel WHERE CODIGO IN/.test(sql)) return VARIAVEIS;
		if (/FROM .*dre_variavel_valor/.test(sql)) return [
			{ variavel: 1, periodo: '2026-01', valor: '100.10' }, { variavel: 2, periodo: '2026-01', valor: '50.20' }, { variavel: 3, periodo: '2026-01', valor: '30' },
		];
		return [];
	});
}
const apurar = () => dre.apurar({ userId: 1 }, 1, { de: '2026-01', ate: '2026-01' });

afterEach(() => { jest.restoreAllMocks(); bancoFinanceiro.query.mockReset(); });

test('o bloco soma e subtrai as variáveis e a fórmula usa o total', async () => {
	banco({ gravadas: [{ bloco: 11, variavel: 1, operador: '+' }, { bloco: 11, variavel: 2, operador: '+' }, { bloco: 11, variavel: 3, operador: '-' }] });
	const r = await apurar();
	const [bloco, resultado] = r.linhas;
	expect(bloco.brutos['2026-01']).toBe(120.3);
	expect(bloco.valores['2026-01']).toBe(-120.3);
	expect(resultado.valores['2026-01']).toBe(-120.3);
	expect(bloco.variaveis.map((v) => [v.codigo, v.operador, v.valores['2026-01'], v.editavel])).toEqual([[1, '+', 100.1, true], [2, '+', 50.2, true], [3, '-', 30, true]]);
	expect(bloco.editavel).toBe(true);
	expect(bloco.variavel.codigo).toBe(1);
});

test('base sem a tabela nova (ou bloco sem linhas nela) usa a variável da coluna antiga', async () => {
	for (const opcoes of [{ tabela: 0 }, { tabela: 1, gravadas: [] }]) {
		banco(opcoes);
		const r = await apurar();
		expect(r.linhas[0].variaveis.map((v) => [v.codigo, v.operador])).toEqual([[1, '+']]);
		expect(r.linhas[0].valores['2026-01']).toBe(-100.1);
	}
});

test('valor digitado é aceito em qualquer variável do bloco, não só na primeira', async () => {
	banco({ gravadas: [{ bloco: 11, variavel: 1, operador: '+' }, { bloco: 11, variavel: 2, operador: '-' }] });
	await expect(dre.gravarValores({ userId: 1 }, 1, { valores: [{ variavel_id: 2, periodo: '2026-02', valor: 10 }] })).resolves.toMatchObject({ gravados: 1 });
	await expect(dre.gravarValores({ userId: 1 }, 1, { valores: [{ variavel_id: 3, periodo: '2026-02', valor: 10 }] })).rejects.toThrow(/não é digitada neste modelo/);
});

test('validação: ao menos uma variável, todas escolhidas e sem repetir', () => {
	const validar = (b) => calculo.validarBlocos([{ ordem: 1, nome: 'A', tipo: 'variavel', ...b }]).join(' ');
	expect(validar({ variaveis: [{ variavel_id: 1, operador: '+' }, { variavel_id: 2, operador: '-' }] })).toBe('');
	expect(validar({ variavel_id: 1 })).toBe('');
	expect(validar({ variaveis: [] })).toMatch(/selecione uma variável/);
	expect(validar({ variaveis: [{ variavel_id: 1 }, { variavel_id: null }] })).toMatch(/em cada linha/);
	expect(validar({ variaveis: [{ variavel_id: 1 }, { variavel_id: '1', operador: '-' }] })).toMatch(/mais de uma vez/);
	expect(validar({ variaveis: [{ variavel_id: 1, operador: '*' }] })).toMatch(/operação inválida/);
});

test('formato antigo (variavel_id) vira uma variável somando; "variaveis" tem prioridade', () => {
	expect(blocoVariavel.lerDoBloco({ variavel_id: '7' })).toEqual([{ variavel_id: 7, operador: '+' }]);
	expect(blocoVariavel.lerDoBloco({ variavel_id: 7, variaveis: [{ variavel_id: 8, operador: '-' }] })).toEqual([{ variavel_id: 8, operador: '-' }]);
	expect(blocoVariavel.lerDoBloco({})).toEqual([]);
});
