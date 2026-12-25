/*
 * Nota de entrada (services/financeiro/faturamento_entrada.js, POST /faturamentos da web e do aplicativo) com unidade
 * de medida, sem banco: unidade escolhida por unidade_id (padrão: a de entrada), recusa de unidade de outro produto,
 * unidade não fracionável, casas decimais da transação/empresa e o custo do produto (por unidade base) no movimento.
 * Caso do produto 5722 (M2 fator 1 / UND fator 6,25 entrada). Rodar: npx jest test/estoque/nota_entrada_unidades
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const UNIDADES = [
	{ CODIGO: 36743, PRODUTO: 5722, ITEM: 1, SIGLA: 'M2', DESCRICAO: 'METRO QUADRADO', FATOR_QTDE: '1.0000000', FATOR_VAL: '1.0000000', PADR_ENT: 'N', PADR_SAI: 'S', FRACIONAVEL: 'S' },
	{ CODIGO: 36744, PRODUTO: 5722, ITEM: 2, SIGLA: 'UND', DESCRICAO: 'UNIDADE', FATOR_QTDE: '6.2500000', FATOR_VAL: '6.2500000', PADR_ENT: 'S', PADR_SAI: 'N', FRACIONAVEL: 'N' },
];
const transacao = { codigo: 5, produtos: 'S', ent_sai: 'E', mov_estoque: 'SSSSSSSSSS', mov_saldo: 'N', gera_financeiro: 'N', setor: 1, tipo: 'C', decimal_prod_qtde: -1 };

// Conta corrente do vendedor: testada em test/vendas/conta_corrente_vendedor_faturamento.test.js
jest.mock('../../services/vendas/conta_corrente_vendedor/faturamento', () => ({
	lancar: jest.fn(async () => ({ lancamentos: [], avisos: [] })), estornar: jest.fn(async () => ({ lancamentos: [], excluidos: [] })), registrarLogs: jest.fn(async () => {}),
}));
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async (sql) => {
		if (/unid_prod/.test(sql)) return require('./nota_entrada_unidades.test.js').__unidades();
		if (/balancos|corretor_estoque/.test(sql)) return [];
		if (/FROM \S*series[\s\S]*FOR UPDATE/.test(sql)) return [{ CODIGO: 1, NOME: 'NF', NUM_AUTO: '0', ULT_NF: 10, REPETIR: 'NAO', ORIGEM: 'P' }];
		if (/cad_nf WHERE SERIE/.test(sql)) return [];
		return [{ CODIGO: 1 }];
	}),
	transaction: jest.fn(async (fn) => fn({ LOCK: { UPDATE: 'UPDATE' } })),
}));
jest.mock('../../models/financeiro/faturamentos', () => ({ create: jest.fn(async () => ({ codigo: 777 })) }));
jest.mock('../../models/geral/series', () => ({ findOne: jest.fn(async () => ({ codigo: 1, ult_nf: 10 })), update: jest.fn() }));
jest.mock('../../models/geral/transacoes', () => ({ findOne: jest.fn(async () => require('./nota_entrada_unidades.test.js').__transacao()) }));
jest.mock('../../models/parametro/empresa', () => ({ findOne: jest.fn(async () => ({ codigo: 1, ver_repetido: 'N', decimal_prod_qtde_compras: 2, decimal_prod_qtde: 7 })) }));
jest.mock('../../models/compra/fornecedor', () => ({ findOne: jest.fn(async () => ({ codigo: 9 })) }));
jest.mock('../../models/geral/cliente', () => ({ findOne: jest.fn() }));
jest.mock('../../models/vendas/colaborador', () => ({ findOne: jest.fn() }));
jest.mock('../../models/compra/produto', () => ({ findAll: jest.fn(async () => [{ codigo: 5722, tipo: 0, mov_saldo: 'N', custo_medio: 1166.76976, ult_custo: 205.4992, indexado: 'N' }]) }));
jest.mock('../../services/fiscal/tributacao/nota', () => ({
	...jest.requireActual('../../services/fiscal/tributacao/nota'),
	gravarTributos: jest.fn(async () => ({ total: 0, totais: {}, avisos: [] })),
}));
jest.mock('../../models/financeiro/vend_nf', () => ({ create: jest.fn() }));
jest.mock('../../services/precos', () => ({ notaEntrada: { querAtualizarMedio: () => true, recalculaMedio: () => false, aplicar: jest.fn(async () => ({ produtos: [], avisos: [] })) }, bloqueio: { transacaoConfere: () => false, conferir: jest.fn(async () => []), marcarPelaNota: jest.fn(async () => []) } }));
jest.mock('../../services/estoque/movimento', () => ({ movimentar: jest.fn(async () => ({ codigo: 1 })) }));
jest.mock('../../utils/helper.util', () => ({ verificarDecodificarPk: (v) => v }));

module.exports.__unidades = () => UNIDADES;
module.exports.__transacao = () => transacao;

const estoque = require('../../services/estoque/movimento');
const { gravar, ErroValidacao } = require('../../services/financeiro/faturamento_entrada');

const corpo = (item) => ({ filial: 1, serie: 1, transacao: 5, cli_for: 'F', codigo_cli_for: 9, setor: 1, itens: [{ produto_id: 5722, quantidade: 20, valor_unitario: 1284.37, ...item }] });

test('sem unidade informada: a padrão de entrada (UND × 6,25), com casas e custo por unidade base', async () => {
	await gravar(corpo({}), { usuarioId: 1 });
	const mov = estoque.movimentar.mock.calls[0][0];
	expect(mov).toMatchObject({ quantidade: 20, fatorQtde: 6.25, unidade: 'UND', itemUnid: 2, casasQtde: 2, custoMedio: 1166.76976, ultCusto: 205.4992 });
	expect(mov.valor).toBeCloseTo(205.4992, 4); // unitário por unidade base (÷ fator)
});

test('unidade_id escolhe a unidade (M2 fator 1)', async () => {
	await gravar(corpo({ unidade_id: 36743, quantidade: 125, valor_unitario: 205.4992 }), { usuarioId: 1 });
	expect(estoque.movimentar.mock.calls[0][0]).toMatchObject({ quantidade: 125, fatorQtde: 1, unidade: 'M2', itemUnid: 1 });
});

test('unidade de outro produto é recusada com a lista das unidades e o fator', async () => {
	await expect(gravar(corpo({ unidade_id: 99999 }), { usuarioId: 1 })).rejects.toThrow(/não é uma unidade do produto 5722.*UND \(1 UND = 6,25 na unidade base\)/);
	expect(estoque.movimentar).not.toHaveBeenCalled();
});

test('unidade não fracionável (UND) não aceita quantidade quebrada', async () => {
	await expect(gravar(corpo({ quantidade: 2.5 }), { usuarioId: 1 })).rejects.toThrow(/número inteiro: a unidade UND não é fracionável/);
});

test('casas decimais da empresa nas compras (2): 1,234 M2 é recusado; a transação com 3 casas aceita', async () => {
	await expect(gravar(corpo({ unidade_id: 36743, quantidade: 1.234 }), { usuarioId: 1 })).rejects.toBeInstanceOf(ErroValidacao);
	transacao.decimal_prod_qtde = 3;
	try {
		await gravar(corpo({ unidade_id: 36743, quantidade: 1.234 }), { usuarioId: 1 });
		expect(estoque.movimentar.mock.calls[0][0]).toMatchObject({ quantidade: 1.234, casasQtde: 3 });
	} finally {
		transacao.decimal_prod_qtde = -1;
	}
});
