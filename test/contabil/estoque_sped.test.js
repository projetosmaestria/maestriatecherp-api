/*
 * Estoque do bloco K (services/contabil/estoque_sped), sem banco: dono da mercadoria em poder de terceiros, saldos do fim do
 * mês, diferenças em meses transmitidos, sugestão pelo CNAE e as travas da apuração e do fechamento.
 * Rodar: npx jest test/contabil/estoque_sped.test.js
 */
process.env.MULTI_EMPRESA = 'N';
jest.mock('../../services/fiscal/dfe/banco', () => ({ consultar: jest.fn(), executar: jest.fn(), inserir: jest.fn(), escape: (v) => `'${v}'`, emTransacao: jest.fn((t, f) => f('transacao')) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn() }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(), condicao: jest.fn() }));
jest.mock('../../services/contabil/estoque_sped/leitura', () => ({
	PRI: 'demo_principal', dataSql: (c) => c, lerEmpresa: jest.fn(), lerProdutos: jest.fn(), lerEstoques: jest.fn(), lerTerceiros: jest.fn(), lerInventario: jest.fn(), transmitidas: jest.fn(),
}));

jest.mock('../../services/contabil/estoque_sped/leitura_producao', () => ({ lerProducao: jest.fn() }));

const b = require('../../services/fiscal/dfe/banco');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const leitura = require('../../services/contabil/estoque_sped/leitura');
const { lerProducao } = require('../../services/contabil/estoque_sped/leitura_producao');
const servico = require('../../services/contabil/estoque_sped');
const { donoPeloCfop, montarSaldos, compararSaldos, sugerirLeiaute } = require('../../services/contabil/estoque_sped/regras');
const { tipoItem, doBlocoK } = require('../../services/sped_fiscal/tipo_item');

const tipos = new Map([[10, '01'], [11, '04']]);
const mov = (x) => ({ produto: 10, participante: 'F9', sentido: 'S', quantidade: 5, no_estoque: -5, cfop: '5901', data: '2026-10-10', ...x });
const saldos = (proprio, movimentos, x = {}) => Object.fromEntries(montarSaldos({ proprios: new Map([[10, proprio]]), movimentos, tipos, ...x }).map((l) => [`${l.tipo_estoque}${l.participante && `:${l.participante}`}`, l.quantidade]));

describe('tipo do item', () => {
	test.each([
		[{ TIPO: 8 }, '00', true], [{ TIPO: 7 }, '04', true], [{ TIPO: 0 }, '07', false], [{ TIPO: 10 }, '09', false], [{ TIPO: 77 }, '99', false],
		[{ TIPO: 11 }, '10', false], [{ TIPO: 11, TIPO_ITEM_SPED: 'OUTROS_INSUMOS' }, '10', true], [{ TIPO: 0, TIPO_ITEM_SPED: 'EMBALAGEM' }, '02', true], [{ TIPO: 7, TIPO_ITEM_SPED: 'USO_E_CONSUMO' }, '07', false],
	])('%j sai como %s, no bloco K: %s', (p, tipo, k) => { expect(tipoItem(p)).toBe(tipo); expect(doBlocoK(p)).toBe(k); });
});

