/*
 * PPCP > Apontamento direto — DELETE /apontamento/paradas/:id (400.09): exclui a pausa lançada por engano; a pausa em
 * andamento devolve a operação para em andamento, a encerrada só sai da lista. Sem banco: as consultas são respondidas
 * por regras e as gravações ficam registradas.
 * Rodar: npx jest test/ppcp/apontamento_excluir_pausa
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mockBanco = { regras: [], gravacoes: [] };
const mockConsulta = jest.fn(async (sql, opcoes = {}) => {
	const texto = sql.replace(/\s+/g, ' ').trim();
	if (opcoes.type !== 'SELECT' && !/^SELECT/i.test(texto)) {
		mockBanco.gravacoes.push({ sql: texto, repl: opcoes.replacements });
		return [[], { affectedRows: 1 }];
	}
	const r = mockBanco.regras.find(([padrao]) => padrao.test(texto));
	const linhas = r ? r[1] : [];
	return opcoes.type === 'SELECT' ? linhas : [linhas, linhas];
});
jest.mock('../../databases/sq_principal', () => ({ query: (...a) => mockConsulta(...a), transaction: jest.fn(async (fn) => fn({ id: 't' })) }));
jest.mock('../../databases/sq_producao', () => ({ query: (...a) => mockConsulta(...a), transaction: jest.fn(async (fn) => fn({ id: 't' })) }));
jest.mock('../../databases/sq_publico', () => ({ query: (...a) => mockConsulta(...a) }));
jest.mock('../../models/compra/fornecedor', () => ({ findAll: jest.fn(async () => []) }));
jest.mock('../../services/usuario', () => ({ celulaTrabalho: jest.fn() }));
jest.mock('../../services/ppcp/etapa_celula', () => ({ etapaDaCelula: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => n, prefixo: () => 'teste' }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/visibilidade_producao', () => ({ condicao: jest.fn(async () => '') }));
jest.mock('../../services/ppcp/roteiro', () => ({ temColuna: jest.fn(async () => true) }));
jest.mock('../../controllers/ppcp/ordens_producao', () => ({ encerrarProducaoCore: jest.fn() }));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { excluirParada } = require('../../controllers/ppcp/apontamento');

const PAUSA = { id: 8, cod_barras: '5000000000012', data_inicio: '23/12/2026', hora_inicio: '10:00:00', hora_fim: null, motivo_id: 5 };

function cenario({ pausa = {}, operacao = {}, outraAberta = false } = {}) {
	mockBanco.regras = [
		[/SELECT LIG_ID_OPERACAO FROM apontamento_parada/, pausa ? [{ LIG_ID_OPERACAO: PAUSA.cod_barras }] : []],
		[/FROM producao\.apontamento_parada p WHERE p\.ID_PARADA = :id FOR UPDATE/, [{ ...PAUSA, ...pausa }]],
		[/FROM producao\.apontamento_parada WHERE LIG_ID_OPERACAO = :cb AND HORA_FIM IS NULL/, outraAberta ? [{ id: 9 }] : []],
		[/FROM publico\.cad_status/, [{ descricao: 'Falta de material' }]],
	];
	if (pausa) {
		mockBanco.regras.push([/FROM producao\.apontamento a LEFT JOIN/, [{ ID_REGISTRO: 11, COD_BARRAS: PAUSA.cod_barras, OPERACAO_PRODUCAO_ID: 21, PRODUCAO: 50, SITUACAO: 'PAUSADA', OP_SITUACAO: 'N', ...operacao }]]);
	}
}

async function excluir() {
	const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.corpo = b; return this; } };
	await excluirParada({ params: { id: 8 }, userId: 7, body: {} }, res);
	return res;
}
const gravados = (padrao) => mockBanco.gravacoes.filter((g) => padrao.test(g.sql));

beforeEach(() => {
	jest.clearAllMocks();
	mockBanco.gravacoes = [];
	helper.verificarPermissao.mockImplementation(async () => true);
});

test('pausa em andamento: exclui, devolve a operação e a etapa para em andamento e registra os dois no log', async () => {
	cenario();
	const res = await excluir();
	expect(res.statusCode).toBe(200);
	expect(res.corpo).toMatchObject({ success: true, situacao: 'EM ANDAMENTO' });
	expect(helper.verificarPermissao).toHaveBeenCalledWith('400.09', 7);
	expect(gravados(/^DELETE FROM producao\.apontamento_parada WHERE ID_PARADA = :id$/)[0].repl).toMatchObject({ id: 8 });
	expect(gravados(/UPDATE producao\.apontamento SET SITUACAO/)[0].repl.nova).toBe('EM ANDAMENTO');
	expect(gravados(/UPDATE producao\.operacao_producao SET SITUACAO/)).toHaveLength(1);
	expect(auditoria.registrar.mock.calls[0][1]).toMatchObject({ tabela: 'apontamento_parada', registroId: 8, acao: 'E',
		antes: { parada: 'Falta de material (23/12/2026 10:00, em andamento)' } });
	expect(auditoria.registrar.mock.calls[1][1]).toMatchObject({ tabela: 'apontamento', acao: 'A' });
});

test('pausa que o desktop deixou aberta (hora de fim 00:00:00) também devolve a operação para em andamento', async () => {
	cenario({ pausa: { hora_fim: '00:00:00' } });
	expect((await excluir()).corpo.situacao).toBe('EM ANDAMENTO');
});

test('pausa já encerrada: só sai da lista, sem mudar a situação', async () => {
	cenario({ pausa: { hora_fim: '10:30:00' }, operacao: { SITUACAO: 'EM ANDAMENTO' } });
	const res = await excluir();
	expect(res.corpo.situacao).toBe('EM ANDAMENTO');
	expect(mockBanco.gravacoes).toHaveLength(1);
	expect(auditoria.registrar).toHaveBeenCalledTimes(1);
	expect(auditoria.registrar.mock.calls[0][1].antes.parada).toBe('Falta de material (23/12/2026 10:00 a 10:30)');
});

test('pausa encerrada, ou outra pausa ainda aberta: a operação continua pausada', async () => {
	cenario({ pausa: { hora_fim: '10:30:00' } });
	expect((await excluir()).corpo.situacao).toBe('PAUSADA');
	cenario({ outraAberta: true });
	expect((await excluir()).corpo.situacao).toBe('PAUSADA');
	expect(gravados(/UPDATE/)).toHaveLength(0);
});

test.each([
	['operação finalizada', { SITUACAO: 'FINALIZADO' }, /finalizada/],
	['ordem encerrada', { OP_SITUACAO: 'E' }, /encerrada/],
])('%s: 409 e nada é excluído', async (nome, operacao, mensagem) => {
	cenario({ operacao });
	const res = await excluir();
	expect(res.statusCode).toBe(409);
	expect(res.corpo.message).toMatch(mensagem);
	expect(mockBanco.gravacoes).toHaveLength(0);
	expect(auditoria.registrar).not.toHaveBeenCalled();
});

test('sem a 400.09: 403 com o caminho; pausa inexistente ou de empresa não liberada: 404', async () => {
	cenario();
	helper.verificarPermissao.mockImplementation(async () => false);
	const res = await excluir();
	expect(res.statusCode).toBe(403);
	expect(res.corpo.message).toContain('400 - Lista de Operações');
	helper.verificarPermissao.mockImplementation(async () => true);
	cenario({ pausa: null });
	expect((await excluir()).statusCode).toBe(404);
	expect(mockBanco.gravacoes).toHaveLength(0);
});
