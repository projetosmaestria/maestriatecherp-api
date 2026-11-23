/*
 * Veículos: regras do histórico (leituras de km/horímetro) e das ordens de serviço do "Mais ações"
 * (services/geral/veiculo/regras.js) e o catálogo de colunas/filtro avançado (controllers/geral/veiculo_filtros.js).
 * Sem banco. O fluxo gravado (registro, ordem nova e alterada, 403 e 422) foi testado na API demo.
 * Rodar: npx jest test/geral/veiculo_acoes
 */
jest.mock('../../databases/sq_publico', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const o = f(); return () => o; } }));

const r = require('../../services/geral/veiculo/regras');
const filtros = require('../../controllers/geral/veiculo_filtros');
const { compilar } = require('../../utils/filtro_avancado');

describe('números e datas digitados', () => {
	test('ponto de milhar, vírgula decimal e número puro', () => {
		expect(r.numero('48.350')).toBe(48350);
		expect(r.numero('1.234,5')).toBe(1234.5);
		expect(r.numero('12.5')).toBe(12.5);
		expect(r.numero('')).toBe(0);
		expect(r.numero('abc')).toBeNaN();
	});
	test('datas de preenchimento do desktop ficam vazias', () => {
		expect(r.dataIso('0000-00-00')).toBe('');
		expect(r.dataIso('1899-12-30')).toBe('');
		expect(r.dataIso('2026-02-30')).toBe('');
		expect(r.dataIso('2026-11-19')).toBe('2026-11-19');
	});
});

describe('histórico: leitura do veículo (HistoricoVeicular.pas)', () => {
	const atual = { data: '2026-11-17', contador: 48000 };
	const conferir = (corpo, controla = 'QUILOMETROS') => r.conferirLeitura(corpo, { atual, controla, hoje: '2026-11-19' });

	test('leitura maior que a do cadastro atualiza o último atendimento', () => {
		const { dados, problemas } = conferir({ data: '2026-11-19', contador: '48.700', observacao: 'Pneus' });
		expect(problemas).toEqual([]);
		expect(dados.atualizar).toEqual({ data: '2026-11-19', contador: 48700 });
		expect(r.colunasLeitura('QUILOMETROS', dados.atualizar)).toEqual({ ULT_ATENDIMENTO: '2026-11-19', ULT_KM: 48700 });
	});
	test('data depois da atual com contador menor é recusada, como no desktop', () => {
		expect(conferir({ data: '2026-11-19', contador: 40000 }).problemas[0]).toMatch(/menor que a do cadastro/);
	});
	test('data antes da atual com contador maior é recusada', () => {
		expect(conferir({ data: '2026-11-01', contador: 50000 }).problemas[0]).toMatch(/maior que a do cadastro/);
	});
	test('leitura antiga e menor entra no histórico sem mexer no cadastro', () => {
		const { dados, problemas } = conferir({ data: '2026-10-01', contador: 40000 });
		expect(problemas).toEqual([]);
		expect(dados.atualizar).toBeNull();
	});
	test('só a observação vale; sem nada, pede data e contador ou observação', () => {
		expect(conferir({ observacao: 'Licenciamento pago.' }).problemas).toEqual([]);
		expect(conferir({}).problemas).toEqual(['Informe a data e a quilometragem, ou escreva uma observação']);
	});
	test('data futura, data sem contador e contador sem data', () => {
		expect(conferir({ data: '2026-11-20', contador: 49000 }).problemas).toContain('A data da leitura não pode ser futura');
		expect(conferir({ data: '2026-11-19', observacao: 'x' }).problemas).toContain('Informe a quilometragem na data da leitura');
		expect(conferir({ contador: 49000, observacao: 'x' }).problemas).toContain('Informe a data da quilometragem');
	});
	test('horímetro guarda 2 casas e atualiza as colunas do horímetro', () => {
		const { dados } = r.conferirLeitura({ data: '2026-11-19', contador: '1.250,456' }, { atual: { data: '', contador: 0 }, controla: 'HORAS', hoje: '2026-11-19' });
		expect(dados.contador).toBe(1250.46);
		expect(r.colunasLeitura('HORAS', dados.atualizar)).toEqual({ DATA_ULTIMO_HORIMETRO: '2026-11-19', ULTIMO_HORIMETRO: 1250.46 });
	});
	test('observação acima de 255 caracteres', () => {
		expect(conferir({ observacao: 'x'.repeat(256) }).problemas[0]).toMatch(/até 255/);
	});
});