describe('mercadoria em poder de terceiros', () => {
	test.each([
		['5.901', 'S', 'EMPRESA'], ['1902', 'E', 'EMPRESA'], ['1901', 'E', 'TERCEIRO'], ['5902', 'S', 'TERCEIRO'], ['6904', 'S', 'EMPRESA'], ['1914', 'E', 'EMPRESA'], ['5949', 'S', null], ['', 'S', null],
	])('CFOP %s %s: %s', (cfop, sentido, dono) => expect(donoPeloCfop(cfop, sentido)).toBe(dono));

	test('remessa da empresa que baixou o estoque: continua no próprio e vai para a linha com terceiros', () => {
		expect(saldos(95, [mov()])).toEqual({ PROPRIO: 95, 'PROPRIO_COM_TERCEIROS:F9': 5 });
	});
	test('remessa que não baixou o estoque: sai do próprio', () => {
		expect(saldos(100, [mov({ no_estoque: 0 })])).toEqual({ PROPRIO: 95, 'PROPRIO_COM_TERCEIROS:F9': 5 });
	});
	test('remessa e retorno total não deixam linha de terceiros', () => {
		expect(saldos(100, [mov(), mov({ sentido: 'E', cfop: '1902', no_estoque: 5 })])).toEqual({ PROPRIO: 100 });
	});
	test('mercadoria de terceiro que entrou no estoque sai do próprio', () => {
		expect(saldos(108, [mov({ sentido: 'E', cfop: '1901', quantidade: 8, no_estoque: 8 })])).toEqual({ PROPRIO: 100, 'DE_TERCEIROS:F9': 8 });
	});
	test('CFOP sem a informação: decide o saldo do participante', () => {
		expect(saldos(100, [mov({ sentido: 'E', cfop: '1949', quantidade: 8, no_estoque: 0 }), mov({ cfop: '5949', quantidade: 3, no_estoque: 0 })])).toEqual({ PROPRIO: 100, 'DE_TERCEIROS:F9': 5 });
		expect(saldos(100, [mov({ cfop: null, quantidade: 4, no_estoque: 0 })])).toEqual({ PROPRIO: 96, 'PROPRIO_COM_TERCEIROS:F9': 4 });
	});
	test('no inventário o próprio não muda', () => {
		expect(saldos(100, [mov({ no_estoque: 0 })], { ajustar: false })).toEqual({ PROPRIO: 100, 'PROPRIO_COM_TERCEIROS:F9': 5 });
	});
	test('produto fora do bloco K, saldo zerado e resto de arredondamento ficam de fora; negativo fica', () => {
		const l = montarSaldos({ proprios: new Map([[99, 5], [10, 0.0001], [11, -2]]), movimentos: [mov({ produto: 99 })], tipos });
		expect(l).toEqual([{ produto: 11, tipo_estoque: 'PROPRIO', participante: '', quantidade: -2, tipo_item: '04' }]);
	});
});

test('diferenças: some, aparece e muda; negativo vale zero', () => {
	const l = (produto, quantidade) => ({ produto, tipo_estoque: 'PROPRIO', participante: '', quantidade });
	const t = new Map([1, 2, 3, 4].map((p) => [p, '01']));
	expect(compararSaldos([l(1, 5), l(2, 5), l(4, 7), l(9, 1)], [l(2, 5), l(3, 2), l(1, -4), l(4, 6.5)], t).map((x) => [x.produto, x.informada, x.atual])).toEqual([[1, 5, 0], [4, 7, 6.5], [3, 0, 2]]);
});

test.each([
	['2512-8/00', 'COMPLETO'], ['2910-7/01', 'COMPLETO'], ['2991-1/00', 'SALDOS'], ['3311-2/00', 'NAO_GERA'], ['4679-6/99', 'SALDOS'], ['4611-7/00', 'NAO_GERA'], ['4744-0/99', 'NAO_GERA'], ['0000-0/00', null], ['', null],
])('CNAE %s sugere %s', (cnae, leiaute) => expect(sugerirLeiaute({ cnae, simples: false }).leiaute).toBe(leiaute));
test('Simples Nacional: dispensado', () => expect(sugerirLeiaute({ cnae: '2512-8/00', simples: true }).leiaute).toBe('NAO_GERA'));

