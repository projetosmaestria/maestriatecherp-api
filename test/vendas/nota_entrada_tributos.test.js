/*
 * Nota de entrada (POST /faturamentos) com os tributos gravados pela API (etapa 0 do faturamento de saída), sem banco:
 * TOTAL do item bruto, impostos digitados no item (colunas REGRA_ICMS 0 + CST) com a permissão 033.19 ou a transação de
 * impostos digitados, gravarTributos chamado na transação, total da nota pelo cálculo e aviso das parcelas diferentes.
 * Rodar: npx jest test/vendas/nota_entrada_tributos
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mockTransacao = { codigo: 5, produtos: 'S', ent_sai: 'E', mov_estoque: 'SSSSSSSSSS', mov_saldo: 'N', gera_financeiro: 'S', setor: 1, tipo: 'C', decimal_prod_qtde: -1, transf_impostos: 'N' };
const mockPermissao = { liberada: false };

// Conta corrente do vendedor: testada em test/vendas/conta_corrente_vendedor_faturamento.test.js
jest.mock('../../services/vendas/conta_corrente_vendedor/faturamento', () => ({
	lancar: jest.fn(async () => ({ lancamentos: [], avisos: [] })), estornar: jest.fn(async () => ({ lancamentos: [], excluidos: [] })), registrarLogs: jest.fn(async () => {}),
}));
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async (sql) => {
		if (/unid_prod/.test(sql)) return [{ CODIGO: 11, PRODUTO: 50, ITEM: 1, SIGLA: 'UN', DESCRICAO: 'UNIDADE', FATOR_QTDE: '1', FATOR_VAL: '1', PADR_ENT: 'S', PADR_SAI: 'S', FRACIONAVEL: 'S' }];
		if (/^\s*(UPDATE|INSERT)/.test(sql)) return [1];
		if (/balancos|corretor_estoque/.test(sql)) return [];
		if (/FROM \S*series[\s\S]*FOR UPDATE/.test(sql)) return [{ CODIGO: 1, NOME: 'NF', NUM_AUTO: '0', ULT_NF: 10, REPETIR: 'NAO', ORIGEM: 'P' }];
		if (/cad_nf WHERE SERIE/.test(sql)) return [];
		return [{ CODIGO: 1 }];
	}),
	transaction: jest.fn(async (fn) => fn({ LOCK: { UPDATE: 'UPDATE' } })),
}));
jest.mock('../../models/financeiro/faturamentos', () => ({ create: jest.fn(async (c) => ({ codigo: 777, ...c })) }));
jest.mock('../../models/geral/series', () => ({ findOne: jest.fn(async () => ({ codigo: 1, ult_nf: 10 })), update: jest.fn() }));
jest.mock('../../models/geral/transacoes', () => ({ findOne: jest.fn(async () => mockTransacao) }));
jest.mock('../../models/parametro/empresa', () => ({ findOne: jest.fn(async () => ({ codigo: 1, ver_repetido: 'N', decimal_prod_qtde: 7 })) }));
jest.mock('../../models/compra/fornecedor', () => ({ findOne: jest.fn(async () => ({ codigo: 9 })) }));
jest.mock('../../models/geral/cliente', () => ({ findOne: jest.fn() }));
jest.mock('../../models/vendas/colaborador', () => ({ findOne: jest.fn() }));
jest.mock('../../models/compra/produto', () => ({ findAll: jest.fn(async () => [{ codigo: 50, descricao: 'TINTA', tipo: 0, mov_saldo: 'N', custo_medio: 1, ult_custo: 1, indexado: 'N', contr_lote_serie: 'N' }]) }));
jest.mock('../../services/fiscal/tributacao/nota', () => ({
	...jest.requireActual('../../services/fiscal/tributacao/nota'),
	gravarTributos: jest.fn(async () => ({ total: 112.5, totais: { TOTAL_NF: 112.5, VALOR_IPI: 5 }, avisos: ['aviso do cálculo'] })),
}));
jest.mock('../../models/financeiro/vend_nf', () => ({ create: jest.fn() }));
jest.mock('../../services/precos', () => ({ notaEntrada: { querAtualizarMedio: () => true, recalculaMedio: () => false, aplicar: jest.fn(async () => ({ produtos: [], avisos: [] })) }, bloqueio: { transacaoConfere: () => false, conferir: jest.fn(async () => []), marcarPelaNota: jest.fn(async () => []) } }));
jest.mock('../../services/estoque/movimento', () => ({ movimentar: jest.fn(async () => ({ codigo: 1 })) }));
jest.mock('../../services/financeiro/teto_gastos', () => ({ exigir: jest.fn(async () => {}), ErroTetoGastos: class extends Error {} }));
jest.mock('../../utils/helper.util', () => ({
	verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v,
	verificarPermissao: jest.fn(async () => mockPermissao.liberada),
}));

const estoque = require('../../services/estoque/movimento');
const tributacaoNota = require('../../services/fiscal/tributacao/nota');
const helper = require('../../utils/helper.util');
const { gravar, ErroValidacao, ErroPermissao } = require('../../services/financeiro/faturamento_entrada');

const ITEM = { produto_id: 50, quantidade: 10, valor_unitario: 11, valor_desconto: 10 };
const corpo = (extra = {}) => ({ filial: 1, serie: 1, transacao: 5, cli_for: 'F', codigo_cli_for: 9, setor: 1, itens: [ITEM], contas_pagar: [{ valor: 100, vencimento: '2026-12-30' }], ...extra });
const colunasDoItem = () => estoque.movimentar.mock.calls[0][0].colunas;

beforeEach(() => {
	estoque.movimentar.mockClear();
	tributacaoNota.gravarTributos.mockClear();
	helper.verificarPermissao.mockClear();
	mockPermissao.liberada = false;
	mockTransacao.transf_impostos = 'N';
});

test('TOTAL do item é o bruto (quantidade × unitário), o desconto fica à parte; CFOP com ponto', async () => {
	await gravar(corpo({ itens: [{ ...ITEM, cfop: '1102' }] }), { usuarioId: 1 });
	expect(colunasDoItem()).toMatchObject({ TOTAL: 110, VALOR_DESCONTO: 10, CFOP: '1.102' });
	expect(colunasDoItem()).not.toHaveProperty('REGRA_ICMS');
});

test('sem CFOP informado o item vai vazio e a regra preenche (gravarTributos)', async () => {
	await gravar(corpo(), { usuarioId: 1 });
	expect(colunasDoItem().CFOP).toBe('');
});

test('grava os tributos na transação, devolve os totais e o total da nota do cálculo, e avisa as parcelas diferentes', async () => {
	const r = await gravar(corpo(), { usuarioId: 1 });
	expect(tributacaoNota.gravarTributos).toHaveBeenCalledWith(777, { transaction: expect.any(Object), ibscbsProdutos: new Map() });
	expect(r.nf.total_nf).toBe(112.5);
	expect(r.tributos).toMatchObject({ VALOR_IPI: 5 });
	expect(r.avisos).toEqual(expect.arrayContaining(['aviso do cálculo', expect.stringMatching(/soma das parcelas \(R\$ 100,00\) é diferente do total da nota .*R\$ 112,50/)]));
});

test('parcelas iguais ao total: sem aviso', async () => {
	const r = await gravar(corpo({ contas_pagar: [{ valor: 112.5, vencimento: '2026-12-30' }] }), { usuarioId: 1 });
	expect(r.avisos.some((a) => /soma das parcelas/.test(a))).toBe(false);
});

const DIGITADOS = { cst: '000', aliquota_icms: 12, cst_pis: '50', aliquota_pis: 1.65, cst_cofins: '50', aliquota_cofins: 7.6 };

test('impostos digitados sem 033.19: 403 e nada gravado', async () => {
	await expect(gravar(corpo({ itens: [{ ...ITEM, tributos: DIGITADOS }] }), { usuarioId: 1 })).rejects.toBeInstanceOf(ErroPermissao);
	expect(helper.verificarPermissao).toHaveBeenCalledWith('033.19', 1);
	expect(estoque.movimentar).not.toHaveBeenCalled();
});

test('IBS/CBS digitado: pede a 033.19 e vai para a gravação dos tributos pelo número do item; complemento no item', async () => {
	const ibscbs = { cst: '000', classificacao: '000001', cbs: { aliquota: 0.9 } };
	const itens = [ITEM, { ...ITEM, ibscbs, complemento: ' Lote A ' }];
	await expect(gravar(corpo({ itens }), { usuarioId: 1 })).rejects.toBeInstanceOf(ErroPermissao);
	expect(estoque.movimentar).not.toHaveBeenCalled();
	mockPermissao.liberada = true;
	await gravar(corpo({ itens }), { usuarioId: 1 });
	expect([...tributacaoNota.gravarTributos.mock.calls[0][1].ibscbsProdutos]).toEqual([[2, ibscbs]]);
});

test('impostos digitados com 033.19: gravados no item com as regras zeradas', async () => {
	mockPermissao.liberada = true;
	await gravar(corpo({ itens: [{ ...ITEM, tributos: DIGITADOS }] }), { usuarioId: 1 });
	expect(colunasDoItem()).toMatchObject({ REGRA_ICMS: 0, CST: '000', ALIQ_ICMS: 12, REGRA_COFINS: 0, CST_PIS: '50', ALIQ_COFINS: 7.6 });
});

test('transação de impostos digitados (TRANSF_IMPOSTOS = S): não pede a permissão', async () => {
	mockTransacao.transf_impostos = 'S';
	await gravar(corpo({ itens: [{ ...ITEM, tributos: DIGITADOS }] }), { usuarioId: 1 });
	expect(helper.verificarPermissao).not.toHaveBeenCalled();
	expect(colunasDoItem().CST).toBe('000');
});

test('impostos digitados inválidos: 422 com todos os problemas', async () => {
	mockPermissao.liberada = true;
	const erro = await gravar(corpo({ itens: [{ ...ITEM, tributos: { cst: '9', aliquota_icms: 300 } }] }), { usuarioId: 1 }).catch((e) => e);
	expect(erro).toBeInstanceOf(ErroValidacao);
	expect(erro.erros).toEqual(expect.arrayContaining([expect.stringMatching(/Item 1: informe o CST/), expect.stringMatching(/Item 1: aliquota icms inválido/)]));
});

test('erro do cálculo vira 422 (nada gravado)', async () => {
	const { ErroCalculo } = jest.requireActual('../../services/fiscal/tributacao/contexto');
	tributacaoNota.gravarTributos.mockRejectedValueOnce(new ErroCalculo('Não foi possível calcular os impostos', 422, ['Transação 5 sem regra de CFOP']));
	const erro = await gravar(corpo(), { usuarioId: 1 }).catch((e) => e);
	expect(erro).toBeInstanceOf(ErroValidacao);
	expect(erro.erros).toEqual(['Impostos: Transação 5 sem regra de CFOP']);
});

test('fluxo antigo (sem itens no corpo): não calcula nem mexe no total da nota', async () => {
	const r = await gravar(corpo({ itens: undefined, total_nf: 80, contas_pagar: [{ valor: 80, vencimento: '2026-12-30' }] }), { usuarioId: 1 });
	expect(tributacaoNota.gravarTributos).not.toHaveBeenCalled();
	expect(r.nf.total_nf).toBe(80);
	expect(r.tributos).toBeNull();
});

test('data de entrada informada (032.03): o estoque se movimenta nela', async () => {
	mockPermissao.liberada = true;
	await gravar(corpo({ data_emissao: '2026-12-01', dt_saida_entrada: '2026-12-03' }), { usuarioId: 1 });
	expect(estoque.movimentar.mock.calls[0][0].dia).toBe('2026-12-03');
});