describe('ordem de serviço (CadOrdemServicoEquipamentos.pas)', () => {
	const os = (corpo) => r.normalizarOS(corpo, { decimais: 3, hoje: '2026-11-19' });

	test('pede item, data de execução fora de Aberta e contador para finalizar', () => {
		const { problemas } = os({ situacao: 'FINALIZADO' });
		expect(problemas).toEqual(expect.arrayContaining([
			expect.stringMatching(/data de execução/), expect.stringMatching(/contador atual/), 'Inclua ao menos um produto ou um serviço',
		]));
	});
	test('ordem aberta com um produto; data da ordem padrão é hoje', () => {
		const n = os({ produtos: [{ produto_id: 2, quantidade: '1,5' }] });
		expect(n.problemas).toEqual([]);
		expect(n.dados).toMatchObject({ data_ordem: '2026-11-19', situacao: 'ABERTO', contador: 0 });
		expect(n.produtos).toEqual([{ codigo: 2, quantidade: 1.5, observacao: '' }]);
	});
	test('quantidade com até 2 casas (FLOAT(10,2)), mesmo com a empresa em 3', () => {
		expect(os({ produtos: [{ produto_id: 2, quantidade: '1,255' }] }).problemas[0]).toMatch(/até 2 casa/);
		expect(r.normalizarOS({ produtos: [{ produto_id: 2, quantidade: '1,5' }] }, { decimais: 0, hoje: '2026-11-19' }).problemas[0]).toMatch(/até 0 casa/);
	});
	test('itens repetidos são somados e as observações juntadas', () => {
		const n = os({ servicos: [{ servico_id: 5, quantidade: 1, observacao: 'a' }, { servico_id: 5, quantidade: 2, observacao: 'b' }] });
		expect(n.servicos).toEqual([{ codigo: 5, quantidade: 3, observacao: 'a / b' }]);
	});
	test('linha sem item, quantidade zero, situação e datas inválidas', () => {
		const { problemas } = os({ situacao: 'X', data_execucao: '2026-11-01', data_ordem: '2026-11-10', produtos: [{ quantidade: 1 }, { produto_id: 3, quantidade: 0 }] });
		expect(problemas).toEqual(expect.arrayContaining(['Situação inválida', 'Escolha o produto da linha 1', 'Quantidade inválida em produto 3', 'A data de execução não pode ser antes da data da ordem']));
	});
});

describe('contadores que a ordem grava no veículo', () => {
	const veiculo = { ULT_ATENDIMENTO: '2026-11-17', ULT_KM: 48000, ULT_REVISAO: '2026-10-05', ULT_KM_REV: 43000 };
	test('veículo por quilometragem grava a revisão (o desktop não gravava: comparava com QUILOMETRO) e sobe o atendimento', () => {
		expect(r.contadoresDaOS({ contador: 48500, data_execucao: '2026-11-19', data_ordem: '2026-11-18' }, veiculo, 'QUILOMETROS'))
			.toEqual({ ULT_KM_REV: 48500, ULT_REVISAO: '2026-11-19', ULT_ATENDIMENTO: '2026-11-19', ULT_KM: 48500 });
	});
	test('ordem antiga não volta a revisão nem baixa o atendimento', () => {
		expect(r.contadoresDaOS({ contador: 41000, data_ordem: '2026-09-01' }, veiculo, 'QUILOMETROS')).toEqual({});
	});
	test('sem contador, nada muda; horímetro usa as colunas de horas', () => {
		expect(r.contadoresDaOS({ contador: 0, data_ordem: '2026-11-19' }, veiculo, 'QUILOMETROS')).toEqual({});
		expect(r.contadoresDaOS({ contador: 120.5, data_ordem: '2026-11-19' }, {}, 'HORAS'))
			.toEqual({ ULTIMO_HORIMETRO_REVISAO: 120.5, DATA_ULTIMO_HORIMETRO_REVISAO: '2026-11-19', DATA_ULTIMO_HORIMETRO: '2026-11-19', ULTIMO_HORIMETRO: 120.5 });
	});
});

describe('catálogo da listagem de veículos', () => {
	test('colunas e campos novos: código, rodado, carroceria, horímetro e ordens de serviço', () => {
		const col = filtros.colunas();
		const cam = filtros.campos();
		['codigo', 'tipo_rodado', 'tipo_carroceria', 'ult_horimetro', 'ordens_servico'].forEach((k) => {
			expect(col[k]).toBeDefined();
			expect(cam[k]).toBeDefined();
		});
		expect(cam.ordens_abertas.sql).toContain("<> 'FINALIZADO'");
	});
	test('a contagem de orçamentos/pedidos só olha as empresas liberadas', () => {
		const cond = ' AND o.FILIAL IN (1,3)';
		expect(filtros.colunas(cond).pedidos.sql).toContain(cond);
		const sql = compilar({ op: 'E', itens: [{ campo: 'pedidos', operador: 'maior', valor: 0 }] }, filtros.campos(cond), { permitido: () => true }).sql;
		expect(sql).toContain('o.FILIAL IN (1,3)');
		expect(filtros.colunas().pedidos.sql).not.toContain('FILIAL');
	});
});