describe('apuração', () => {
	const req = { userId: 7 };
	const corpo = { filial: 1, ano: 2026, mes: 11 };
	let lista;
	const sqls = () => b.executar.mock.calls.map(([s]) => s);
	beforeEach(() => {
		jest.clearAllMocks();
		jest.useFakeTimers({ now: new Date('2026-12-10T12:00:00Z'), doNotFake: ['nextTick', 'setImmediate'] });
		lista = [];
		b.consultar.mockImplementation(async (sql) => (/FROM demo_principal\.sped_estoque_apuracao WHERE/.test(sql) ? lista : []));
		b.inserir.mockResolvedValue(5);
		filiais.liberada.mockResolvedValue(true);
		leitura.lerEmpresa.mockResolvedValue({ filial: 1, cnae: '', simples: false });
		leitura.lerProdutos.mockResolvedValue({ tipos, maquinas: new Set([50]) });
		leitura.lerTerceiros.mockResolvedValue({ movimentos: [], semEmpresa: 0 });
		leitura.lerEstoques.mockImplementation(async (f, datas) => new Map(datas.map((d) => [d, new Map([[10, 8], [11, -1], [50, 2]])])));
		leitura.transmitidas.mockResolvedValue(new Set());
	});
	afterEach(() => jest.useRealTimers());

	test('grava os saldos, conta os negativos e registra no histórico', async () => {
		const r = await servico.apurar(req, corpo);
		expect(r).toMatchObject({ id: 5, ITENS: 1, NEGATIVOS: 1, TERCEIROS: 0, CORRECOES: 0, SITUACAO: 'ABERTA' });
		expect(r.avisos.join()).toMatch(/Máquina\/Ferramenta/);
		expect(leitura.lerEstoques).toHaveBeenCalledWith(1, ['2026-11-30'], 'transacao');
		expect(auditoria.registrar).toHaveBeenCalledWith(req, expect.objectContaining({ tabela: 'sped_estoque_apuracao', registroId: 5, acao: 'I' }));
	});
	test('só os saldos não lê a produção; no completo grava a ordem e o consumo ligado a ela', async () => {
		await servico.apurar(req, corpo);
		expect(lerProducao).not.toHaveBeenCalled();
		leitura.lerEmpresa.mockResolvedValue({ filial: 1, cnae: '', simples: false, leiaute: 'COMPLETO' });
		const m = (tipo, produto, quantidade) => ({ tipo, produto, quantidade, data: '2026-11-10', item: 1 });
		lerProducao.mockResolvedValue({ ordens: [{ codigo: 70, produto: 11, inicio: '2026-11-05', termino: '2026-11-10', encerrada: true, movimentos: [m('P', 11, 3), m('PU', 10, -2)] }, { codigo: 71, produto: 11, inicio: '2026-11-05', termino: '2026-11-10', encerrada: true, movimentos: [] }], lotes: [], contagens: {} });
		b.consultar.mockImplementation(async (sql) => (/sped_estoque_producao/.test(sql) ? [{ id: 90, documento: '70', produto: 11 }] : []));
		expect(await servico.apurar(req, corpo)).toMatchObject({ LEIAUTE: 'COMPLETO', PRODUCOES: 1, PRODUCOES_FORA: 1 });
		expect(lerProducao).toHaveBeenCalledWith(1, '2026-11-01', '2026-11-30', 'transacao');
		const [, consumo] = b.executar.mock.calls.find(([s]) => /INSERT INTO demo_principal\.sped_estoque_consumo/.test(s));
		expect(consumo).toMatchObject({ ID_PRODUCAO_0: 90, PRODUTO_0: 10, QUANTIDADE_0: 2 });
	});
	test('mês transmitido entra na comparação e a diferença fica fora do arquivo até ser escolhida', async () => {
		lista = [{ ID: 3, ANO: 2026, MES: 10, SITUACAO: 'FECHADA', ORIGEM: 'MOVIMENTOS' }];
		leitura.transmitidas.mockResolvedValue(new Set([3]));
		const r = await servico.apurar(req, corpo);
		expect(r.CORRECOES).toBe(1);
		const [, valores] = b.executar.mock.calls.find(([s]) => /INSERT INTO demo_principal\.sped_estoque_correcao/.test(s));
		expect(valores).toMatchObject({ DATA_ESTOQUE_0: '2026-10-31', PRODUTO_0: 10, QUANTIDADE_INFORMADA_0: 0, QUANTIDADE_ATUAL_0: 8, INCLUIR_0: 'N' });
	});
	test.each([
		['mês que não terminou', { mes: 12 }, 'invalido'], ['mês inválido', { mes: 13 }, 'invalido'], ['origem desconhecida', { origem: 'X' }, 'invalido'], ['sem inventário', { origem: 'INVENTARIO' }, 'invalido'],
	])('%s', async (nome, x, tipo) => {
		leitura.lerInventario.mockResolvedValue(null);
		await expect(servico.apurar(req, { ...corpo, ...x })).rejects.toMatchObject({ tipo });
		expect(sqls()).toEqual([]);
	});
	test('empresa não liberada, Simples Nacional e mês fechado não apuram', async () => {
		filiais.liberada.mockResolvedValueOnce(false);
		await expect(servico.apurar(req, corpo)).rejects.toMatchObject({ tipo: 'nao_encontrado' });
		leitura.lerEmpresa.mockResolvedValueOnce({ filial: 1, simples: true });
		await expect(servico.apurar(req, corpo)).rejects.toMatchObject({ tipo: 'invalido' });
		lista = [{ ID: 5, ANO: 2026, MES: 11, SITUACAO: 'FECHADA', ORIGEM: 'MOVIMENTOS' }];
		await expect(servico.apurar(req, corpo)).rejects.toMatchObject({ tipo: 'em_uso' });
		expect(sqls()).toEqual([]);
	});
	test('comparação só com meses fechados, transmitidos, pelos movimentos e de até 12 meses', () => {
		const a = (ID, ANO, MES, x = {}) => ({ ID, ANO, MES, SITUACAO: 'FECHADA', ORIGEM: 'MOVIMENTOS', ...x });
		const meses = [a(1, 2025, 10), a(2, 2025, 11), a(3, 2026, 9, { ORIGEM: 'INVENTARIO' }), a(4, 2026, 10, { SITUACAO: 'ABERTA' }), a(5, 2026, 8), a(6, 2026, 7), a(7, 2026, 11), a(8, 2026, 12)];
		expect(servico.mesesTransmitidos(meses, { ano: 2026, mes: 11 }, new Set([1, 2, 3, 4, 5, 7, 8])).map((x) => x.ID)).toEqual([2, 5]);
	});
	test('fechar, reabrir e a trava do mês transmitido', async () => {
		lista = [{ ID: 5, FILIAL: 1, ANO: 2026, MES: 11, SITUACAO: 'ABERTA', ORIGEM: 'MOVIMENTOS' }];
		await servico.fechar(req, 5);
		expect(sqls()[0]).toMatch(/SITUACAO = :SITUACAO/);
		await expect(servico.reabrir(req, 5)).rejects.toMatchObject({ tipo: 'em_uso' });
		lista[0].SITUACAO = 'FECHADA';
		await expect(servico.fechar(req, 5)).rejects.toMatchObject({ tipo: 'em_uso' });
		await expect(servico.incluir(req, 5, { incluir: 'S', todas: true })).rejects.toMatchObject({ tipo: 'em_uso' });
		leitura.transmitidas.mockResolvedValue(new Set([5]));
		await expect(servico.reabrir(req, 5)).rejects.toThrow(/já foi transmitido/);
		leitura.transmitidas.mockResolvedValue(new Set());
		await servico.reabrir(req, 5);
		expect(b.executar).toHaveBeenCalledTimes(2);
	});
	test('escolher correções exige a lista ou todas', async () => {
		lista = [{ ID: 5, FILIAL: 1, ANO: 2026, MES: 11, SITUACAO: 'ABERTA' }];
		await expect(servico.incluir(req, 5, { incluir: 'S', correcoes: ['x', -1] })).rejects.toMatchObject({ tipo: 'invalido' });
		await expect(servico.incluir(req, 5, { todas: true })).rejects.toMatchObject({ tipo: 'invalido' });
		b.consultar.mockImplementation(async (sql) => (/COUNT/.test(sql) ? [{ total: 2 }] : lista));
		await servico.incluir(req, 5, { incluir: 'N', correcoes: [4, '4', 6] });
		expect(b.executar.mock.calls[0][1]).toMatchObject({ incluir: 'N', id: 5, ids: [4, 6] });
	});
	test('apuração de empresa não liberada não é encontrada', async () => {
		lista = [{ ID: 5, FILIAL: 2, ANO: 2026, MES: 11, SITUACAO: 'ABERTA' }];
		filiais.liberada.mockResolvedValue(false);
		await expect(servico.fechar(req, 5)).rejects.toMatchObject({ tipo: 'nao_encontrado' });
	});
});
