/*
 * Nota de entrada (POST /faturamentos) com produto que controla lote/série, sem banco: a web e o aplicativo (origem APP)
 * seguem a mesma regra (lotes obrigatórios, soma conferida antes de gravar) e passam os lotes e o fornecedor da nota à
 * rotina única de estoque. Rodar: npx jest test/estoque/nota_entrada_lotes
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

// Conta corrente do vendedor: testada em test/vendas/conta_corrente_vendedor_faturamento.test.js
jest.mock('../../services/vendas/conta_corrente_vendedor/faturamento', () => ({
	lancar: jest.fn(async () => ({ lancamentos: [], avisos: [] })), estornar: jest.fn(async () => ({ lancamentos: [], excluidos: [] })), registrarLogs: jest.fn(async () => {}),
}));
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async (sql) => {
		if (/unid_prod/.test(sql)) return [{ CODIGO: 11, PRODUTO: 50, ITEM: 1, SIGLA: 'UN', DESCRICAO: 'UNIDADE', FATOR_QTDE: '1', FATOR_VAL: '1', PADR_ENT: 'S', PADR_SAI: 'S', FRACIONAVEL: 'S' }];
		if (/CONTR_LOTE_SERIE FROM/.test(sql)) return [{ CONTR_LOTE_SERIE: 'L' }];
		if (/balancos|corretor_estoque/.test(sql)) return [];
		if (/FROM \S*series[\s\S]*FOR UPDATE/.test(sql)) return [{ CODIGO: 1, NOME: 'NF', NUM_AUTO: '0', ULT_NF: 10, REPETIR: 'NAO', ORIGEM: 'P' }];
		if (/cad_nf WHERE SERIE/.test(sql)) return [];
		return [{ CODIGO: 1 }];
	}),
	transaction: jest.fn(async (fn) => fn({ LOCK: { UPDATE: 'UPDATE' } })),
}));
jest.mock('../../models/financeiro/faturamentos', () => ({ create: jest.fn(async () => ({ codigo: 777 })) }));
jest.mock('../../models/geral/series', () => ({ findOne: jest.fn(async () => ({ codigo: 1, ult_nf: 10 })), update: jest.fn() }));
jest.mock('../../models/geral/transacoes', () => ({ findOne: jest.fn(async () => ({ codigo: 5, produtos: 'S', ent_sai: 'E', mov_estoque: 'SSSSSSSSSS', mov_saldo: 'N', gera_financeiro: 'N', setor: 1, tipo: 'C', decimal_prod_qtde: -1 })) }));
jest.mock('../../models/parametro/empresa', () => ({ findOne: jest.fn(async () => ({ codigo: 1, ver_repetido: 'N', decimal_prod_qtde: 7 })) }));
jest.mock('../../models/compra/fornecedor', () => ({ findOne: jest.fn(async () => ({ codigo: 9 })) }));
jest.mock('../../models/geral/cliente', () => ({ findOne: jest.fn() }));
jest.mock('../../models/vendas/colaborador', () => ({ findOne: jest.fn() }));
jest.mock('../../models/compra/produto', () => ({ findAll: jest.fn(async () => [{ codigo: 50, descricao: 'TINTA', tipo: 0, mov_saldo: 'N', custo_medio: 1, ult_custo: 1, indexado: 'N', contr_lote_serie: 'S' }]) }));
jest.mock('../../services/fiscal/tributacao/nota', () => ({
	...jest.requireActual('../../services/fiscal/tributacao/nota'),
	gravarTributos: jest.fn(async () => ({ total: 0, totais: {}, avisos: [] })),
}));
jest.mock('../../models/financeiro/vend_nf', () => ({ create: jest.fn() }));
jest.mock('../../services/precos', () => ({ notaEntrada: { querAtualizarMedio: () => true, recalculaMedio: () => false, aplicar: jest.fn(async () => ({ produtos: [], avisos: [] })) }, bloqueio: { transacaoConfere: () => false, conferir: jest.fn(async () => []), marcarPelaNota: jest.fn(async () => []) } }));
jest.mock('../../services/estoque/movimento', () => ({ movimentar: jest.fn(async () => ({ codigo: 1 })) }));
jest.mock('../../utils/helper.util', () => ({ verificarDecodificarPk: (v) => v }));

const estoque = require('../../services/estoque/movimento');
const { gravar, ErroValidacao } = require('../../services/financeiro/faturamento_entrada');

const corpo = (item) => ({ filial: 1, serie: 1, transacao: 5, cli_for: 'F', codigo_cli_for: 9, setor: 1, itens: [{ produto_id: 50, quantidade: 10, valor_unitario: 2, ...item }] });

beforeEach(() => estoque.movimentar.mockClear());

test('aplicativo: produto com lote segue a mesma regra da web (sem lotes ou soma diferente: 422 antes de gravar)', async () => {
	const semLotes = await gravar(corpo({}), { usuarioId: 1, origemApp: true }).catch((x) => x);
	expect(semLotes).toBeInstanceOf(ErroValidacao);
	expect(semLotes.erros.join(' ')).toMatch(/controla lote: informe os lotes da quantidade 10/);
	expect(semLotes.erros.join(' ')).not.toMatch(/aplicativo/);
	const soma = await gravar(corpo({ lotes: [{ lote: 'L1', quantidade: 9 }] }), { usuarioId: 1, origemApp: true }).catch((x) => x);
	expect(soma.erros.join(' ')).toMatch(/soma dos lotes \(9\) é diferente da quantidade do item \(10\)/);
	expect(estoque.movimentar).not.toHaveBeenCalled();
});

test('aplicativo com lotes: grava pela rotina com os lotes e o fornecedor da nota', async () => {
	const lotes = [{ lote: 'APP-1', validade: '2027-03-01', fabricacao: '2026-10-01', quantidade: 7 }, { lote_serie_id: 12, quantidade: 3 }];
	await gravar({ ...corpo({ lotes }), origem: 'APP' }, { usuarioId: 1, origemApp: true });
	expect(estoque.movimentar).toHaveBeenCalledTimes(1);
	expect(estoque.movimentar.mock.calls[0][0]).toMatchObject({ lotes, fornecedor: 9, entSai: 'E', quantidade: 10 });
});

test('web sem lotes ou com soma diferente: 422 antes de gravar', async () => {
	await expect(gravar(corpo({}), { usuarioId: 1 })).rejects.toBeInstanceOf(ErroValidacao);
	const e = await gravar(corpo({ lotes: [{ lote: 'L1', quantidade: 4 }] }), { usuarioId: 1 }).catch((x) => x);
	expect(e.erros.join(' ')).toMatch(/soma dos lotes \(4\) é diferente da quantidade do item \(10\)/);
	expect(estoque.movimentar).not.toHaveBeenCalled();
});

test('web com lotes: passa os lotes e o fornecedor da nota à rotina', async () => {
	const lotes = [{ lote: 'L1', validade: '2027-01-01', quantidade: 6 }, { lote: 'L2', quantidade: 4 }];
	await gravar(corpo({ lotes }), { usuarioId: 1 });
	expect(estoque.movimentar.mock.calls[0][0]).toMatchObject({ lotes, fornecedor: 9, entSai: 'E', quantidade: 10 });
});
