/*
 * Exclusão de faturamentos ampliada na etapa 2 do faturamento de saída (decisão 17), sem banco: a nota de origem da
 * devolução volta a não devolvida (só quando não sobra outra devolução válida), o crédito do fornecedor recebe o estorno
 * com o histórico do desktop (uma vez só), o crédito do cliente sai pelo serviço do crédito e as tabelas novas
 * (referenciadas, exportação, rastro, rateio) saem junto com a nota.
 * Rodar: npx jest test/financeiro/faturamento_exclusao_saida
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mockBanco = { outraDevolucao: false, credForn: [], credClie: [], tabelas: [], sql: [] };
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async (sql, opcoes = {}) => {
		mockBanco.sql.push({ sql, r: opcoes.replacements || {} });
		if (/information_schema\.TABLES/.test(sql)) return mockBanco.tabelas.map((t) => ({ s: `teste_${t.split('.')[0]}`, t: t.split('.')[1] }));
		if (/WHERE NF_DEVOLVIDA = :origem/.test(sql)) return mockBanco.outraDevolucao ? [{ CODIGO: 3 }] : [];
		if (/FROM teste_financeiro\.cred_forn/.test(sql)) return mockBanco.credForn;
		if (/FROM teste_financeiro\.cred_clie WHERE NOTA_ID/.test(sql)) return mockBanco.credClie.map((c) => ({ CODIGO: c }));
		if (/FROM teste_principal\.mvto_produtos WHERE CHAVE_MVTO/.test(sql)) return [];
		return [];
	}),
	transaction: jest.fn(async (fn) => fn({ id: 'tx' })),
}));
jest.mock('../../services/estoque/movimento', () => ({ estornarVarios: jest.fn(async () => {}) }));
jest.mock('../../services/estoque/locacao_serie', () => ({ desfazerNota: jest.fn(async () => {}) }));
jest.mock('../../services/vendas/faturar_pedido/estorno', () => ({ devolverPedidos: jest.fn(async () => []), titulosResponsavelBaixados: jest.fn(async () => []) }));
jest.mock('../../services/financeiro/baixa/credito', () => ({ excluirDaNota: jest.fn(async () => []), usos: jest.fn(async () => new Map()) }));
jest.mock('../../services/financeiro/baixa/credito_fornecedor', () => ({ lancar: jest.fn(async () => 1) }));

const exclusao = require('../../services/financeiro/faturamento_exclusao');
const credito = require('../../services/financeiro/baixa/credito');
const creditoFornecedor = require('../../services/financeiro/baixa/credito_fornecedor');

const nota = (extra = {}) => ({ codigo: 555, numero_nf: 101, serie: 2, serie_nome: 'NF', filial: 1, cli_for: 'F', codigo_cli_for: 77, nf_devolvida: 900, ...extra });
const executou = (re) => mockBanco.sql.some((x) => re.test(x.sql));

beforeEach(() => {
	Object.assign(mockBanco, { outraDevolucao: false, credForn: [], credClie: [], sql: [] });
	jest.clearAllMocks();
});

test('desfaz DEVOLVIDA na origem quando não sobra outra devolução válida', async () => {
	await exclusao.desmarcarDevolvida(nota(), {});
	expect(executou(/UPDATE teste_principal\.cad_nf SET DEVOLVIDA = 'N' WHERE CODIGO = :origem/)).toBe(true);
	mockBanco.sql = [];
	mockBanco.outraDevolucao = true;
	await exclusao.desmarcarDevolvida(nota(), {});
	expect(executou(/SET DEVOLVIDA = 'N'/)).toBe(false);
	mockBanco.sql = [];
	await exclusao.desmarcarDevolvida(nota({ nf_devolvida: 0 }), {});
	expect(mockBanco.sql).toHaveLength(0);
});

test('estorno do crédito do fornecedor com o histórico do desktop, uma vez só', async () => {
	mockBanco.credForn = [{ tipo: 'C', valor: 100, historico: 'Crédito referente ao Faturamento NF-000000101; Fornecedor: 77/X' }];
	await exclusao.estornarCreditoFornecedor(nota(), {});
	expect(creditoFornecedor.lancar).toHaveBeenCalledWith({}, { fornecedor: 77, valor: 100, tipo: 'D', historico: 'Estorno do crédito referente a exclusão do Fatur.: NF-000000101' });
	creditoFornecedor.lancar.mockClear();
	mockBanco.credForn.push({ tipo: 'D', valor: 100, historico: 'Estorno do crédito referente a exclusão do Fatur.: NF-000000101' });
	await exclusao.estornarCreditoFornecedor(nota(), {});
	expect(creditoFornecedor.lancar).not.toHaveBeenCalled();
	await exclusao.estornarCreditoFornecedor(nota({ cli_for: 'C' }), {});
	expect(creditoFornecedor.lancar).not.toHaveBeenCalled();
});

test('excluir: crédito do cliente pelo serviço, rateio, tabelas novas e a origem da devolução', async () => {
	mockBanco.tabelas = ['principal.fatur_refer', 'principal.dados_exportacao', 'principal.mvto_produtos_rastreabilidade', 'principal.desp_fatur', 'financeiro.cred_clie', 'financeiro.cred_forn', 'financeiro.ct_rateio'];
	mockBanco.credClie = [41];
	await exclusao.excluir([nota({ cli_for: 'C', codigo_cli_for: 1200 })], { req: {} });
	expect(credito.excluirDaNota).toHaveBeenCalledWith(expect.anything(), { nota: 555, codigos: [41] });
	expect(executou(/DELETE FROM teste_financeiro\.ct_rateio WHERE PAGAR_ID IN/)).toBe(true);
	expect(executou(/DELETE FROM teste_principal\.fatur_refer WHERE REFERENCIADOR = :codigo/)).toBe(true);
	expect(executou(/DELETE FROM teste_principal\.dados_exportacao WHERE FATUR = :codigo/)).toBe(true);
	expect(executou(/DELETE FROM teste_principal\.mvto_produtos_rastreabilidade WHERE NOTA_FISCAL_ID = :codigo/)).toBe(true);
	expect(executou(/SET DEVOLVIDA = 'N'/)).toBe(true);
	// o rateio sai antes dos títulos, e a origem é desmarcada depois de apagar a nota
	const ordem = (re) => mockBanco.sql.findIndex((x) => re.test(x.sql));
	expect(ordem(/ct_rateio/)).toBeLessThan(ordem(/DELETE FROM teste_financeiro\.ct_receb/));
	expect(ordem(/DELETE FROM teste_principal\.cad_nf WHERE CODIGO/)).toBeLessThan(ordem(/SET DEVOLVIDA = 'N'/));
});

test('crédito do cliente usado numa baixa: a exclusão não acontece (o erro do serviço sobe)', async () => {
	mockBanco.tabelas = ['financeiro.cred_clie'];
	mockBanco.credClie = [41];
	const erro = Object.assign(new Error('Nenhum lançamento de crédito foi excluído'), { status: 409 });
	credito.excluirDaNota.mockRejectedValueOnce(erro);
	await expect(exclusao.excluir([nota({ cli_for: 'C' })], { req: {} })).rejects.toMatchObject({ status: 409 });
});
