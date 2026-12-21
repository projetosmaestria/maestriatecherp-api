/*
 * Títulos a receber da nota em moeda estrangeira: como o desktop (FuncoesVendas.pas l. 8345-8359), o título leva a moeda,
 * o índice (cotação) e o valor convertido (valor / índice); sem índice, os dois ficam nulos.
 */
jest.mock('../../services/financeiro/baixa/banco', () => ({ PRI: () => 'p', PUB: () => 'u', FIN: () => 'f', consultar: jest.fn(async () => []), executar: jest.fn(async () => 1) }));
jest.mock('../../models/financeiro/vend_nf', () => ({ create: jest.fn(async () => ({})) }));
jest.mock('../../services/financeiro/agrupamento', () => ({ proximoGrupo: jest.fn(async () => 9) }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true) }));
jest.mock('../../services/vendas/nota_saida_nucleo/colunas', () => ({ inserir: jest.fn(async () => 1), atualizar: jest.fn(async () => 1), colunas: jest.fn(), limparCache: jest.fn() }));

const colunas = require('../../services/vendas/nota_saida_nucleo/colunas');
const { gravarTitulosReceber } = require('../../services/vendas/nota_saida_nucleo');

const base = (extra = {}) => ({
	filial: 1, cliente: 9117, responsavel: 0, nota: 555, numero: 76, serie: { CODIGO: 1, NOME: 'NF' }, plano: 10, depart: 1, vendedor: 2,
	historico: '', empresa: {}, hoje: { data: '2026-12-20', competencia: '12/2026' },
	parcelas: [{ parcela: 1, valor: 100, vencimento: '2027-01-19', tipo_recebimento: 2 }, { parcela: 2, valor: 29, vencimento: '2027-02-19', tipo_recebimento: 2 }],
	...extra,
});

beforeEach(() => colunas.inserir.mockClear());

test('moeda com índice: grava o índice e o valor convertido de cada parcela', async () => {
	await gravarTitulosReceber({ id: 'tx' }, base({ moeda: 1, indiceMoeda: 5.42 }));
	const linhas = colunas.inserir.mock.calls.map((c) => c[3]);
	expect(linhas).toHaveLength(2);
	expect(linhas[0]).toMatchObject({ MOEDA_ID: 1, indice_moeda: 5.42, VALOR_MOEDA_CONVERTIDO: 18.45, VALOR: 100 });
	expect(linhas[1]).toMatchObject({ MOEDA_ID: 1, indice_moeda: 5.42, VALOR_MOEDA_CONVERTIDO: 5.35, VALOR: 29 });
});

test('sem moeda ou sem índice: índice e valor convertido nulos', async () => {
	await gravarTitulosReceber({ id: 'tx' }, base({ moeda: 1 }));
	await gravarTitulosReceber({ id: 'tx' }, base({ indiceMoeda: 5.42 }));
	for (const [, , , l] of colunas.inserir.mock.calls) {
		expect(l.indice_moeda).toBeNull();
		expect(l.VALOR_MOEDA_CONVERTIDO).toBeNull();
	}
	expect(colunas.inserir.mock.calls[2][3].MOEDA_ID).toBeNull();
});
