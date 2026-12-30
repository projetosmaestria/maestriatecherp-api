/*
 * Lote contábil da baixa de recebimentos e pagamentos (services/financeiro/baixa/lote_contabil.js).
 * Rodar: npx jest test/financeiro/lote_contabil
 */
const { criar } = require('./banco_falso');
const mockFalso = criar();
jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	return { ...real, FIN: () => 'fin', PRI: () => 'pri', PUB: () => 'pub', consultar: (...a) => mockFalso.consultar(...a), executar: (...a) => mockFalso.executar(...a), inserir: (...a) => mockFalso.inserir(...a), emTransacao: (t, f) => f(t || {}) };
});
jest.mock('../../utils/modulos_cliente', () => ({ ativo: jest.fn(async () => true) }));
const modulos = require('../../utils/modulos_cliente');
const receber = require('../../services/financeiro/baixa/receber_contabil');
const pagar = require('../../services/financeiro/baixa/pagar_contabil');

const titulo = (codigo, valor, extra = {}) => ({ codigo, documento: `D${codigo}`, filial: 1, data: '2026-12-10', valor_pago: valor, agrup_destino: 0, ...extra });
function base({ titulos = [titulo(10, 100)], imobiliaria = 'N', integra = 'S', lotes = [], competencia = 'A' } = {}) {
	mockFalso.limpar();
	modulos.ativo.mockResolvedValue(true);
	mockFalso.quando(/contabil_estrutura/, [{ integra, baixa: 'S', imobiliaria }]);
	mockFalso.quando(/SELECT MAX\(COD_BAIXA\)/, [{ cod: 500 }]);
	mockFalso.quando(/AS valor_pago/, titulos);
	mockFalso.quando(/JOIN fin\.ct_mvto ct/, [{ conta: 4, conta_nome: 'Banco', contabil: 77, cod_contabil: '1.1.1', contabil_nome: 'Bancos' }]);
	mockFalso.quando(/FROM pri\.contabil_competencia WHERE/, [{ codigo: 12, exercicio: 2026, competencia: 12, status: competencia }]);
	mockFalso.quando(/AS competencia_status/, lotes);
	mockFalso.quando(/FROM pri\.plano_contabil WHERE CODIGO IN/, (r) => r.codigos.map((c) => ({ codigo: c })));
}
const pedido = (valor, extra = {}) => ({ historico: 'Lote', lancamentos: [{ debito: 77, credito: 88, valor }], ...extra });

test('recebimento sugere a conta do banco no débito; pagamento, no crédito', async () => {
	base();
	const r = await receber.sugestao({ titulo: 10 });
	expect(r).toMatchObject({ integrar: true, tipo: 'R', lado: 'debito', cod_baixa: 500, total: 100, debito: { codigo: 77 } });
	expect(r.credito).toBeUndefined();
	expect(r.historico).toBe('INTEGRAÇÃO CONTABILIDADE - Módulo: Receber Código: 10 Baixa: 500, Filial: 1');
	const p = await pagar.sugestao(500);
	expect(p).toMatchObject({ integrar: true, tipo: 'P', lado: 'credito', credito: { codigo: 77 } });
	expect(p.historico).toMatch(/Módulo: Pagar/);
});

test('sem o módulo, sem a integração ou em aberto: explica o motivo', async () => {
	base();
	modulos.ativo.mockResolvedValue(false);
	expect(await receber.sugestao({ titulo: 10 })).toEqual({ integrar: false, motivo: 'módulo Contábil não contratado' });
	base({ integra: 'N' });
	expect((await receber.sugestao({ titulo: 10 })).motivo).toMatch(/não integra o contas a receber/);
	base({ titulos: [titulo(10, 0, { data: '0000-00-00' })] });
	expect((await receber.sugestao({ titulo: 10 })).motivo).toMatch(/já recebidos/);
});

test('título de locação só fica fora com a integração imobiliária ligada, e só nos recebimentos', async () => {
	base({ imobiliaria: 'S' });
	mockFalso.quando(/locacao_ct_receb/, [{ x: 1 }]);
	expect(await receber.sugestao({ titulo: 10 })).toMatchObject({ integrar: false, imobiliaria: true });
	expect((await pagar.sugestao({ titulo: 10 })).integrar).toBe(true);
	base({ imobiliaria: 'N' });
	mockFalso.quando(/locacao_ct_receb/, [{ x: 1 }]);
	expect((await receber.sugestao({ titulo: 10 })).integrar).toBe(true);
});

