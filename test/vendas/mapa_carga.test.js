/*
 * Testes dos mapas de carga (services/vendas/mapa_carga), sem banco: conferência dos dados do mapa, o que cada situação
 * permite, filtros da busca de pedidos e do relatório, opções da impressão, o log e o catálogo da grid/filtro avançado.
 * O fluxo gravado (novo, pedido de outro mapa, alterar, entregar, aguardar, excluir) foi testado no banco real só com
 * mapas TESTE.
 * Rodar: npx jest test/vendas/mapa_carga
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));

const regras = require('../../services/vendas/mapa_carga/regras');
const catalogo = require('../../services/vendas/mapa_carga/catalogo');
const { paraLog } = require('../../controllers/vendas/mapa_carga');
const { compilar } = require('../../utils/filtro_avancado');

const falha = (fn) => { try { fn(); } catch (e) { return e; } throw new Error('não lançou'); };

describe('normalizar', () => {
	test('dados do mapa e pedidos na ordem de entrega, sem repetir', () => {
		const n = regras.normalizar({
			responsavel: '13', vendedor: 4, transportadora: '7', veiculo: 2, caracteristica_peso: '1', caracteristica_volume: 0, observacao: '  Rota sul ',
			pedidos: [30, '10', 30, 'x', 0, 20],
		});
		expect(n.colunas).toEqual({ RESPONSAVEL: 13, VENDEDOR: 4, TRANSPORTADORA: 7, VEICULO: 2, CARACTERISTICA_PESO: 1, CARACTERISTICA_VOLUME: 0, OBSERVACAO: 'Rota sul' });
		expect(n.pedidos).toEqual([30, 10, 20]);
	});

	test('responsável e ao menos um pedido são obrigatórios, como o desktop', () => {
		const e = falha(() => regras.normalizar({ pedidos: [] }));
		expect(e.status).toBe(422);
		expect(e.detalhes).toEqual(['É necessário informar o responsável.', 'É necessário selecionar ao menos 1 (um) pedido.']);
	});

	test('veículo sem transportadora e observação longa são recusados', () => {
		const e = falha(() => regras.normalizar({ responsavel: 1, veiculo: 3, observacao: 'x'.repeat(501), pedidos: [1] }));
		expect(e.detalhes).toEqual(['Informe a transportadora do veículo.', 'A observação vai até 500 caracteres.']);
	});
});

describe('situações', () => {
	test('aguardando entrega: altera, entrega e exclui; entregue: só volta a aguardar', () => {
		expect(['alterar', 'entregar', 'aguardar', 'excluir'].filter((a) => regras.permite(a, 'A'))).toEqual(['alterar', 'entregar', 'excluir']);
		expect(['alterar', 'entregar', 'aguardar', 'excluir'].filter((a) => regras.permite(a, 'E'))).toEqual(['aguardar']);
	});

	test('mensagens do desktop', () => {
		expect(falha(() => regras.exigir('alterar', { SITUACAO: 'E' })).message).toBe('Não é possível alterar um mapa de carga já entregue.');
		expect(falha(() => regras.exigir('entregar', { SITUACAO: 'E' })).message).toBe('Este mapa de carga já foi entregue.');
		expect(falha(() => regras.exigir('aguardar', { SITUACAO: 'A' })).message).toBe('Este mapa de carga já está aguardando entrega.');
		expect(falha(() => regras.exigir('excluir', { SITUACAO: 'E' })).status).toBe(409);
		expect(() => regras.exigir('excluir', { SITUACAO: 'A' })).not.toThrow();
	});
});

describe('filtros', () => {
	test('busca de pedidos: sem período, do primeiro dia do mês até hoje', () => {
		const f = regras.filtrosPedidos({ filial: '2', regiao: 'x', texto: ' silva ', mapa: '9' }, '2026-11-19');
		expect(f).toMatchObject({ cadastro_de: '2026-11-01', cadastro_ate: '2026-11-19', filial: 2, regiao: 0, texto: 'silva', mapa: 9 });
	});

	test('período invertido é recusado', () => {
		expect(falha(() => regras.filtrosPedidos({ cadastro_de: '2026-11-10', cadastro_ate: '2026-11-01' }, '2026-11-19')).status).toBe(422);
		expect(falha(() => regras.filtrosRelatorio({ de: '2026-11-10', ate: '2026-11-01' })).status).toBe(422);
	});

	test('relatório: situação e agrupamento conhecidos', () => {
		expect(regras.filtrosRelatorio({ situacao: 'e', agrupar: 'produto', responsavel: '3' })).toMatchObject({ situacao: 'E', agrupar: 'produto', responsavel: 3 });
		expect(regras.filtrosRelatorio({ situacao: 'X', agrupar: 'cliente' })).toMatchObject({ situacao: '', agrupar: 'pedido' });
	});

	test('impressão: as opções do Detalhado não valem no Simples', () => {
		expect(regras.opcoesImpressao({ modelo: 'simples', endereco_cliente: 'S', ordenar_sequencia: 'S' })).toEqual({ modelo: 'simples', endereco_cliente: false, endereco_transportadora: false, ordenar_sequencia: false });
		expect(regras.opcoesImpressao({ endereco_cliente: 'S', ordenar_sequencia: '1' })).toEqual({ modelo: 'detalhado', endereco_cliente: true, endereco_transportadora: false, ordenar_sequencia: true });
	});
});

describe('log', () => {
	test('uma linha por parte, com os pedidos na ordem', () => {
		expect(paraLog({
			texto_situacao: 'Aguardando entrega', texto_responsavel: '13 - ANA', texto_vendedor: '', texto_transportadora: '7 - TRANSP', texto_veiculo: 'ABC1D23', placa: 'ABC1D23',
			observacao: 'Rota', pedidos: [{ codigo: 30 }, { codigo: 10 }],
		})).toMatchObject({ situacao: 'Aguardando entrega', responsavel: '13 - ANA', veiculo: 'ABC1D23', pedidos: '30, 10' });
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
