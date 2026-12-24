/*
 * Dados do veículo novo por item da nota de saída (services/financeiro/dados_veiculo_nfe.js): formatos do grupo veicProd
 * da NF-e e a gravação em mvto_produtos_dados_veiculo.
 * Rodar: npx jest test/financeiro/dados_veiculo_nfe
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mockConsultar = jest.fn();
jest.mock('../../services/financeiro/baixa/banco', () => ({ consultar: (...a) => mockConsultar(...a) }));
const { CAMPOS, lerDigitado, chassisRepetidos, descrever, gravarDoItem, daNota } = require('../../services/financeiro/dados_veiculo_nfe');
const ok = require('./dados_veiculo_exemplo');

const erros = (extra) => lerDigitado({ ...ok, ...extra }, { quantidade: 1, rotulo: 'Item 1' }).erros;

describe('lerDigitado', () => {
	test('só com os obrigatórios: chassi em maiúsculas e o resto com o valor inicial', () => {
		const r = lerDigitado(ok, { quantidade: 1 });
		expect(r).toMatchObject({ erros: [], avisos: [], linha: { chassi: '9BWZZZ377VT004251', serial: '0', numero_motor: '0', tipo_pintura: '0', peso_bruto: 0, tipo_operacao: '0', condicao_vin: 'N', condicao_veiculo: '1', restricao: '0' } });
		expect(Object.keys(r.linha)).toEqual(CAMPOS.map((c) => c.chave));
	});
	test('nada informado: sem linha e sem erro', () => {
		for (const v of [undefined, null, {}, { chassi: ' ' }]) expect(lerDigitado(v)).toEqual({ linha: null, erros: [], avisos: [] });
		expect(lerDigitado([ok]).erros).toHaveLength(1);
	});
	test('um erro por campo obrigatório vazio', () => {
		expect(lerDigitado({ chassi: ok.chassi }, { rotulo: 'Item 3' }).erros).toHaveLength(9);
		expect(erros({ tipo_veiculo: '' })).toEqual(['Item 1: dados do veículo, informe: tipo de veículo.']);
	});
	test.each([
		['chassi', '9BWZZZ377VT00425'], ['chassi', '9BWZZZ377 T004251'], ['codigo_marca_modelo', '12A'], ['codigo_marca_modelo', '1234567'],
		['ano_modelo', '26'], ['tipo_veiculo', '09'], ['tipo_combustivel', '19'], ['codigo_cor_denatran', '4'], ['restricao', '5'], ['codigo_cor_montadora', '12345'],
		['tipo_pintura', 'AB'], ['peso_bruto', '100000'], ['peso_bruto', '-1'], ['capacidade_maxima_tracao', '1000'], ['potencia_cavalos', '1,5'], ['cilindradas', '10000'], ['lotacao', 'x'],
	])('%s = %s é recusado', (campo, valor) => { expect(erros({ [campo]: valor })).toHaveLength(1); });
	test('números com vírgula e com as casas do campo', () => {
		expect(lerDigitado({ ...ok, peso_liquido: '1250,555', peso_bruto: 2000, capacidade_maxima_tracao: '45,12345' }, { quantidade: 1 }).linha)
			.toMatchObject({ peso_liquido: 1250.56, peso_bruto: 2000, capacidade_maxima_tracao: 45.1235 });
	});
	test('avisos: quantidade diferente de 1, modelo antes da fabricação, bruto menor que o líquido', () => {
		expect(lerDigitado({ ...ok, ano_modelo: 2025, peso_liquido: 10, peso_bruto: 5 }, { quantidade: 2 }).avisos).toHaveLength(3);
	});
});

test('chassisRepetidos e descrever', () => {
	const veiculo = lerDigitado(ok, { quantidade: 1 }).linha;
	expect(chassisRepetidos([{ rotulo: 'Item 1', veiculo }, { rotulo: 'Item 2', veiculo: null }])).toEqual([]);
	expect(chassisRepetidos([{ rotulo: 'Item 1', veiculo }, { rotulo: 'Item 2', veiculo }])).toEqual(['Item 2: o chassi 9BWZZZ377VT004251 já está em outro item desta nota (Item 1).']);
	expect(descrever([{ numero: 1, veiculo }, { numero: 2, veiculo: null }])).toBe('Item 1: chassi 9BWZZZ377VT004251, 2026/2027, marca/modelo 123456');
	expect(descrever([{ numero: 1 }])).toBe('');
});

test('gravarDoItem: uma linha com todas as colunas, na transação da nota; sem veículo, nada', async () => {
	const query = jest.fn().mockResolvedValue([]);
	const transaction = { sequelize: { query } };
	expect(await gravarDoItem({ nota: 9, item: 2, linha: null }, { transaction })).toBe(false);
	expect(query).not.toHaveBeenCalled();
	await gravarDoItem({ nota: 9, item: 2, linha: lerDigitado(ok, { quantidade: 1 }).linha }, { transaction });
	const [sql, opcoes] = query.mock.calls[0];
	expect(opcoes.transaction).toBe(transaction);
	for (const m of sql.match(/:(\w+)/g)) expect(opcoes.replacements).toHaveProperty(m.slice(1));
	expect(sql.match(/:(\w+)/g)).toHaveLength(26);
});

test('daNota: por item, com os números convertidos', async () => {
	mockConsultar.mockResolvedValue([{ ITEM: 2, chassi: 'X', ano_modelo: 2027, peso_bruto: '10.50' }]);
	expect((await daNota(9)).get(2)).toMatchObject({ chassi: 'X', ano_modelo: 2027, peso_bruto: 10.5, serial: '' });
});