test('baixa de vários títulos: um lote só, com cada título em contabil_baixa_multipla', async () => {
	base({ titulos: [titulo(10, 100), titulo(11, 50.5)] });
	const r = await receber.gravar({ titulo: 11 }, pedido(150.5));
	expect(r).toMatchObject({ total: 150.5, cod_baixa: 500 });
	const lote = mockFalso.gravados(/INSERT INTO pri\.contabil_lote \(/);
	expect(lote).toHaveLength(1);
	expect(lote[0].repl).toMatchObject({ modulo: 'R', chave: 10, baixa: 500, multipla: 'S' });
	expect(mockFalso.gravados(/INSERT INTO pri\.contabil_lote_mvto/)[0].repl).toMatchObject({ modulo: 'R', deb: 77, cre: 88 });
	const ligados = mockFalso.gravados(/contabil_baixa_multipla \(LIG_ID_LOTE, LIG_ID_RECEB,/);
	expect(ligados.map((g) => g.repl.titulo)).toEqual([10, 11]);
});

test('recusa total diferente, competência encerrada e baixa já contabilizada', async () => {
	base();
	await expect(receber.gravar({ titulo: 10 }, pedido(90))).rejects.toMatchObject({ status: 422 });
	base({ competencia: 'E' });
	await expect(receber.gravar({ titulo: 10 }, pedido(100))).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/encerrada/) });
	base({ lotes: [{ id: 9, status: 'A' }] });
	await expect(receber.gravar({ titulo: 10 }, pedido(100))).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/já tem o lote contábil 9/) });
	expect(mockFalso.gravados(/INSERT/)).toHaveLength(0);
});

test('estorno: lote encerrado bloqueia, aberto sai; erro do banco não passa por "sem lote"', async () => {
	base({ lotes: [{ id: 9, status: 'E', total: 100 }] });
	await expect(receber.conferirNoEstorno(null, 'O título 10', [500], [10])).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/lote contábil 9 encerrado/) });
	base({ lotes: [{ id: 9, status: 'A', competencia_status: 'E', total: 100 }] });
	await expect(receber.conferirNoEstorno(null, 'O título 10', [], [10])).rejects.toMatchObject({ status: 409 });
	base({ lotes: [{ id: 9, status: 'A', competencia_status: 'A', total: 100 }] });
	const lotes = await receber.conferirNoEstorno(null, 'O título 10', [500], [10]);
	expect(lotes).toHaveLength(1);
	expect(await receber.excluirNoEstorno(null, lotes)).toEqual([{ id: 9, total: 100 }]);
	expect(mockFalso.gravados(/DELETE FROM pri\.contabil_mvto_baixa/)).toHaveLength(1);
	expect(mockFalso.gravados(/DELETE FROM pri\.contabil_lote WHERE ID_LOTE = :id AND STATUS = 'A'/)).toHaveLength(1);
	mockFalso.quando(/AS competencia_status/, () => { throw new Error('Lost connection'); });
	await expect(receber.conferirNoEstorno(null, 'x', [500], [])).rejects.toThrow('Lost connection');
	mockFalso.quando(/AS competencia_status/, () => { throw new Error("Table 'x' doesn't exist"); });
	expect(await receber.conferirNoEstorno(null, 'x', [500], [])).toEqual([]);
});

// ------------------------------------------------------------------ histórico padrão e lote na criação do título

test('histórico padrão: grava o código no lançamento, dá o texto quando não há outro e recusa o inexistente', async () => {
	base();
	mockFalso.quando(/FROM pri\.contabil_historico WHERE ID_HISTORICO IN/, [{ id: 24, descricao: 'Juros recebidos', imprimir: 'N' }, { id: 30, descricao: 'Recebimento', imprimir: 'S' }]);
	await receber.gravar({ titulo: 10 }, { historico: 'Lote', lancamentos: [
		{ debito: 77, credito: 88, valor: 90, historico: 'doc. 123', historico_id: 30 },
		{ debito: 77, credito: 89, valor: 6, historico_id: 24 },
		{ debito: 77, credito: 89, valor: 3, historico: 'multa', historico_id: 24 },
		{ debito: 77, credito: 89, valor: 1 },
	] });
	const mv = mockFalso.gravados(/INSERT INTO pri\.contabil_lote_mvto/).map((g) => [g.repl.padrao, g.repl.historico]);
	expect(mv).toEqual([[30, 'Recebimento doc. 123'], [24, 'Juros recebidos'], [24, 'multa'], [0, '.']]);

	base();
	mockFalso.quando(/FROM pri\.contabil_historico WHERE ID_HISTORICO IN/, []);
	await expect(receber.gravar({ titulo: 10 }, { historico: 'Lote', lancamentos: [{ debito: 77, credito: 88, valor: 100, historico_id: 99 }] }))
		.rejects.toMatchObject({ status: 422, message: expect.stringMatching(/Histórico\(s\) padrão inexistente\(s\): 99/) });
	expect(mockFalso.gravados(/INSERT/)).toHaveLength(0);
});

test('a sugestão da baixa traz o histórico padrão da conta movimento (do pagamento ou do recebimento)', async () => {
	base();
	mockFalso.quando(/JOIN fin\.ct_mvto ct/, (r, sql) => [{ conta: 4, conta_nome: 'Banco', contabil: 77, cod_contabil: '1.1.1', contabil_nome: 'Bancos', historico_id: /LIG_ID_HISTORICO_PAGAR/.test(sql) ? 5 : 6, historico_descricao: 'Padrão', historico_imprimir: 'N' }]);
	expect((await pagar.sugestao(500)).historico_padrao).toEqual({ id: 5, descricao: 'Padrão', imprimir_descricao: 'N' });
	expect((await receber.sugestao(500)).historico_padrao).toMatchObject({ id: 6 });
});

