/*
 * PPCP > Ordens de produção > Separar estoque (424.05): regras de services/ppcp/separacao_estoque.js, a sugestão dos lotes
 * separados (services/ppcp/ajuste_empenho.js) e as respostas do controller. Sem banco, dados fictícios. A gravação dos
 * lotes (disponível, reserva cruzada) está em test/estoque/lotes_orca.test.js.
 * Rodar: npx jest test/ppcp/separacao_estoque
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mockEstado = {};
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async (sql) => (/SEPAR_SUPERIOR/.test(sql) ? [{ s: mockEstado.acima }] : [{ codigo: 5, nome: 'Almoxarifado' }])),
	transaction: jest.fn(async (fn) => fn({ id: 't' })), define: jest.fn(() => ({})),
}));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, ehSupervisor: () => false }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/visibilidade_producao', () => ({ liberada: jest.fn(async () => true) }));
jest.mock('../../services/estoque/movimento', () => ({
	reservarLotesProducao: jest.fn(async ({ itens }) => {
		mockEstado.separados = new Map(itens.filter((i) => i.lotes.length).map((i) => [String(i.item), i.lotes.map((l) => ({ lote: `L${l.lote_serie}`, serie: '', ...l }))]));
		return { avisos: [] };
	}),
	apagarReservaLotesOrca: jest.fn(async () => { mockEstado.separados = new Map(); }),
}));

const ajuste = require('../../services/ppcp/ajuste_empenho');
const estoque = require('../../services/estoque/movimento');
const auditoria = require('../../utils/auditoria');
const visibilidade = require('../../utils/visibilidade_producao');
const controller = require('../../controllers/ppcp/separacao_estoque');

const TINTA = { item: 1, produto: 222, descricao: 'Tinta', previsto: 4, setor: 5, lote_serie: 'S', sigla_base: 'UN' };
const REJUNTE = { item: 2, produto: 224, descricao: 'Rejunte', previsto: 2, setor: 9, lote_serie: 'S', sigla_base: 'UN' };
const PARAFUSO = { item: 3, produto: 10, descricao: 'Parafuso', previsto: 8, setor: 5, lote_serie: 'N', sigla_base: 'UN' };

function pedir(fn, body = {}) {
	return new Promise((resolve, reject) => {
		const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { resolve({ status: this.statusCode, body: b }); return this; } };
		Promise.resolve(fn({ userId: 7, params: { id: 50 }, body }, res)).catch(reject);
	});
}
const gravar = (item, produto, lotes) => pedir(controller.gravar, { componentes: [{ item, produto, lotes }] });

beforeEach(() => {
	jest.clearAllMocks();
	Object.assign(mockEstado, { acima: 'N', op: { CODIGO: 50, SITUACAO: 'A', FILIAL: 1 }, separados: new Map() });
	jest.spyOn(ajuste, 'lerOp').mockImplementation(async () => mockEstado.op);
	jest.spyOn(ajuste, 'lerComponentes').mockImplementation(async () => [TINTA, REJUNTE, PARAFUSO]);
	jest.spyOn(ajuste, 'lotesSeparados').mockImplementation(async () => mockEstado.separados);
	jest.spyOn(ajuste, 'setoresDoUsuario').mockImplementation(async () => [{ codigo: 5 }]);
	jest.spyOn(ajuste, 'decimaisDaEmpresa').mockImplementation(async () => 3);
	visibilidade.liberada.mockImplementation(async () => true);
});

test('leitura: só os componentes com lote, com o setor liberado ou não', async () => {
	const { body } = await pedir(controller.ler);
	expect(body.componentes.map((c) => [c.item, c.setor_liberado, c.separado])).toEqual([[1, true, 0], [2, false, 0]]);
	expect(body.sem_lote).toBe(1);
});

test('separação parcial grava, mantém a dos outros componentes e registra o histórico da ordem', async () => {
	mockEstado.separados = new Map([['2', [{ lote_serie: 4, lote: 'L4', serie: '', quantidade: 1 }]]]);
	const r = await gravar(1, 222, [{ lote_serie_id: 1, quantidade: 3 }]);
	expect(r).toMatchObject({ status: 200, body: { success: true, alterados: [1] } });
	expect(estoque.reservarLotesProducao.mock.calls[0][0]).toEqual({ producao: 50, itens: [
		{ item: 1, produto: 222, setor: 5, lotes: [{ lote_serie: 1, quantidade: 3 }] }, { item: 2, produto: 224, setor: 9, lotes: [{ lote_serie: 4, quantidade: 1 }] },
	] });
	expect(auditoria.registrar.mock.calls[0][1]).toMatchObject({ tabela: 'producoes', registroId: 50, antes: { separado_1: '' }, depois: { separado_1: 'L1 (3)' } });
});

test('acima do previsto: recusa, salvo com "Separar acima da quantidade vendida"', async () => {
	expect(await gravar(1, 222, [{ lote_serie_id: 1, quantidade: 5 }])).toMatchObject({ status: 422, body: { message: expect.stringMatching(/passa do previsto/) } });
	mockEstado.acima = 'S';
	expect((await gravar(1, 222, [{ lote_serie_id: 1, quantidade: 5 }])).status).toBe(200);
});

test('setor sem acesso, componente sem lote, de fora da ordem e casas decimais a mais: 422 sem gravar', async () => {
	expect((await gravar(2, 224, [{ lote_serie_id: 4, quantidade: 1 }])).body.message).toMatch(/acesso ao setor 9/);
	expect((await gravar(3, 10, [{ lote_serie_id: 4, quantidade: 1 }])).body.message).toMatch(/não controla/);
	expect((await gravar(9, 222, [{ lote_serie_id: 4, quantidade: 1 }])).body.message).toMatch(/não pertence/);
	expect((await gravar(1, 222, [{ lote_serie_id: 1, quantidade: 1.23456 }])).body.message).toMatch(/casa\(s\) decimal/);
	expect(estoque.reservarLotesProducao).not.toHaveBeenCalled();
	expect(auditoria.registrar).not.toHaveBeenCalled();
});

test('ordem encerrada 409; ordem não visível 404', async () => {
	mockEstado.op.SITUACAO = 'E';
	for (const fn of [controller.ler, controller.limpar]) expect((await pedir(fn)).status).toBe(409);
	visibilidade.liberada.mockImplementation(async () => false);
	expect((await pedir(controller.ler)).status).toBe(404);
});

test('limpar: retira tudo com histórico; sem separação 409; setor sem acesso 422', async () => {
	expect((await pedir(controller.limpar)).status).toBe(409);
	mockEstado.separados = new Map([['2', [{ lote_serie: 4, lote: 'L4', quantidade: 1 }]]]);
	expect((await pedir(controller.limpar)).status).toBe(422);
	mockEstado.separados = new Map([['1', [{ lote_serie: 1, lote: 'L1', quantidade: 1 }]]]);
	expect((await pedir(controller.limpar)).status).toBe(200);
	expect(auditoria.registrar.mock.calls[0][1]).toMatchObject({ antes: { separado_1: 'L1 (1)' }, depois: { separado_1: '' } });
});

describe('lotes usados no encerramento e no ajuste de empenho', () => {
	const saldos = [{ id: 1, saldo: 5 }, { id: 2, saldo: 5 }, { id: 3, saldo: 0, saldo_setor: 4, outras: 4, ordens: '71', lote: 'C3' }];
	const usar = (total, separados, extra = {}) => ajuste.lotesDoComponente({ total, separados, saldos, ...extra });

	test('os separados vêm antes dos mais antigos; o que falta segue o FIFO', () => {
		expect(usar(3, [{ lote_serie: 2, quantidade: 3 }])).toEqual({ lotes: [{ lote_serie: 2, quantidade: 3 }], origem: 'separado' });
		expect(usar(4, [{ lote_serie: 2, quantidade: 3 }])).toEqual({ lotes: [{ lote_serie: 2, quantidade: 3 }, { lote_serie: 1, quantidade: 1 }], origem: 'separado_automatico' });
		expect(usar(9, [{ lote_serie: 2, quantidade: 3 }])).toEqual({ lotes: [{ lote_serie: 2, quantidade: 4 }, { lote_serie: 1, quantidade: 5 }], origem: 'separado_automatico' });
	});

	test('os do ajuste de empenho valem mais que os separados; sem separação segue como antes; sem saldo fica pendente', () => {
		expect(usar(2, [{ lote_serie: 2, quantidade: 2 }], { empenho: [{ lote_serie: 1, quantidade: 2 }] }).origem).toBe('empenho');
		expect(usar(6)).toEqual({ lotes: [{ lote_serie: 1, quantidade: 5 }, { lote_serie: 2, quantidade: 1 }], origem: 'automatico' });
		expect(usar(12, [{ lote_serie: 2, quantidade: 2 }])).toMatchObject({ pendente: true, falta: 2 });
	});

	test('lote separado para outra ordem não pode ser escolhido', () => {
		expect(ajuste.lotesDeOutrasOrdens([{ lote_serie_id: 3, quantidade: 1 }], saldos)[0]).toMatch(/C3 tem 4 separado para a\(s\) ordem\(ns\) de produção 71/);
		expect(ajuste.lotesDeOutrasOrdens([{ lote_serie_id: 1, quantidade: 5 }], saldos)).toEqual([]);
	});
});
