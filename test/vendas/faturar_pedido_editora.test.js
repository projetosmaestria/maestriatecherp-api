/*
 * Contrato da Editora faturado como pedido (services/vendas/faturar_pedido): situações aceitas e exclusão da nota de
 * envio ou de reenvio de edição, sem banco.
 * Rodar: npx jest test/vendas/faturar_pedido_editora
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mockEstado = { chamadas: [], itens: [], produtos: [], titulos: [] };
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async (sql, o = {}) => {
		mockEstado.chamadas.push({ sql, r: o.replacements || {} });
		if (/\) editora$/.test(sql)) return [{ editora: 1 }];
		if (/\.pedidos_nf pn/.test(sql)) return [{ PEDIDO: 92, TIPO: '4' }];
		if (/FROM `?teste_principal`?\.itens_ped_fatur/.test(sql)) return mockEstado.itens;
		if (/ct_receb cr WHERE/.test(sql)) return []; // nota gerada direto do título recebido: não é o caso aqui
		if (/^\s*SELECT 1 x FROM `?teste_financeiro`?\.ct_receb/.test(sql)) return mockEstado.titulos;
		if (/FROM `?teste_principal`?\.pro_orca/.test(sql)) return mockEstado.produtos;
		return [];
	}),
	define: jest.fn(() => ({})),
}));
jest.mock('../../services/estoque/lotes', () => ({ estornarLotesPedido: jest.fn(async () => 0) }));
jest.mock('../../models/financeiro/faturamentos', () => ({}));
jest.mock('../../models/financeiro/vend_nf', () => ({}));
jest.mock('../../models/compra/produto', () => ({}));
jest.mock('../../models/geral/transacoes', () => ({}));

const { devolverPedidos } = require('../../services/vendas/faturar_pedido/estorno');
const { conferirSituacao } = require('../../services/vendas/faturar_pedido/gravacao');

const sqls = (re) => mockEstado.chamadas.filter((c) => re.test(c.sql));
const edicao = (faturada, separada = 0) => ({ APROVADO: 'A', QUANTIDADE: 1, QTDE_MOV: faturada, QTDE_FATURADA: faturada, QTDE_SEPARADA: separada });

beforeEach(() => { Object.assign(mockEstado, { chamadas: [], itens: [{ SEQUENCIA: 1, PROD_SERV: 'P', QTDE_MOV: 1, QTDE_FATURADA: 1 }], produtos: [edicao(0, 1), edicao(1)], titulos: [{ x: 1 }] }); });

test('excluir um envio devolve a edição, e o contrato com outra enviada segue faturado em parte', async () => {
	expect(await devolverPedidos(500, {})).toEqual([{ pedido: 92, situacao: 'FP' }]);
	expect(sqls(/UPDATE `?teste_principal`?\.pro_orca/)[0].sql).toMatch(/QTDE_MOV = GREATEST/);
	expect(sqls(/UPDATE `?teste_principal`?\.par_orca SET FATURADO = 'N'/)).toHaveLength(1);
});

test('excluir o único envio volta para aprovado', async () => {
	mockEstado.produtos = [edicao(0, 1), edicao(0, 1)];
	expect(await devolverPedidos(500, {})).toEqual([{ pedido: 92, situacao: 'AI' }]);
});

test('excluir o reenvio (vínculo zerado, sem título) mantém a situação e as parcelas', async () => {
	Object.assign(mockEstado, { itens: [{ SEQUENCIA: 1, PROD_SERV: 'P', QTDE_MOV: 0, QTDE_FATURADA: 0 }], produtos: [edicao(1), edicao(1)], titulos: [] });
	expect(await devolverPedidos(501, {})).toEqual([{ pedido: 92, situacao: 'FI' }]);
	expect(sqls(/UPDATE `?teste_principal`?\.par_orca/)).toHaveLength(0);
});

describe('situações aceitas do contrato', () => {
	const contrato = (SITUACAO) => ({ TIPO: '4', SITUACAO });
	test('a lista do gancho vale no lugar da lista da ordem de faturamento', () => {
		expect(conferirSituacao(contrato('EA'), '', { aceitaContrato: true, situacoes: ['AI', 'FP'] })[0]).toMatch(/situação EA: só entra o contrato na situação AI, FP/);
		expect(conferirSituacao(contrato('FP'), '', { aceitaContrato: true, situacoes: ['AI', 'FP'] })).toEqual([]);
	});
	test('sem lista, a ordem de faturamento segue aceitando o contrato em aberto e recusando o cancelado', () => {
		expect(conferirSituacao(contrato('EA'), '', { aceitaContrato: true })).toEqual([]);
		expect(conferirSituacao(contrato('CA'), '', { aceitaContrato: true })[0]).toMatch(/não é faturado/);
	});
	test('contrato não entra no faturamento comum de pedidos', () => {
		expect(conferirSituacao(contrato('AI'), '')[0]).toMatch(/contratos e devoluções têm rotina própria/);
	});
});
