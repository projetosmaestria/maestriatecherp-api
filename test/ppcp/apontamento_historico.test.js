/*
 * PPCP > Apontamento direto — histórico completo da operação (GET /apontamento/:codBarras/historico): a operação,
 * as entradas, os apontamentos e as pausas numa lista só (controllers/ppcp/apontamento.js → historicoAgrupado de
 * controllers/geral/log_alteracao.js). Sem banco: as consultas são respondidas por regras e o SQL é conferido.
 * Rodar: npx jest test/ppcp/apontamento_historico
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mockBanco = { regras: [] };
const mockConsulta = jest.fn(async (sql, opcoes = {}) => {
	const texto = sql.replace(/\s+/g, ' ').trim();
	const r = mockBanco.regras.find(([padrao]) => padrao.test(texto));
	const linhas = r ? (typeof r[1] === 'function' ? r[1](opcoes.replacements || {}, texto) : r[1]) : [];
	return opcoes.type === 'SELECT' ? linhas : [linhas, linhas];
});
const mockXlog = jest.fn(async () => []);

jest.mock('../../databases/sq_principal', () => ({ query: (...a) => mockConsulta(...a), transaction: jest.fn(async (fn) => fn({ id: 't' })) }));
jest.mock('../../databases/sq_producao', () => ({ query: (...a) => mockConsulta(...a), transaction: jest.fn(async (fn) => fn({ id: 't' })) }));
jest.mock('../../databases/sq_publico', () => ({ query: (...a) => mockConsulta(...a) }));
jest.mock('../../databases/sq_xlog', () => ({ query: (...a) => mockXlog(...a) }));
jest.mock('../../models/compra/fornecedor', () => ({ findAll: jest.fn(async () => []) }));
jest.mock('../../services/usuario', () => ({ celulaTrabalho: jest.fn() }));
jest.mock('../../services/ppcp/etapa_celula', () => ({ etapaDaCelula: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
	ehSupervisor: () => false,
}));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => n, prefixo: () => 'teste' }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/visibilidade_producao', () => ({ condicao: jest.fn(async () => ''), operacoesLiberadas: jest.fn(async () => true), liberada: jest.fn(async () => true) }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => '') }));
jest.mock('../../controllers/ppcp/ordens_producao', () => ({ encerrarProducaoCore: jest.fn() }));

const helper = require('../../utils/helper.util');
const apontamento = require('../../controllers/ppcp/apontamento');

function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (b) => { res.corpo = b; return res; };
	res.send = res.json;
	return res;
}

const CONTEXTO = { ID_REGISTRO: 11, COD_BARRAS: '000123', PRODUCAO: 50, OPERACAO_PRODUCAO_ID: 7, SITUACAO: 'INICIADO', OP_SITUACAO: 'A' };

beforeEach(() => {
	mockConsulta.mockClear();
	mockXlog.mockReset();
	helper.verificarPermissao.mockImplementation(async () => true);
	mockBanco.regras = [
		[/FROM \S*apontamento a .*WHERE a\.COD_BARRAS = :chave/, (r) => (r.chave === '000123' ? [{ ...CONTEXTO }] : [])],
		[/SELECT ID_REGISTRO id FROM apontamento WHERE/, [{ id: 11 }, { id: 12 }]],
		[/SELECT ID_ENTRADA id FROM apontamento_entrada/, [{ id: 301 }]],
		[/SELECT ID_APONTAMENTO id FROM apontamento_detalhe/, [{ id: 401 }, { id: 402 }]],
		[/SELECT ID_PARADA id FROM apontamento_parada/, []],
	];
	mockXlog.mockImplementation(async (sql) => (/COUNT\(\*\)/.test(sql)
		? [{ total: 3 }]
		: [
			{ id: 3, data_hora: '2026-11-19 10:00:00', tabela: 'apontamento_detalhe', registro_id: '402', acao: 'E', parte: 'Apontamento', alteracoes: '[]' },
			{ id: 2, data_hora: '2026-11-19 09:00:00', tabela: 'apontamento_entrada', registro_id: '301', acao: 'I', parte: 'Entrada', alteracoes: '[{"campo":"entrada"}]' },
			{ id: 1, data_hora: '2026-11-19 08:00:00', tabela: 'apontamento', registro_id: '11', acao: 'A', parte: 'Operação', alteracoes: '[]' },
		]));
});

describe('GET /apontamento/:codBarras/historico', () => {
	test('junta operação, entradas, apontamentos e pausas numa consulta só, com parte e paginação', async () => {
		const res = resposta();
		await apontamento.historico({ params: { codBarras: '000123' }, query: { offset: '20', limit: '20' }, userId: 1 }, res);

		expect(res.statusCode).toBe(200);
		expect(res.corpo.total).toBe(3);
		expect(res.corpo.data.map((l) => [l.parte, l.parte_codigo])).toEqual([['Apontamento', '402'], ['Entrada', '301'], ['Operação', '']]);
		expect(res.corpo.data[1].alteracoes).toEqual([{ campo: 'entrada' }]);

		const [sql, { replacements: r }] = mockXlog.mock.calls[1];
		expect(sql).toMatch(/ORDER BY DATA_HORA DESC, ID DESC/);
		expect(r).toMatchObject({ limit: 20, offset: 20, tabela0: 'apontamento', parte0: 'Operação', ids0: ['11', '12'] });
		expect(r).toMatchObject({ tabela1: 'apontamento_entrada', parte1: 'Entrada', ids1: ['301'] });
		expect(r).toMatchObject({ tabela2: 'apontamento_detalhe', ids2: ['401', '402'] });
		// Pausa sem registro atual: entra só pelo resumo gravado pela auditoria (pausas já excluídas)
		expect(r.ids3).toBeUndefined();
		expect(r).toMatchObject({ tabela3: 'apontamento_parada', parte3: 'Pausa', resumo3_0: '%(OP 50; operação 000123)%', resumo3_1: '%(OP 50; operação 000123; %' });
		// Nada do pedido entra no texto do SQL: só parâmetros
		expect(sql).not.toMatch(/000123|apontamento_entrada/);
	});

	test('sem a permissão do Log de usuário (065.01) responde 403 e não consulta o log', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '065.01');
		const res = resposta();
		await apontamento.historico({ params: { codBarras: '000123' }, query: {}, userId: 1 }, res);
		expect(res.statusCode).toBe(403);
		expect(mockXlog).not.toHaveBeenCalled();
	});

	test('operação inexistente ou de empresa não liberada responde 404', async () => {
		const res = resposta();
		await apontamento.historico({ params: { codBarras: 'X' }, query: {}, userId: 1 }, res);
		expect(res.statusCode).toBe(404);
		expect(mockXlog).not.toHaveBeenCalled();
	});

	test('curingas do LIKE no código de barras são tratados como texto', async () => {
		mockBanco.regras[0] = [/FROM \S*apontamento a .*WHERE a\.COD_BARRAS = :chave/, () => [{ ...CONTEXTO, COD_BARRAS: '12_%' }]];
		const res = resposta();
		await apontamento.historico({ params: { codBarras: '12_%' }, query: {}, userId: 1 }, res);
		const { replacements: r } = mockXlog.mock.calls[0][1];
		expect(r.resumo1_0).toBe('%(OP 50; operação 12\\_\\%)%');
	});
});
