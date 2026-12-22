/* Recebimentos > Gerar faturamento (services/vendas/faturar_recebimento.js). Rodar: npx jest test/vendas/faturar_recebimento */
const { criar } = require('../financeiro/banco_falso');
const mockFalso = criar();
jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	return { ...real, FIN: () => 'fin', PRI: () => 'pri', PUB: () => 'pub', consultar: (...a) => mockFalso.consultar(...a), executar: (...a) => mockFalso.executar(...a), inserir: (...a) => mockFalso.inserir(...a) };
});
jest.mock('../../services/vendas/faturar_pedido', () => {
	const { ErroFaturar } = jest.requireActual('../../services/vendas/faturar_pedido/gravacao');
	return { ErroFaturar, faturar: jest.fn() };
});
const nucleo = require('../../services/vendas/faturar_pedido');
const recebimentos = require('../../services/vendas/ordem_faturamento/recebimentos');
const servico = require('../../services/vendas/faturar_recebimento');

const linha = (extra = {}) => ({
	TITULO: 10, DOCUMENTO: 'C-1/1', VALOR: 200, VALOR_PAGO: 200, CHAVE_MVTO: 0, AGRUP_DESTINO: 0, PARCELA_ID: 5, PARCELA: 1, ORDEM_FATUR: 0,
	CODIGO: 7, TIPO: '4', SITUACAO: 'AI', FILIAL: 1, CLIENTE: 3, RESPONSAVEL: 0, FATURAR: 'S', SISTEMA: 'E', ...extra,
});
const comTitulo = (extra) => { mockFalso.limpar(); mockFalso.quando(/FROM fin\.ct_receb CR/, [linha(extra)]); mockFalso.quando(/FROM pri\.parametros/, [{}]); };
beforeEach(() => { nucleo.faturar.mockReset(); });

test('motivos que impedem', () => {
	expect(servico.motivo(linha())).toBe('');
	expect(servico.motivo(linha({ FATURAR: 'N' }))).toMatch(/Faturar ao receber a parcela/);
	expect(servico.motivo(linha({ PARCELA_ID: null, CODIGO: null }))).toMatch(/não veio da parcela/);
	expect(servico.motivo(linha({ VALOR_PAGO: 0 }))).toMatch(/ainda não foi recebido/);
	expect(servico.motivo(linha({ CHAVE_MVTO: 9 }))).toMatch(/já está ligado a outra nota/);
	expect(servico.motivo(linha({ AGRUP_DESTINO: 2 }))).toMatch(/agrupado/);
	expect(servico.motivo(linha({ ORDEM_FATUR: 4 }))).toMatch(/ordem de faturamento 4/);
	expect(servico.motivo(linha({ TIPO: '1', SITUACAO: 'EA' }))).toMatch(/situação EA/);
});

test('oferta depois da baixa: valor recebido; null quando não dá para faturar', async () => {
	comTitulo({ VALOR_PAGO: 80 });
	expect(await servico.oferta(10)).toEqual({ titulo: 10, pedido: 7, contrato: true, valor: 80 });
	comTitulo({ FATURAR: 'N' });
	expect(await servico.oferta(10)).toBeNull();
});

test('origem: contrato com o motivo; sem parcela, a mensagem do desktop', async () => {
	comTitulo();
	expect(await servico.origem(10)).toMatchObject({ pedido: 7, contrato: true, escola: true, mensagem: '', faturar: { pode: true } });
	comTitulo({ PARCELA_ID: null, CODIGO: null, TIPO: null });
	expect(await servico.origem(10)).toMatchObject({ pedido: null, mensagem: expect.stringMatching(/não foi gerado a partir de um contrato/) });
});

test('faturar: modo recebimento, liga o título e marca só a parcela; não passa itens nem situação do pedido', async () => {
	comTitulo();
	const ajuste = jest.spyOn(recebimentos, 'ajustarRecebimento').mockResolvedValue({ valor: 200, produtos: 0 });
	nucleo.faturar.mockImplementation(async (pedidos, corpo, { ganchos }) => {
		expect(pedidos).toEqual([7]);
		expect(corpo).toEqual({ transacao: 2, serie: 1, numero_nf: undefined, plano: undefined, observacoes: undefined, liberar_credito: undefined });
		expect(ganchos).toMatchObject({ aceitaContrato: true, recebimento: true });
		await ganchos.aoCarregar({}, [{ pedido: {} }]);
		expect((await ganchos.titulos()).titulos[0]).toMatchObject({ codigo: 10, valor: 200, ligado: true });
		await ganchos.aposGravar({}, { nota: 900, total: 200 });
		return { nota: 900, numero: 1, serie: { nome: 'A' }, avisos: [] };
	});
	const r = await servico.faturar(10, { transacao: 2, serie: 1, destinatario: 'responsavel', itens: [1], atualizar_situacao: true }, {});
	expect(r).toMatchObject({ nota: 900, titulo: 10, pedido: 7 });
	expect(ajuste.mock.calls[0][1]).toEqual({ TRANSACAO: 2, DESTINATARIO_NOTA: 'RESPONSAVEL' });
	expect(mockFalso.gravados(/UPDATE fin\.ct_receb SET CHAVE_MVTO/)[0].repl).toEqual({ nota: 900, titulo: 10 });
	expect(mockFalso.gravados(/UPDATE pri\.par_orca SET FATURADO = 'S'/)[0].repl).toEqual({ parcela: 5 });
	expect(mockFalso.gravados(/cad_orca/)).toHaveLength(0);
	ajuste.mockRestore();
});

test('faturado por outra pessoa entre a prévia e a gravação: recusa dentro da transação', async () => {
	comTitulo();
	nucleo.faturar.mockImplementation(async (p, c, { ganchos }) => {
		mockFalso.quando(/FOR UPDATE/, [linha({ CHAVE_MVTO: 55 })]);
		await ganchos.aoCarregar({}, [{ pedido: {} }]);
	});
	await expect(servico.faturar(10, { transacao: 2, serie: 1 }, {})).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/faturamento 55/) });
});
