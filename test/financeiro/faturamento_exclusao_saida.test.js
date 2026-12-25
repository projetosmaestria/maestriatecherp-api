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
// Conta corrente do vendedor: testada em test/vendas/conta_corrente_vendedor_faturamento.test.js
jest.mock('../../services/contabil/fechamento_fiscal/trava_documentos', () => require('../utils/mock_trava_fiscal'));
jest.mock('../../services/vendas/conta_corrente_vendedor/faturamento', () => ({
	lancar: jest.fn(async () => ({ lancamentos: [], avisos: [] })), estornar: jest.fn(async () => ({ lancamentos: [], excluidos: [] })), registrarLogs: jest.fn(async () => {}),
}));
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async (sql, opcoes = {}) => {
		mockBanco.sql.push({ sql, r: opcoes.replacements || {} });
		if (/information_schema\.TABLES/.test(sql)) return mockBanco.tabelas.map((t) => ({ s: `teste_${t.split('.')[0]}`, t: t.split('.')[1] }));
		if (/SELECT ID AS id, TIPO_IMPOSTO AS imposto/.test(sql)) return mockBanco.guias || [];
		if (/WHERE NF_DEVOLVIDA = :origem/.test(sql)) return mockBanco.outraDevolucao ? [{ CODIGO: 3 }] : [];
		if (/FROM teste_financeiro\.cred_forn/.test(sql)) return mockBanco.credForn;
		if (/FROM teste_financeiro\.cred_clie WHERE NOTA_ID/.test(sql)) return mockBanco.credClie.map((c) => ({ CODIGO: c }));
		if (/FROM teste_principal\.mvto_produtos WHERE CHAVE_MVTO/.test(sql)) return [];
		if (/SELECT DISTINCT ORDEM FROM teste_principal\.fatur_ordem/.test(sql)) return (mockBanco.ordens || []).map((o) => ({ ORDEM: o }));
		return [];
	}),
	transaction: jest.fn(async (fn) => fn({ id: 'tx' })),
}));
jest.mock('../../services/estoque/movimento', () => ({ estornarVarios: jest.fn(async () => {}) }));
jest.mock('../../services/estoque/locacao_serie', () => ({ desfazerNota: jest.fn(async () => {}) }));
jest.mock('../../services/vendas/faturar_pedido/estorno', () => ({ devolverPedidos: jest.fn(async () => []), titulosResponsavelBaixados: jest.fn(async () => []), condicaoNotaDoTitulo: jest.requireActual('../../services/vendas/faturar_pedido/estorno').condicaoNotaDoTitulo }));
jest.mock('../../services/financeiro/baixa/credito', () => ({ excluirDaNota: jest.fn(async () => []), usos: jest.fn(async () => new Map()) }));
jest.mock('../../services/financeiro/baixa/credito_fornecedor', () => ({ lancar: jest.fn(async () => 1) }));

const travaFiscal = require('../utils/mock_trava_fiscal');
afterEach(() => { travaFiscal.estado.fechado = false; });
const exclusao = require('../../services/financeiro/faturamento_exclusao');
const contaCorrenteVendedor = require('../../services/vendas/conta_corrente_vendedor/faturamento');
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
	// a conta corrente do vendedor é estornada, e a nota sai mesmo com lançamentos nela
	expect(contaCorrenteVendedor.estornar).toHaveBeenCalledWith(expect.anything(), { nota: 555, usuario: 0 });
	// o rateio sai antes dos títulos, e a origem é desmarcada depois de apagar a nota
	const ordem = (re) => mockBanco.sql.findIndex((x) => re.test(x.sql));
	expect(ordem(/ct_rateio/)).toBeLessThan(ordem(/DELETE FROM teste_financeiro\.ct_receb/));
	expect(ordem(/DELETE FROM teste_principal\.cad_nf WHERE CODIGO/)).toBeLessThan(ordem(/SET DEVOLVIDA = 'N'/));
});

test('composição dos produtos (comp_nf): não impede a exclusão e sai junto com a nota', async () => {
	mockBanco.tabelas = ['principal.comp_nf'];
	let isolada;
	jest.isolateModules(() => { isolada = require('../../services/financeiro/faturamento_exclusao'); });
	expect(await isolada.motivosDaNota(nota({ situacao_nfe: 'N' }), [])).toEqual([]);
	expect(executou(/FROM teste_principal\.comp_nf/)).toBe(false);
	await isolada.excluir([nota({ cli_for: 'C', nf_devolvida: 0 })], { req: {} });
	expect(executou(/DELETE FROM teste_principal\.comp_nf WHERE CHAVE_MVTO = :codigo/)).toBe(true);
});