function baseCriacao({ criacao = 'S', competencia = '11/2026', lotes = [] } = {}) {
	base({ lotes });
	mockFalso.quando(/contabil_estrutura/, [{ integra: 'S', baixa: 'N', criacao, imobiliaria: 'N' }]);
	mockFalso.quando(/AS valor_titulo/, [{ codigo: 10, documento: 'D10', filial: 1, valor_titulo: 250, competencia, plano: 40 }]);
	mockFalso.quando(/FROM pri\.plano_financeiro pf/, [{ codigo: 91, cod_contabil: '3.1.1', nome: 'Despesas gerais', plano_nome: 'Material' }]);
	mockFalso.quando(/FROM pri\.contabil_competencia WHERE/, (r) => [{ codigo: 12, exercicio: r.ano, competencia: r.mes, status: 'A' }]);
}

test('criação do título: valor e competência do título, sem baixa; a conta do plano vai no débito (pagar) ou no crédito (receber)', async () => {
	baseCriacao();
	const p = await pagar.sugestao({ titulo: 10, criacao: true });
	expect(p).toMatchObject({ integrar: true, criacao: true, tipo: 'P', lado: 'debito', cod_baixa: 0, titulo: 10, total: 250, debito: { codigo: 91 }, competencia: { exercicio: 2026, competencia: 11 } });
	expect(p.historico).toBe('INTEGRAÇÃO CONTABILIDADE - Módulo: Pagar Código: 10 Baixa: 0, Filial: 1');
	expect(await receber.sugestao({ titulo: 10, criacao: true })).toMatchObject({ lado: 'credito', credito: { codigo: 91 } });

	const r = await pagar.gravar({ titulo: 10, criacao: true }, { historico: 'Lote', lancamentos: [{ debito: 91, credito: 55, valor: 250 }] });
	expect(r).toMatchObject({ criacao: true, cod_baixa: 0, total: 250 });
	expect(mockFalso.gravados(/INSERT INTO pri\.contabil_lote \(/)[0].repl).toMatchObject({ modulo: 'P', chave: 10, baixa: 0, multipla: 'N', ano: 2026, mes: 11 });
	expect(mockFalso.gravados(/INSERT INTO pri\.contabil_lote_mvto/)[0].repl).toMatchObject({ baixa: 0, chave: 10 });
	expect(mockFalso.gravados(/contabil_baixa_multipla/)).toHaveLength(0);
});

test('criação do título: parâmetro desligado explica; valor diferente e título já contabilizado são recusados', async () => {
	baseCriacao({ criacao: 'N' });
	expect(await pagar.sugestao({ titulo: 10, criacao: true })).toEqual({ integrar: false, motivo: 'a estrutura contábil não contabiliza a criação de pagamentos' });
	// A baixa segue o parâmetro dela, não o da criação
	expect((await pagar.sugestao({ titulo: 10 })).motivo).toMatch(/não contabiliza a baixa/);
	baseCriacao();
	await expect(pagar.gravar({ titulo: 10, criacao: true }, { historico: 'Lote', lancamentos: [{ debito: 91, credito: 55, valor: 200 }] }))
		.rejects.toMatchObject({ status: 422, message: expect.stringMatching(/valor do título/) });
	baseCriacao({ lotes: [{ id: 7, status: 'A', sem_baixa: 'S' }] });
	await expect(pagar.gravar({ titulo: 10, criacao: true }, { historico: 'Lote', lancamentos: [{ debito: 91, credito: 55, valor: 250 }] }))
		.rejects.toMatchObject({ status: 409, message: expect.stringMatching(/já tem o lote contábil 7/) });
});

test('o lote da criação não conta como lote da baixa com código, nem sai no estorno dela; sai na exclusão do título', async () => {
	base({ lotes: [{ id: 7, status: 'A', sem_baixa: 'S', total: 100 }] });
	expect((await pagar.sugestao({ titulo: 10 })).lotes).toEqual([]);
	await expect(pagar.gravar({ titulo: 10 }, pedido(100))).resolves.toMatchObject({ cod_baixa: 500 });
	// Estorno da baixa 500: o lote 7 (sem código de baixa) fica
	mockFalso.quando(/AS competencia_status/, (r, sql) => (/LIG_ID_CODBAIXA = :c/.test(sql) ? [] : [{ id: 7, status: 'A', sem_baixa: 'S', total: 100 }]));
	expect(await pagar.conferirNoEstorno(null, 'O título 10', [500], [10])).toEqual([]);
	// Exclusão do título (sem código de baixa): sai
	expect(await pagar.conferirNoEstorno(null, 'O título 10', [], [10])).toHaveLength(1);
	// Baixa sem código: o lote sem código pode ser o dela, e continua valendo
	mockFalso.quando(/SELECT MAX\(COD_BAIXA\)/, [{ cod: 0 }]);
	expect((await pagar.sugestao({ titulo: 10 })).lotes).toHaveLength(1);
});
