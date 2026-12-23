/*
 * Bloco K com a produção (services/contabil/estoque_sped/producao.js e reclassificacao.js), sem banco: ordem no mês, ordem em
 * andamento, encerrada depois, motivos de ficar de fora, leiaute simplificado, lote de montagem e as travas da reclassificação.
 * Rodar: npx jest test/contabil/estoque_sped_producao
 */
process.env.MULTI_EMPRESA = 'N';
jest.mock('../../services/fiscal/dfe/banco', () => ({ consultar: jest.fn(), executar: jest.fn(), inserir: jest.fn(), emTransacao: jest.fn((t, f) => f('transacao')) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn() }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async () => true), condicao: jest.fn() }));
jest.mock('../../services/contabil/estoque_sped/leitura', () => ({ PRI: 'demo_principal', dataSql: (c) => c, lerProdutos: jest.fn(), transmitidas: jest.fn() }));

const b = require('../../services/fiscal/dfe/banco');
const leitura = require('../../services/contabil/estoque_sped/leitura');
const { montarProducao } = require('../../services/contabil/estoque_sped/producao');
const reclassificacao = require('../../services/contabil/estoque_sped/reclassificacao');

// 1 acabado, 2 e 3 matéria-prima, 4 intermediário, 5 em processo, 6 revenda; 9 fora do bloco K
const tipos = new Map([[1, '04'], [2, '01'], [3, '01'], [4, '06'], [5, '03'], [6, '00']]);
const m = (tipo, produto, quantidade, data = '2026-11-10', item = 1) => ({ tipo, produto, quantidade, data, item });
const ordem = (x = {}) => ({ codigo: 70, produto: 1, inicio: '2026-11-05', termino: '2026-11-10', encerrada: true, movimentos: [m('P', 1, 8), m('PU', 2, -4)], ...x });
const montar = (ordens, x = {}) => montarProducao({ ordens: [].concat(ordens), lotes: [], tipos, ini: '2026-11-01', fim: '2026-11-30', leiaute: 'COMPLETO', ...x });
const uma = (x, y) => montar(ordem(x), y).producoes[0];

test('ordem do mês: quantidade que entrou, conclusão e consumo por dia, com a perda e a devolução', () => {
	const p = uma({ movimentos: [m('P', 1, 5), m('P', 1, 3, '2026-11-08'), m('PU', 2, -4), m('PP', 2, -0.5), m('PED', 2, 0.25), m('PU', 3, -1.1234567, '2026-11-08'), m('PST', 3, -2), m('PSD', 3, 2)] });
	expect(p).toMatchObject({ origem: 'ORDEM', documento: '70', tipo_item: '04', inicio: '2026-11-05', fim: '2026-11-10', quantidade: 8, motivo: null });
	expect(p.consumos.map((c) => [c.data, c.produto, c.quantidade])).toEqual([['2026-11-08', 3, 1.123457], ['2026-11-10', 2, 4.25]]);
});
test('movimento antes do início da ordem puxa o início', () => expect(uma({ movimentos: [m('P', 1, 8), m('PU', 2, -4, '2026-11-03')] }).inicio).toBe('2026-11-03'));
test('ordem em andamento só com consumo: quantidade zero e sem conclusão no completo; dispensada no simplificado', () => {
	const x = { encerrada: false, termino: null, movimentos: [m('PU', 2, -4)] };
	expect(uma(x)).toMatchObject({ quantidade: 0, fim: null, motivo: null });
	expect(uma(x, { leiaute: 'SIMPLIFICADO' })).toBeUndefined();
});
test('encerrada no mês seguinte ainda não tem conclusão; no mês da conclusão sai só o que é do mês', () => {
	const x = { termino: '2026-12-03', movimentos: [m('P', 1, 5), m('PU', 2, -4)] };
	expect(uma(x)).toMatchObject({ quantidade: 5, fim: null });
	expect(montar(ordem(x), { ini: '2026-12-01', fim: '2026-12-31' }).producoes[0]).toMatchObject({ inicio: '2026-11-05', fim: '2026-12-03', quantidade: 0, consumos: [], motivo: null });
	expect(montar(ordem(x), { ini: '2026-12-01', fim: '2026-12-31', leiaute: 'SIMPLIFICADO' }).producoes).toEqual([]);
	expect(montar(ordem(x), { ini: '2027-01-01', fim: '2027-01-31' }).producoes).toEqual([]);
});
test.each([
	['sem entrada', { movimentos: [m('PU', 2, -4)] }, 'SEM_ENTRADA'], ['sem nenhum movimento', { movimentos: [] }, 'SEM_ENTRADA'], ['sem consumo', { movimentos: [m('P', 1, 8)] }, 'SEM_CONSUMO'],
	['só intermediário consumido', { movimentos: [m('P', 1, 8), m('PU', 4, -1)] }, 'SEM_CONSUMO'], ['produto de revenda', { produto: 6, movimentos: [m('P', 6, 8), m('PU', 2, -1)] }, 'TIPO_DO_PRODUTO'],
	['produto fora do bloco K', { produto: 9, movimentos: [m('P', 9, 8)] }, 'TIPO_DO_PRODUTO'],
])('fica de fora com o motivo: %s', (nome, x, motivo) => {
	const r = montar(ordem(x));
	expect(r.producoes[0].motivo).toBe(motivo);
	expect(r.avisos).toHaveLength(nome.includes('intermediário') ? 2 : 1); // o componente fora do arquivo também vira aviso
});
test('sem consumo: o simplificado leva, e a ordem começada antes do mês também vai no completo', () => {
	expect(uma({ movimentos: [m('P', 1, 8)] }, { leiaute: 'SIMPLIFICADO' }).motivo).toBeNull();
	expect(uma({ inicio: '2026-10-05', movimentos: [m('P', 1, 8)] })).toMatchObject({ motivo: null, consumos: [] });
});
test('retalho e consumo do próprio produto não entram e viram aviso', () => {
	const r = montar(ordem({ movimentos: [m('P', 1, 8), m('P', 5, 2), m('PU', 2, -4), m('PU', 1, -1)] }), { contagens: { semOrdem: 3, outraEmpresa: 1 } });
	expect(r.producoes[0]).toMatchObject({ quantidade: 8, consumos: [expect.objectContaining({ produto: 2 })] });
	expect(r.avisos).toHaveLength(4);
});
test('lote de montagem: uma linha por produto, com o consumo de cada item', () => {
	const movimentos = [m('P', 1, 2, '2026-11-10', 1), m('P', 5, 1, '2026-11-12', 2), m('PU', 2, -6, '2026-11-10', 1001), m('PU', 3, -1, '2026-11-12', 2001)];
	const { producoes, avisos } = montar([], { lotes: [{ codigo: 6, encerrada: true, termino: '2026-11-12', movimentos }] });
	expect(producoes.map((p) => [p.documento, p.origem, p.produto, p.inicio, p.fim, p.consumos.map((c) => c.produto)])).toEqual([['LM6', 'MONTAGEM', 1, '2026-11-10', '2026-11-12', [2]], ['LM6', 'MONTAGEM', 5, '2026-11-12', '2026-11-12', [3]]]);
	expect(avisos).toEqual([]);
});
test('lote do desktop: o consumo é ligado quando há um produto só; com mais de um, vira aviso', () => {
	const de = (movimentos) => montar([], { lotes: [{ codigo: 6, encerrada: true, termino: null, movimentos }] });
	expect(de([m('P', 1, 2), m('PU', 2, -6, '2026-11-10', 57)]).producoes[0].consumos).toHaveLength(1);
	expect(de([m('P', 1, 2), m('P', 5, 1, '2026-11-10', 2), m('PU', 2, -6, '2026-11-10', 57)]).avisos.join()).toMatch(/lote de montagem/);
});