test('mês fiscal fechado depois da análise: nada é excluído', async () => {
	travaFiscal.estado.fechado = true;
	await expect(exclusao.excluir([nota({ cli_for: 'C' })], { req: {} })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/Para excluir a nota/) });
	expect(executou(/DELETE FROM/)).toBe(false);
});

test('crédito do cliente usado numa baixa: a exclusão não acontece (o erro do serviço sobe)', async () => {
	mockBanco.tabelas = ['financeiro.cred_clie'];
	mockBanco.credClie = [41];
	const erro = Object.assign(new Error('Nenhum lançamento de crédito foi excluído'), { status: 409 });
	credito.excluirDaNota.mockRejectedValueOnce(erro);
	await expect(exclusao.excluir([nota({ cli_for: 'C' })], { req: {} })).rejects.toMatchObject({ status: 409 });
});

/*
 * Ordem de faturamento (decisão 13 de 20/12/2026, docs/ordem_faturamento/02_faturar_estornar.md): a exclusão da nota pelo
 * Gerenciador (ou pelo estorno da ordem) tira a nota da ordem e volta a ordem para "em aberto" quando fica sem notas; o
 * título da parcela do contrato gerado antes da nota só é desligado.
 */
test('desligarDaOrdem: apaga fatur_ordem, zera FATUR_ORDEM e volta a ordem sem notas para em aberto', async () => {
	mockBanco.ordens = [12];
	const ordens = await exclusao.desligarDaOrdem(555, {});
	expect(ordens).toEqual([12]);
	expect(executou(/DELETE FROM teste_principal\.fatur_ordem WHERE FATUR = :nota/)).toBe(true);
	expect(executou(/UPDATE teste_principal\.cad_orca SET FATUR_ORDEM = 0 WHERE FATUR_ORDEM = :nota/)).toBe(true);
	const volta = mockBanco.sql.find((x) => /UPDATE teste_principal\.ordens_fatur SET SITUACAO = 'A'/.test(x.sql));
	expect(volta.sql).toMatch(/SITUACAO = 'F'/);
	expect(volta.sql).toMatch(/NOT EXISTS \(SELECT 1 FROM teste_principal\.fatur_ordem/);
	expect(volta.r).toEqual({ ordem: 12 });
	mockBanco.ordens = [];
});

test('excluir pelo Gerenciador: com fatur_ordem no banco, a nota sai da ordem e o título do contrato só é desligado', async () => {
	mockBanco.tabelas = ['principal.fatur_ordem'];
	mockBanco.ordens = [12];
	// módulo novo: a lista de tabelas existentes fica guardada no primeiro uso
	let isolada;
	jest.isolateModules(() => { isolada = require('../../services/financeiro/faturamento_exclusao'); });
	await isolada.excluir([nota({ cli_for: 'C', codigo_cli_for: 1200, nf_devolvida: 0 })], { req: {} });
	expect(executou(/DELETE FROM teste_principal\.fatur_ordem WHERE FATUR = :nota/)).toBe(true);
	expect(executou(/UPDATE teste_principal\.ordens_fatur SET SITUACAO = 'A'/)).toBe(true);
	const ordem = (re) => mockBanco.sql.findIndex((x) => re.test(x.sql));
	// o título preservado é desligado antes de apagar os títulos da nota
	expect(ordem(/UPDATE teste_financeiro\.ct_receb SET CHAVE_MVTO = 0 WHERE CHAVE_MVTO = :codigo AND/)).toBeGreaterThan(-1);
	expect(ordem(/UPDATE teste_financeiro\.ct_receb SET CHAVE_MVTO = 0/)).toBeLessThan(ordem(/DELETE FROM teste_financeiro\.ct_receb/));
	expect(mockBanco.sql.find((x) => /SET CHAVE_MVTO = 0 WHERE CHAVE_MVTO = :codigo AND/.test(x.sql)).sql).toMatch(/LIKE 'Contrato\.\.:%'/);
	mockBanco.ordens = [];
});

test('auditar: título preservado vira alteração (desligado) e os outros exclusão', async () => {
	const auditoria = require('../../utils/auditoria');
	const espiao = jest.spyOn(auditoria, 'registrar').mockImplementation(async () => {});
	await exclusao.auditar({}, [{ ...nota(), titulos: [{ codigo: 1, tipo: 'R', documento: 'A', valor: 10, preservar: 1 }, { codigo: 2, tipo: 'R', documento: 'B', valor: 5, preservar: 0 }] }]);
	const acoes = espiao.mock.calls.map(([, o]) => `${o.tabela}:${o.acao}`);
	expect(acoes).toEqual(['cad_nf:E', 'ct_receb:A', 'ct_receb:E']);
	espiao.mockRestore();
});

/*
 * Ordem de recebimentos (20/12/2026, docs/ordem_faturamento/03_recebimentos_cancelar.md): o título recebido que a ordem
 * ligou à nota existia antes dela; ao excluir/estornar a nota ele só é desligado e a baixa dele não impede.
 */
test('ordem de recebimentos: título recebido só é desligado e a baixa não impede a exclusão', async () => {
	mockBanco.tabelas = ['principal.fatur_ordem', 'principal.ordens_fatur'];
	let isolada;
	jest.isolateModules(() => { isolada = require('../../services/financeiro/faturamento_exclusao'); });
	const condicao = await isolada.condicaoTituloRecebimento();
	expect(condicao).toMatch(/ORDEM_FATURAMENTO_RECEBIMENTO = 'S'/);
	expect(await isolada.condicaoTituloPreservado()).toContain(condicao);
	const motivos = await isolada.motivosDaNota({ codigo: 555, situacao_nfe: 'N' }, [
		{ codigo: 1, tipo: 'R', documento: 'R-1', pago: 1, valor_pago: 100, preservar: 1, recebimento: 1 },
	]);
	expect(motivos).toEqual([]);
	// título do contrato recebido (não da ordem de recebimentos) continua impedindo
	const contrato = await isolada.motivosDaNota({ codigo: 555, situacao_nfe: 'N' }, [
		{ codigo: 2, tipo: 'R', documento: 'C-2', pago: 1, valor_pago: 100, preservar: 1, recebimento: 0 },
	]);
	expect(contrato.join(' ')).toMatch(/parcela do contrato já recebido/);
	// sem a tabela da ordem no banco, só a nota gerada direto do título (vínculos com o pedido sem quantidade)
	mockBanco.tabelas = [];
	jest.isolateModules(() => { isolada = require('../../services/financeiro/faturamento_exclusao'); });
	const semOrdem = await isolada.condicaoTituloRecebimento('r');
	expect(semOrdem).not.toMatch(/ordens_fatur/);
	expect(semOrdem).toMatch(/itens_ped_fatur ipf ON ipf\.PEDIDO = pt\.ORCAMENTO[\s\S]*r\.CHAVE_MVTO/);
});

test('guia GNRE: só a transmitida impede; a não transmitida sai antes da conta a pagar e é auditada', async () => {
	mockBanco.tabelas = ['principal.gnre'];
	let servico; // módulo novo: a lista de tabelas fica guardada no primeiro uso
	jest.isolateModules(() => { servico = require('../../services/financeiro/faturamento_exclusao'); });
	mockBanco.guias = [{ id: 9, imposto: 'ICMS', conta: 501 }];
	expect(await servico.guiasGnre(555)).toEqual(mockBanco.guias);
	await servico.motivosDaNota(nota({ situacao_nfe: 'N' }), []);
	const vinculo = mockBanco.sql.find((x) => /gnre/.test(x.sql) && /RECIBO_RETORNO/.test(x.sql));
	expect(vinculo.sql).toContain(servico.GNRE_TRANSMITIDA);
	mockBanco.sql = [];
	await servico.excluir([nota({ cli_for: 'C' })], { req: {} });
	const ordem = (re) => mockBanco.sql.findIndex((x) => re.test(x.sql));
	expect(ordem(/DELETE FROM teste_principal\.gnre WHERE NOTA_FISCAL_ID/)).toBeGreaterThan(-1);
	expect(ordem(/DELETE FROM teste_principal\.gnre/)).toBeLessThan(ordem(/DELETE FROM teste_financeiro\.ct_pagar/));
	mockBanco.guias = [];
});
