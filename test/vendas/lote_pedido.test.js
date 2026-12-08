/*
 * Testes dos lotes de pedidos de venda (services/vendas/lote_pedido), sem banco: conferência dos dados do lote, placa,
 * o que cada situação permite, filtros da busca de pedidos, confirmações, o log e o catálogo da grid/filtro avançado.
 * O fluxo gravado (formar, pedido de outro lote, confirmar, estornar, fechar, reabrir, excluir) foi testado no banco
 * real só com lotes TESTE.
 * Rodar: npx jest test/vendas/lote_pedido
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));

const regras = require('../../services/vendas/lote_pedido/regras');
const catalogo = require('../../services/vendas/lote_pedido/catalogo');
const { paraLog } = require('../../controllers/vendas/lote_pedido');
const { compilar } = require('../../utils/filtro_avancado');

describe('normalizar', () => {
	test('dados do lote, filtros usados e pedidos sem repetir', () => {
		const n = regras.normalizar({
			descricao: ' ROTA NORTE ', entregador: '12', motorista: 3, responsavel: '4', veiculo: { tipo: 'Caminhão', marca: 'VW', modelo: 'Delivery', placa: 'abc1234' },
			filtros: { documentos: 'P', vendedor: 7, setor: 2, tipo_regiao: 'S', regiao: 9 }, pedidos: [10, '11', 10, 'x', 0],
		});
		expect(n.colunas).toMatchObject({
			DESCRICAO: 'ROTA NORTE', ENTREGADOR: 12, MOTORISTA: 3, RESPONSAVEL: 4, TIPO_VEIC: 'Caminhão', PLACA_VEIC: 'ABC-1234',
			FILTRO_VENDEDOR: 7, FILTRO_SETOR: 2, FILTRO_REGIAO: 0, FILTRO_SUBREGIAO: 9, FILTRO_ORCAPED: 'P',
		});
		expect(n.pedidos).toEqual([10, 11]);
	});

	test('sem "pedidos" no corpo os pedidos não mudam; região vai para FILTRO_REGIAO', () => {
		const n = regras.normalizar({ descricao: 'X', filtros: { tipo_regiao: 'R', regiao: 5, documentos: 'O' } });
		expect(n.pedidos).toBeNull();
		expect(n.colunas).toMatchObject({ FILTRO_REGIAO: 5, FILTRO_SUBREGIAO: 0, FILTRO_SUBREGIOES: null, FILTRO_ORCAPED: 'O' });
	});

	test('região com várias sub-regiões: FILTRO_REGIAO para o desktop e a lista em FILTRO_SUBREGIOES', () => {
		const n = regras.normalizar({ descricao: 'X', filtros: { regiao: 1, subregioes: [3, '2', 3, 'x', 0] } });
		expect(n.colunas).toMatchObject({ FILTRO_REGIAO: 1, FILTRO_SUBREGIAO: 0, FILTRO_SUBREGIOES: '3,2' });
		expect(n.regiao).toEqual({ regiao: 1, subregioes: [3, 2] });
	});

	test('uma sub-região só vai em FILTRO_SUBREGIAO, como o desktop grava', () => {
		const n = regras.normalizar({ descricao: 'X', filtros: { regiao: 1, subregioes: '4' } });
		expect(n.colunas).toMatchObject({ FILTRO_REGIAO: 0, FILTRO_SUBREGIAO: 4, FILTRO_SUBREGIOES: '4' });
	});

	test('descrição obrigatória e tamanhos das colunas', () => {
		expect(() => regras.normalizar({ descricao: ' ' })).toThrow('Informe a descrição do lote');
		expect(() => regras.normalizar({ descricao: 'x'.repeat(101) })).toThrow('A descrição vai até 100 caracteres');
		expect(() => regras.normalizar({ descricao: 'x', veiculo: { marca: 'm'.repeat(21) } })).toThrow('A marca do veículo vai até 20 caracteres');
	});
});

test('placa: formato antigo com hífen e Mercosul sem hífen', () => {
	expect(['abc1234', 'ABC-1234', 'abc1d23', ' xyz 9a88 '].map(regras.placa)).toEqual(['ABC-1234', 'ABC-1234', 'ABC1D23', 'XYZ9A88']);
});

describe('situações', () => {
	test('o que cada situação permite (como o menu do desktop)', () => {
		expect(regras.permite('confirmar', 'ABERTO')).toBe(true);
		expect(regras.permite('confirmar', 'CONFIRMADO')).toBe(false);
		expect(regras.permite('estornar', 'CONFIRMADO')).toBe(true);
		expect(regras.permite('alterar', 'EM_SEPARACAO')).toBe(false);
		expect(regras.permite('alterar', 'FECHADO')).toBe(false);
		expect(regras.permite('pedidos', 'CONFIRMADO')).toBe(false);
		expect(regras.permite('reabrir', 'ABERTO')).toBe(false);
		expect(regras.permite('excluir', 'FECHADO')).toBe(false);
		expect(regras.permite('fechar', 'SEPARADO')).toBe(true);
	});

	test('exigir lança 409 com o motivo', () => {
		expect(() => regras.exigir('excluir', { CODIGO: 1, SITUACAO: 'FECHADO' })).toThrow('Não é possível excluir um lote fechado');
		expect(() => regras.exigir('pedidos', { CODIGO: 7, SITUACAO: 'CONFIRMADO' })).toThrow('Os pedidos só mudam com o lote aberto (o lote 7 está confirmado)');
		expect(() => regras.exigir('confirmar', { CODIGO: 1, SITUACAO: 'ABERTO' })).not.toThrow();
	});
});

test('filtros da busca de pedidos: datas, situações extras e UF conferidas', () => {
	const f = regras.filtrosPedidos({ documentos: 'O', cadastro_de: '2026-01-01', cadastro_ate: '01/02/2026', situacoes: 'ea,fp,xx,AI', uf: 'pr', tipo_regiao: 'S', regiao: '3', pronta_entrega: 'S', lote: '9' });
	expect(f).toMatchObject({ documentos: 'O', cadastro_de: '2026-01-01', cadastro_ate: '', situacoes: ['EA', 'FP'], uf: 'PR', regiao: 0, subregioes: [3], pronta_entrega: true, destacados: false, lote: 9 });
	expect(regras.filtrosPedidos({}).documentos).toBe('P');
	expect(regras.filtrosPedidos({ regiao: '2', subregioes: '5,6,5' })).toMatchObject({ regiao: 2, subregioes: [5, 6] });
});

test('confirmações: descrição obrigatória ao confirmar; estorno sem descrição', () => {
	expect(regras.confirmacoes([{ pedido: 5, confirmado: true, descricao: ' ok ' }, { pedido: 6, confirmado: false, descricao: 'x' }, { pedido: 5, confirmado: false }]))
		.toEqual([{ pedido: 5, confirmado: true, descricao: 'ok' }, { pedido: 6, confirmado: false, descricao: '' }]);
	expect(() => regras.confirmacoes([{ pedido: 5, confirmado: true }])).toThrow('Pedido 5: informe a descrição da confirmação');
	expect(() => regras.confirmacoes([])).toThrow('Escolha ao menos um pedido');
});

test('log: uma linha por parte com os pedidos', () => {
	const log = paraLog({
		descricao: 'ROTA', texto_situacao: 'Aberto', texto_entregador: '12 - TRANSP', texto_motorista: '', texto_responsavel: '4 - FULANO', texto_veiculo: 'Caminhão · ABC-1234',
		filtros: { documentos: 'P', vendedor: 7, setor: 0, regiao: 1, texto: 'região 1 - Norte: sub-regiões 2 - A, 3 - B' }, pedidos: [{ codigo: 10 }, { codigo: 11 }],
	});
	expect(log).toMatchObject({ descricao: 'ROTA', situacao: 'Aberto', filtros: 'Pedidos; vendedor 7; região 1 - Norte: sub-regiões 2 - A, 3 - B', pedidos: '10, 11' });
});

test('catálogo: filtros prontos compilam e colunas padrão', () => {
	const campos = catalogo.campos();
	for (const a of catalogo.ATALHOS) expect(() => compilar(JSON.stringify(a.definicao), campos, { permitido: () => true })).not.toThrow();
	// Região e sub-região dos pedidos: pela sub-região do cliente, só nos bancos com as tabelas de região
	const reg = compilar(JSON.stringify({ op: 'E', itens: [{ campo: 'regiao', operador: 'em', valor: ['1'] }, { campo: 'subregiao', operador: 'vazio' }] }), campos, { permitido: () => true });
	expect(reg.sql).toMatch(/LOTE_PED = l\.CODIGO/);
	expect(reg.sql).toMatch(/clientes_subregiao/);
	expect(catalogo.disponivel(campos.regiao, { regioes: false })).toBe(false);
	expect(catalogo.disponivel(campos.codigo, { regioes: false })).toBe(true);
	expect(Object.entries(catalogo.colunas()).filter(([, c]) => c.padrao).map(([k]) => k)).toEqual(['codigo', 'descricao', 'situacao', 'cadastro', 'entregador', 'veiculo', 'pedidos', 'total']);
});
