/*
 * Nota de entrada (POST /faturamentos) com outras despesas digitadas ou pela composição, sem banco: conferência
 * (despesa ativa, sem negativo, soma igual ao valor, itens com valor), repartição pelo líquido de cada item como o
 * desktop (2 casas, sobra no último) e gravação em cad_nf, mvto_produtos e desp_fatur (só valores > 0).
 * Rodar: npx jest test/vendas/nota_entrada_outras_despesas
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mockDespesas = [
	{ codigo: 1, descricao: 'Taxa Siscomex', tipo: 'A', situacao: 'A' },
	{ codigo: 2, descricao: 'IOF do câmbio', tipo: 'I', situacao: 'A' },
	{ codigo: 3, descricao: 'Armazenagem', tipo: 'O', situacao: 'A' },
	{ codigo: 4, descricao: 'Capatazia antiga', tipo: 'O', situacao: 'I' },
];

// Conta corrente do vendedor: testada em test/vendas/conta_corrente_vendedor_faturamento.test.js
jest.mock('../../services/vendas/conta_corrente_vendedor/faturamento', () => ({
	lancar: jest.fn(async () => ({ lancamentos: [], avisos: [] })), estornar: jest.fn(async () => ({ lancamentos: [], excluidos: [] })), registrarLogs: jest.fn(async () => {}),
}));
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async (sql, opcoes = {}) => {
		if (/SHOW TABLES LIKE 'comp_outras_desp'/.test(sql)) return [{ tabela: 'comp_outras_desp' }];
		if (/SHOW COLUMNS FROM comp_outras_desp/.test(sql)) return [{ Field: 'SITUACAO' }];
		if (/FROM .*comp_outras_desp WHERE CODIGO IN/.test(sql)) {
			const codigos = (opcoes.replacements && opcoes.replacements.codigos) || [];
			return mockDespesas.filter((d) => codigos.includes(d.codigo));
		}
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
jest.mock('../../models/geral/transacoes', () => ({ findOne: jest.fn(async () => ({ codigo: 5, produtos: 'S', ent_sai: 'E', mov_estoque: 'SSSSSSSSSS', mov_saldo: 'N', gera_financeiro: 'N', setor: 1, tipo: 'C', decimal_prod_qtde: -1 })) }));
jest.mock('../../models/parametro/empresa', () => ({ findOne: jest.fn(async () => ({ codigo: 1, ver_repetido: 'N', decimal_prod_qtde: 7 })) }));
jest.mock('../../models/compra/fornecedor', () => ({ findOne: jest.fn(async () => ({ codigo: 9 })) }));
jest.mock('../../models/geral/cliente', () => ({ findOne: jest.fn() }));
jest.mock('../../models/vendas/colaborador', () => ({ findOne: jest.fn() }));
jest.mock('../../models/compra/produto', () => ({ findAll: jest.fn(async () => [{ codigo: 50, descricao: 'TINTA', tipo: 0, mov_saldo: 'N', custo_medio: 1, ult_custo: 1, indexado: 'N', contr_lote_serie: 'N' }]) }));
jest.mock('../../services/fiscal/tributacao/nota', () => ({
	...jest.requireActual('../../services/fiscal/tributacao/nota'),
	gravarTributos: jest.fn(async () => ({ total: 0, totais: {}, avisos: [] })),
}));
jest.mock('../../models/financeiro/vend_nf', () => ({ create: jest.fn() }));
jest.mock('../../services/precos', () => ({ notaEntrada: { querAtualizarMedio: () => true, recalculaMedio: () => false, aplicar: jest.fn(async () => ({ produtos: [], avisos: [] })) }, bloqueio: { transacaoConfere: () => false, conferir: jest.fn(async () => []), marcarPelaNota: jest.fn(async () => []) } }));
jest.mock('../../services/estoque/movimento', () => ({ movimentar: jest.fn(async () => ({ codigo: 1 })) }));
jest.mock('../../utils/helper.util', () => ({ verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v }));

const db = require('../../databases/sq_principal');
const Faturamento = require('../../models/financeiro/faturamentos');
const estoque = require('../../services/estoque/movimento');
const { gravar, ErroValidacao } = require('../../services/financeiro/faturamento_entrada');

// Três itens: líquidos 100, 50 e 33,33 (com desconto no segundo)
const ITENS = [
	{ produto_id: 50, quantidade: 10, valor_unitario: 10 },
	{ produto_id: 50, quantidade: 6, valor_unitario: 10, valor_desconto: 10 },
	{ produto_id: 50, quantidade: 1, valor_unitario: 33.33 },
];
const corpo = (extra = {}) => ({ filial: 1, serie: 1, transacao: 5, cli_for: 'F', codigo_cli_for: 9, setor: 1, itens: ITENS, ...extra });
const chamadas = (re) => db.query.mock.calls.filter(([sql]) => re.test(sql));
const colunasDosItens = () => estoque.movimentar.mock.calls.map(([m]) => m.colunas);

beforeEach(() => {
	db.query.mockClear();
	estoque.movimentar.mockClear();
	Faturamento.create.mockClear();
});

test('sem outras despesas: nada muda (sem consulta à composição, sem colunas novas no item)', async () => {
	await gravar(corpo(), { usuarioId: 1 });
	expect(chamadas(/comp_outras_desp|desp_fatur|VALOR_OUTRAS_DESPESAS/)).toHaveLength(0);
	expect(colunasDosItens()[0]).not.toHaveProperty('OUTRAS_DESP');
	expect(Faturamento.create.mock.calls[0][0].total_nf).toBeCloseTo(183.33, 2);
});

test('outras despesas digitadas: total da nota soma e o valor é repartido pelo líquido, sobra no último', async () => {
	await gravar(corpo({ valor_outras_despesas: '10,00' }), { usuarioId: 1 });
	const itens = colunasDosItens();
	// 10 × 100/183,33 = 5,45; 10 × 50/183,33 = 2,73; último = 10 − 5,45 − 2,73 = 1,82
	expect(itens.map((c) => c.OUTRAS_DESP)).toEqual(['5.45', '2.73', '1.82']);
	expect(itens.map((c) => c.DESP_ADUAN)).toEqual(['0.00', '0.00', '0.00']);
	expect(Faturamento.create.mock.calls[0][0].total_nf).toBeCloseTo(193.33, 2);
	const [[, upd]] = chamadas(/UPDATE .*cad_nf SET VALOR_OUTRAS_DESPESAS/);
	expect(upd.replacements).toMatchObject({ outras: '10.00', aduaneira: '0.00', iof: '0.00', codigo: 777 });
	expect(chamadas(/INSERT INTO .*desp_fatur/)).toHaveLength(0);
});

test('composição: aduaneira e IOF da nota pelos tipos, rateio por item e desp_fatur só com valor > 0', async () => {
	const composicao = [{ despesa: 1, valor: 30 }, { despesa: 2, valor: '5,50' }, { despesa: 3, valor: 14.5 }];
	await gravar(corpo({ valor_outras_despesas: 50, composicao_despesas: composicao }), { usuarioId: 1 });
	const [[, upd]] = chamadas(/UPDATE .*cad_nf SET VALOR_OUTRAS_DESPESAS/);
	expect(upd.replacements).toMatchObject({ outras: '50.00', aduaneira: '30.00', iof: '5.50' });
	const itens = colunasDosItens();
	const soma = (campo) => itens.reduce((s, c) => s + Number(c[campo]), 0);
	expect(soma('OUTRAS_DESP')).toBeCloseTo(50, 2);
	expect(soma('DESP_ADUAN')).toBeCloseTo(30, 2);
	expect(soma('IOF')).toBeCloseTo(5.5, 2);
	expect(itens[0]).toMatchObject({ OUTRAS_DESP: '27.27', DESP_ADUAN: '16.36', IOF: '3.00' });
	const inseridas = chamadas(/INSERT INTO .*desp_fatur/).map(([, o]) => o.replacements);
	expect(inseridas).toEqual([
		{ despesa: 1, nota: 777, valor: '30.00' },
		{ despesa: 2, nota: 777, valor: '5.50' },
		{ despesa: 3, nota: 777, valor: '14.50' },
	]);
	expect(Faturamento.create.mock.calls[0][0].total_nf).toBeCloseTo(233.33, 2);
});

test('composição sem o valor informado: o valor de outras despesas é a soma; despesa com zero não é gravada', async () => {
	await gravar(corpo({ composicao_despesas: [{ despesa: 3, valor: 12 }, { despesa: 1, valor: 0 }] }), { usuarioId: 1 });
	const [[, upd]] = chamadas(/UPDATE .*cad_nf SET VALOR_OUTRAS_DESPESAS/);
	expect(upd.replacements).toMatchObject({ outras: '12.00', aduaneira: '0.00' });
	expect(chamadas(/INSERT INTO .*desp_fatur/).map(([, o]) => o.replacements.despesa)).toEqual([3]);
});

test('422 com todos os problemas: inativa, inexistente, repetida, negativa e soma diferente; nada é gravado', async () => {
	const e = await gravar(corpo({
		valor_outras_despesas: 10,
		composicao_despesas: [{ despesa: 4, valor: 1 }, { despesa: 99, valor: 1 }, { despesa: 3, valor: 2 }, { despesa: 3, valor: 1 }, { despesa: 1, valor: -1 }, { despesa: 2 }],
	}), { usuarioId: 1 }).catch((x) => x);
	expect(e).toBeInstanceOf(ErroValidacao);
	const texto = e.erros.join(' | ');
	expect(texto).toMatch(/linha 1: a despesa "Capatazia antiga" está inativa/);
	expect(texto).toMatch(/linha 2: a despesa 99 não está cadastrada/);
	expect(texto).toMatch(/linha 4: a despesa "Armazenagem" foi informada mais de uma vez/);
	expect(texto).toMatch(/linha 5: o valor da despesa "Taxa Siscomex" não pode ser negativo/);
	expect(texto).toMatch(/linha 6: informe o valor da despesa "IOF do câmbio"/);
	expect(estoque.movimentar).not.toHaveBeenCalled();
	expect(Faturamento.create).not.toHaveBeenCalled();
});

test('422: soma da composição diferente do valor e valor negativo', async () => {
	const soma = await gravar(corpo({ valor_outras_despesas: 10, composicao_despesas: [{ despesa: 3, valor: 9.99 }] }), { usuarioId: 1 }).catch((x) => x);
	expect(soma.erros.join(' ')).toMatch(/A soma da composição \(R\$\s9,99\) é diferente do valor de outras despesas \(R\$\s10,00\)/);
	const negativo = await gravar(corpo({ valor_outras_despesas: -1 }), { usuarioId: 1 }).catch((x) => x);
	expect(negativo.erros.join(' ')).toMatch(/Outras despesas: o valor não pode ser negativo/);
	expect(Faturamento.create).not.toHaveBeenCalled();
});

test('422: outras despesas sem item com valor para repartir', async () => {
	const e = await gravar(corpo({ itens: [{ produto_id: 50, quantidade: 1, valor_unitario: 0 }], valor_outras_despesas: 5 }), { usuarioId: 1 }).catch((x) => x);
	expect(e.erros.join(' ')).toMatch(/pelo menos um item com valor/);
	expect(Faturamento.create).not.toHaveBeenCalled();
});
