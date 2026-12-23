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
