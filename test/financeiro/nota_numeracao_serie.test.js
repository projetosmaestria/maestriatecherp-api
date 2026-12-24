/*
 * Numeração da nota pela série (decisão 4 da etapa 2 do faturamento de saída), sem banco: nota_nucleo.numeroDaSerie
 * (NUM_AUTO, REPETIR, série de terceiros por fornecedor) e a nota de entrada usando a mesma rotina (antes ela fazia
 * ULT_NF + 1 e ignorava a configuração da série).
 * Rodar: npx jest test/financeiro/nota_numeracao_serie
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mockSerie = { linha: null, usada: false, sql: [] };
// Conta corrente do vendedor: testada em test/vendas/conta_corrente_vendedor_faturamento.test.js
jest.mock('../../services/vendas/conta_corrente_vendedor/faturamento', () => ({
	lancar: jest.fn(async () => ({ lancamentos: [], avisos: [] })), estornar: jest.fn(async () => ({ lancamentos: [], excluidos: [] })), registrarLogs: jest.fn(async () => {}),
}));
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async (sql, opcoes = {}) => {
		mockSerie.sql.push({ sql, r: opcoes.replacements || {} });
		if (/FROM \S*series[\s\S]*FOR UPDATE/.test(sql)) return mockSerie.linha ? [mockSerie.linha] : [];
		if (/cad_nf WHERE SERIE/.test(sql)) return mockSerie.usada ? [{ CODIGO: 1 }] : [];
		if (/balancos|corretor_estoque/.test(sql)) return [];
		if (/unid_prod/.test(sql)) return [{ CODIGO: 11, PRODUTO: 50, ITEM: 1, SIGLA: 'UN', DESCRICAO: 'UNIDADE', FATOR_QTDE: '1', FATOR_VAL: '1', PADR_ENT: 'S', PADR_SAI: 'S', FRACIONAVEL: 'S' }];
		if (/^\s*(UPDATE|INSERT)/.test(sql)) return [1];
		return [{ CODIGO: 1 }];
	}),
	transaction: jest.fn(async (fn) => fn({ LOCK: { UPDATE: 'UPDATE' } })),
}));
jest.mock('../../models/financeiro/faturamentos', () => ({ create: jest.fn(async (c) => ({ codigo: 777, ...c })) }));
jest.mock('../../models/geral/series', () => ({ findOne: jest.fn(async () => ({ codigo: 1, ult_nf: 10 })), update: jest.fn() }));
jest.mock('../../models/geral/transacoes', () => ({ findOne: jest.fn(async () => ({ codigo: 5, produtos: 'S', ent_sai: 'E', mov_estoque: 'SSSSSSSSSS', mov_saldo: 'N', gera_financeiro: 'N', setor: 1, tipo: 'C', decimal_prod_qtde: -1 })) }));
jest.mock('../../models/parametro/empresa', () => ({ findOne: jest.fn(async () => ({ codigo: 1, ver_repetido: 'N', decimal_prod_qtde: 7 })) }));
jest.mock('../../models/compra/fornecedor', () => ({ findOne: jest.fn(async () => ({ codigo: 9 })) }));
jest.mock('../../models/geral/cliente', () => ({ findOne: jest.fn() }));
jest.mock('../../models/vendas/colaborador', () => ({ findOne: jest.fn() }));
jest.mock('../../models/compra/produto', () => ({ findAll: jest.fn(async () => [{ codigo: 50, descricao: 'TINTA', tipo: 0, mov_saldo: 'N', custo_medio: 1, ult_custo: 1, indexado: 'N', contr_lote_serie: 'N' }]) }));
jest.mock('../../services/fiscal/tributacao/nota', () => ({ ...jest.requireActual('../../services/fiscal/tributacao/nota'), gravarTributos: jest.fn(async () => ({ total: 100, totais: {}, avisos: [] })) }));
jest.mock('../../models/financeiro/vend_nf', () => ({ create: jest.fn() }));
jest.mock('../../services/precos', () => ({ notaEntrada: { querAtualizarMedio: () => true, recalculaMedio: () => false, aplicar: jest.fn(async () => ({ produtos: [], avisos: [] })) }, bloqueio: { transacaoConfere: () => false, conferir: jest.fn(async () => []), marcarPelaNota: jest.fn(async () => []) } }));
jest.mock('../../services/estoque/movimento', () => ({ movimentar: jest.fn(async () => ({ codigo: 1 })) }));
jest.mock('../../services/financeiro/teto_gastos', () => ({ exigir: jest.fn(async () => {}), ErroTetoGastos: class extends Error {} }));
jest.mock('../../utils/helper.util', () => ({ verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v, verificarPermissao: jest.fn(async () => true) }));

const nucleo = require('../../services/financeiro/nota_nucleo');
const { gravar, ErroValidacao, ErroNumeracao } = require('../../services/financeiro/faturamento_entrada');

const serie = (extra = {}) => ({ CODIGO: 1, NOME: 'NF', NUM_AUTO: '0', ULT_NF: 10, REPETIR: 'NAO', ORIGEM: 'P', ...extra });
const corpo = (extra = {}) => ({ filial: 1, serie: 1, transacao: 5, cli_for: 'F', codigo_cli_for: 9, setor: 1, itens: [{ produto_id: 50, quantidade: 1, valor_unitario: 10 }], ...extra });

beforeEach(() => { mockSerie.linha = serie(); mockSerie.usada = false; mockSerie.sql = []; });

test('NUM_AUTO 0: o próximo da série, gravado na série', async () => {
	const r = await nucleo.numeroDaSerie({ serie: 1 }, { transaction: {} });
	expect(r.numero).toBe(11);
	expect(mockSerie.sql.some((x) => /UPDATE \S*series SET ULT_NF/.test(x.sql) && x.r.numero === 11)).toBe(true);
});

test('NUM_AUTO 3: número obrigatório (422) e a série não guarda o último', async () => {
	mockSerie.linha = serie({ NUM_AUTO: '3' });
	await expect(nucleo.numeroDaSerie({ serie: 1 }, { transaction: {} })).rejects.toMatchObject({ status: 422 });
	const r = await nucleo.numeroDaSerie({ serie: 1, informado: 4567 }, { transaction: {} });
	expect(r.numero).toBe(4567);
	expect(mockSerie.sql.some((x) => /UPDATE \S*series/.test(x.sql))).toBe(false);
});

test('número repetido: 409; série de terceiros confere só o mesmo fornecedor', async () => {
	mockSerie.usada = true;
	await expect(nucleo.numeroDaSerie({ serie: 1, informado: 11 }, { transaction: {} })).rejects.toMatchObject({ status: 409 });
	mockSerie.linha = serie({ ORIGEM: 'T', NUM_AUTO: '3' });
	mockSerie.sql = [];
	const e = await nucleo.numeroDaSerie({ serie: 1, informado: 11, cliFor: 'F', codigoCliFor: 9 }, { transaction: {} }).catch((x) => x);
	expect(e.status).toBe(409);
	expect(e.message).toMatch(/para este fornecedor/);
	expect(mockSerie.sql.find((x) => /cad_nf WHERE SERIE/.test(x.sql)).sql).toMatch(/CLI_FOR = :cliFor AND CODIGO_CLI_FOR = :codigoCliFor/);
});

test('série com REPETIR = SIM aceita o número repetido', async () => {
	mockSerie.linha = serie({ REPETIR: 'SIM' });
	mockSerie.usada = true;
	await expect(nucleo.numeroDaSerie({ serie: 1, informado: 11 }, { transaction: {} })).resolves.toMatchObject({ numero: 11 });
});

test('nota de entrada numera pela série: digitada obrigatória (422) e repetida (409)', async () => {
	mockSerie.linha = serie({ NUM_AUTO: '3', ORIGEM: 'T' });
	const e = await gravar(corpo(), { usuarioId: 1 }).catch((x) => x);
	expect(e).toBeInstanceOf(ErroValidacao);
	expect(e.erros[0]).toMatch(/Informe o número da nota/);
	const r = await gravar(corpo({ numero_nf: 3210 }), { usuarioId: 1 });
	expect(r.nf.numero_nf).toBe(3210);
	mockSerie.usada = true;
	const e2 = await gravar(corpo({ numero_nf: 3210 }), { usuarioId: 1 }).catch((x) => x);
	expect(e2).toBeInstanceOf(ErroNumeracao);
	expect(e2.status).toBe(409);
});

test('nota de entrada com NUM_AUTO 0: o próximo da série (o número enviado é ignorado)', async () => {
	const r = await gravar(corpo({ numero_nf: 999 }), { usuarioId: 1 });
	expect(r.nf.numero_nf).toBe(11);
});