describe('reclassificação', () => {
	const req = { userId: 7 };
	const corpo = { data: '2026-11-18', produto_origem: 1, produto_destino: 5, quantidade_origem: 2, quantidade_destino: '2' };
	let apuracao;
	let igual;
	beforeEach(() => {
		jest.clearAllMocks();
		apuracao = { ID: 5, FILIAL: 1, ANO: 2026, MES: 11, SITUACAO: 'ABERTA', LEIAUTE: 'COMPLETO' };
		igual = [];
		b.consultar.mockImplementation(async (sql) => (/sped_estoque_apuracao/.test(sql) ? [apuracao] : igual));
		leitura.lerProdutos.mockResolvedValue({ tipos });
	});
	test('grava na apuração', async () => {
		await reclassificacao.incluir(req, 5, corpo);
		expect(b.inserir.mock.calls[0][1]).toEqual({ ID_APURACAO: 5, DATA: '2026-11-18', PRODUTO_ORIGEM: 1, PRODUTO_DESTINO: 5, QUANTIDADE_ORIGEM: 2, QUANTIDADE_DESTINO: 2, ID_USUARIO: 7 });
	});
	test.each([
		['fora do mês', { data: '2026-12-01' }], ['sem quantidade', { quantidade_destino: 0 }], ['negativa', { quantidade_origem: -1 }], ['mesmo produto', { produto_destino: 1 }], ['intermediário', { produto_destino: 4 }], ['fora do bloco K', { produto_origem: 9 }],
	])('%s: não grava', async (nome, x) => {
		await expect(reclassificacao.incluir(req, 5, { ...corpo, ...x })).rejects.toMatchObject({ tipo: 'invalido' });
		expect(b.inserir).not.toHaveBeenCalled();
	});
	test('repetida, mês fechado e leiaute só com saldos', async () => {
		igual = [{ ID: 1 }];
		await expect(reclassificacao.incluir(req, 5, corpo)).rejects.toMatchObject({ tipo: 'em_uso' });
		apuracao.SITUACAO = 'FECHADA';
		await expect(reclassificacao.excluir(req, 5, 1)).rejects.toMatchObject({ tipo: 'em_uso' });
		Object.assign(apuracao, { SITUACAO: 'ABERTA', LEIAUTE: 'SALDOS' });
		await expect(reclassificacao.incluir(req, 5, corpo)).rejects.toMatchObject({ tipo: 'invalido' });
		expect(b.inserir).not.toHaveBeenCalled();
	});
	test('excluir de outra apuração não é encontrada', async () => {
		await expect(reclassificacao.excluir(req, 5, 1)).rejects.toMatchObject({ tipo: 'nao_encontrado' });
		igual = [{ ID: 1, DATA: '2026-11-18', PRODUTO_ORIGEM: 1, PRODUTO_DESTINO: 5, QUANTIDADE_ORIGEM: '2.000000', QUANTIDADE_DESTINO: '2.000000' }];
		await reclassificacao.excluir(req, 5, 1);
		expect(b.executar).toHaveBeenCalledWith(expect.stringMatching(/^DELETE/), { linha: 1 }, 'transacao');
	});
});
