/*
 * Testes das expedições (services/vendas/expedicoes), sem banco: conferência dos dados da expedição, o que cada situação
 * permite, filtros da busca de notas e do relatório, o pedido de entrega, as situações da nota na entrega e no estorno,
 * o log e o catálogo da grid/filtro avançado. O fluxo gravado (nova, nota de outra expedição, alterar, entregar com
 * notas pendentes, estoque dos itens que baixam na expedição, aguardar, excluir) foi testado no banco real dentro de
 * uma transação desfeita no fim, conferindo que nada ficou gravado.
 * Rodar: npx jest test/vendas/expedicoes
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));

const regras = require('../../services/vendas/expedicoes/regras');
const catalogo = require('../../services/vendas/expedicoes/catalogo');
const { numeroNota } = require('../../services/vendas/expedicoes/consulta');
const { paraLog } = require('../../controllers/vendas/expedicoes');
const { compilar } = require('../../utils/filtro_avancado');

const falha = (fn) => { try { fn(); } catch (e) { return e; } throw new Error('não lançou'); };

describe('normalizar', () => {
	test('dados da expedição e notas na ordem de entrega, sem repetir', () => {
		const n = regras.normalizar({
			responsavel: '13', vendedor: 4, transportadora: '7', veiculo: 2, caracteristica_peso: '1', caracteristica_volume: 0, notas: [30, '10', 30, 'x', 0, 20],
		});
		expect(n.colunas).toEqual({ RESPONSAVEL: 13, VENDEDOR: 4, TRANSPORTADORA: 7, VEICULO: 2, CARACTERISTICA_PESO: 1, CARACTERISTICA_VOLUME: 0 });
		expect(n.notas).toEqual([30, 10, 20]);
	});

	test('responsável e ao menos um faturamento são obrigatórios, como o desktop', () => {
		const e = falha(() => regras.normalizar({ notas: [] }));
		expect(e.status).toBe(422);
		expect(e.detalhes).toEqual(['É necessário informar o responsável.', 'É necessário selecionar ao menos 1 (um) faturamento.']);
	});

	test('veículo sem transportadora é recusado', () => {
		expect(falha(() => regras.normalizar({ responsavel: 1, veiculo: 3, notas: [1] })).detalhes).toEqual(['Informe a transportadora do veículo.']);
	});
});

describe('situações', () => {
	test('aguardando entrega: altera, entrega e exclui; entregue: só volta a aguardar', () => {
		expect(['alterar', 'entregar', 'aguardar', 'excluir'].filter((a) => regras.permite(a, 'A'))).toEqual(['alterar', 'entregar', 'excluir']);
		expect(['alterar', 'entregar', 'aguardar', 'excluir'].filter((a) => regras.permite(a, 'E'))).toEqual(['aguardar']);
	});

	test('mensagens do desktop', () => {
		expect(falha(() => regras.exigir('alterar', { SITUACAO: 'E' })).message).toBe('Não é possível alterar uma expedição já entregue.');
		expect(falha(() => regras.exigir('entregar', { SITUACAO: 'E' })).message).toBe('Esta expedição já foi entregue.');
		expect(falha(() => regras.exigir('aguardar', { SITUACAO: 'A' })).message).toBe('Esta expedição já está aguardando entrega.');
		expect(falha(() => regras.exigir('excluir', { SITUACAO: 'E' })).status).toBe(409);
		expect(() => regras.exigir('excluir', { SITUACAO: 'A' })).not.toThrow();
	});
});

describe('filtros', () => {
	test('busca de notas: sem período, do primeiro dia do mês até hoje; tipo só os da tabela', () => {
		const f = regras.filtrosNotas({ filial: '2', regiao: 'x', tipo: 'i', texto: ' silva ', expedicao: '9' }, '2026-11-19');
		expect(f).toMatchObject({ emissao_de: '2026-11-01', emissao_ate: '2026-11-19', filial: 2, regiao: 0, tipo: '', texto: 'silva', expedicao: 9 });
		expect(regras.filtrosNotas({ tipo: 'v' }, '2026-11-19').tipo).toBe('V');
	});

	test('período invertido ou longo demais é recusado', () => {
		expect(falha(() => regras.filtrosNotas({ emissao_de: '2026-11-10', emissao_ate: '2026-11-01' }, '2026-11-19')).status).toBe(422);
		expect(falha(() => regras.filtrosNotas({ emissao_de: '2020-01-01', emissao_ate: '2026-11-01' }, '2026-11-19')).message).toMatch(/1\.100 dias/);
		expect(falha(() => regras.filtrosRelatorio({ de: '2026-11-10', ate: '2026-11-01' })).status).toBe(422);
	});

	test('relatório: situação e agrupamento conhecidos (produto por padrão, como o desktop)', () => {
		expect(regras.filtrosRelatorio({ situacao: 'e', agrupar: 'faturamento', responsavel: '3' })).toMatchObject({ situacao: 'E', agrupar: 'faturamento', responsavel: 3 });
		expect(regras.filtrosRelatorio({ situacao: 'X', agrupar: 'cliente' })).toMatchObject({ situacao: '', agrupar: 'produto' });
	});
});

describe('entrega', () => {
	test('pedido de entrega: notas escolhidas exigem a data, que não pode ser futura', () => {
		expect(regras.pedidoEntrega({ entregar_notas: [5, '5', 7], data_entrega: '2026-11-19', retirar_pendentes: 'S' }, '2026-11-19'))
			.toEqual({ notas: [5, 7], dataEntrega: '2026-11-19', retirarPendentes: true });
		expect(falha(() => regras.pedidoEntrega({ entregar_notas: [5] }, '2026-11-19')).status).toBe(422);
		expect(falha(() => regras.pedidoEntrega({ entregar_notas: [5], data_entrega: '2026-11-20' }, '2026-11-19')).status).toBe(422);
		expect(regras.pedidoEntrega({}, '2026-11-19')).toEqual({ notas: [], dataEntrega: '', retirarPendentes: false });
	});

	test('situação de expedição da nota: parcial se algum item não saiu por inteiro', () => {
		expect(regras.situacaoExpedicaoNota([{ quantidade: 2, qtde_expedida: 2 }, { quantidade: 1, qtde_expedida: 1 }])).toBe('I');
		expect(regras.situacaoExpedicaoNota([{ quantidade: 2, qtde_expedida: 1 }, { quantidade: 1, qtde_expedida: 1 }])).toBe('P');
		expect(regras.situacaoExpedicaoNota([])).toBe('I');
	});

	test('estorno: sem nada expedido a nota volta a não expedida', () => {
		expect(regras.situacaoExpedicaoEstorno([{ quantidade: 2, qtde_expedida: 0 }])).toBe('N');
		expect(regras.situacaoExpedicaoEstorno([{ quantidade: 2, qtde_expedida: 1 }])).toBe('P');
	});
});

describe('nota e log', () => {
	test('número da nota como o desktop mostra', () => {
		expect(numeroNota('NE', 141309)).toBe('NE-000141309');
		expect(numeroNota('', 5)).toBe('000000005');
	});

	test('uma linha por parte, com as notas na ordem', () => {
		expect(paraLog({
			texto_situacao: 'Aguardando entrega', texto_responsavel: '13 - ANA', texto_vendedor: '', texto_transportadora: '7 - TRANSP', texto_veiculo: 'ABC1D23', placa: 'ABC1D23',
			notas: [{ numero: 'NE-000000030' }, { numero: 'NE-000000010' }],
		})).toMatchObject({ situacao: 'Aguardando entrega', responsavel: '13 - ANA', veiculo: 'ABC1D23', notas: 'NE-000000030, NE-000000010' });
		expect(paraLog(null)).toBeNull();
	});
});

describe('catálogo', () => {
	test('colunas com ordenação apontam para ORDENACOES', () => {
		const ords = catalogo.ORDENACOES();
		Object.values(catalogo.colunas()).filter((c) => c.ordem).forEach((c) => expect(ords[c.ordem]).toBeDefined());
	});

	test('filtros prontos compilam', () => {
		catalogo.ATALHOS.forEach((a) => expect(compilar(a.definicao, catalogo.campos(), { permitido: () => true }).sql).toBeTruthy());
	});
});
