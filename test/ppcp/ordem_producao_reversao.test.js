/*
 * PPCP — serviço de estorno e exclusão da ordem de produção (services/ppcp/ordem_producao_reversao.js): a regra das
 * ações da tela sem a parte HTTP, para outras rotinas estornarem/excluírem a OP que criaram. Sem banco: as consultas
 * são respondidas por um estado em memória. Dados fictícios.
 * Rodar: npx jest test/ppcp/ordem_producao_reversao
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mockEstado = {};
const mockLinhas = (sql) => {
	const e = mockEstado;
	if (/FROM producoes WHERE CODIGO = :id/.test(sql)) return e.op ? [{ ...e.op }] : [];
	if (/SELECT SITUACAO FROM producao\.producoes WHERE CODIGO = :id FOR UPDATE/.test(sql)) return [{ SITUACAO: e.op.SITUACAO }];
	if (/FROM mvto_lotes_series WHERE PRODUCAO_ID/.test(sql)) return [{ desktop: e.lotesDesktop || 0, web: 0, empenhos: 0 }];
	if (/FROM mvto_produtos WHERE CHAVE_MVTO = :id AND TIPO IN/.test(sql)) return e.movimentos;
	if (/SELECT MARCA, GRUPO FROM publico\.cad_prod/.test(sql)) return [{ MARCA: 1, GRUPO: 3 }];
	if (/FROM balancos WHERE SITUACAO = 'A'/.test(sql)) return e.balancoAberto ? [{ CODIGO: 1 }] : [];
	if (/apontamentos,/.test(sql) || /\) apontamentos/.test(sql)) return [{ apontamentos: e.apontamentos || 0, entradas: 0, paradas: 0, antigos: 0, movimentos: 0, separado: 0, lotes: 0, arvores: 0 }];
	return [];
};
const mockConsulta = jest.fn(async (sql, opcoes = {}) => {
	const texto = sql.replace(/\s+/g, ' ').trim();
	if (opcoes.type === 'SELECT' || /^SELECT/i.test(texto)) return mockLinhas(texto);
	if (/UPDATE producao\.producoes SET SITUACAO = 'A'/.test(texto)) mockEstado.op.SITUACAO = 'A';
	mockEstado.gravacoes.push(texto);
	return [[], { affectedRows: 1 }];
});
const mockConexao = () => ({ query: (...a) => mockConsulta(...a), transaction: jest.fn(async (fn) => fn({ id: 't' })) });
jest.mock('../../databases/sq_principal', () => mockConexao());
jest.mock('../../databases/sq_producao', () => mockConexao());
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => n, prefixo: () => 'teste' }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../services/precos', () => ({ gravarCusto: jest.fn(async () => {}), custoMedio: { excluirHistorico: jest.fn(async () => {}) } }));
jest.mock('../../services/estoque/movimento', () => ({ estornarVarios: jest.fn(async () => {}) }));

const reversao = require('../../services/ppcp/ordem_producao_reversao');
const auditoria = require('../../utils/auditoria');
const estoque = require('../../services/estoque/movimento');

const REQ = { userId: 7 };
beforeEach(() => {
	Object.assign(mockEstado, { op: { CODIGO: 50, PRODUTO: 900, QUANTIDADE: 5, SITUACAO: 'E', TERMINO: '2026-11-22 10:00', DESCRICAO: 'Base fictícia' }, movimentos: [], gravacoes: [], lotesDesktop: 0, balancoAberto: false, apontamentos: 0 });
	jest.clearAllMocks();
});

describe('estornarOrdem', () => {
	test('OP inexistente: 404', async () => {
		mockEstado.op = null;
		await expect(reversao.estornarOrdem(50, { req: REQ })).rejects.toMatchObject({ status: 404 });
	});
	test('OP aberta: 409 sem gravar', async () => {
		mockEstado.op.SITUACAO = 'A';
		await expect(reversao.estornarOrdem(50, { req: REQ })).rejects.toMatchObject({ status: 409 });
		expect(mockEstado.gravacoes).toHaveLength(0);
	});
	test('lotes do desktop: 409', async () => {
		mockEstado.lotesDesktop = 2;
		await expect(reversao.estornarOrdem(50, { req: REQ })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/SAX desktop/) });
	});
	test('balanço aberto: 409', async () => {
		mockEstado.movimentos = [{ CODIGO: 1, TIPO: 'P', ENT_SAI: 'E', PRODUTO: 900, SETOR: 6, QUANTIDADE: 5, FATOR_QTDE: 1 }];
		mockEstado.balancoAberto = true;
		await expect(reversao.estornarOrdem(50, { req: REQ })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/balanço/) });
	});
	test('estorna: desfaz os movimentos pela rotina, reabre e registra a auditoria com o usuário', async () => {
		mockEstado.movimentos = [{ CODIGO: 11, TIPO: 'P', ENT_SAI: 'E', PRODUTO: 900, SETOR: 6, QUANTIDADE: 5, FATOR_QTDE: 1 }, { CODIGO: 12, TIPO: 'PU', ENT_SAI: 'S', PRODUTO: 901, SETOR: 6, QUANTIDADE: 4, FATOR_QTDE: 1 }];
		const r = await reversao.estornarOrdem(50, { req: REQ });
		expect(r).toMatchObject({ movimentos: 2, custo_medio_restaurado: false });
		expect(r.mensagem).toMatch(/reaberta/);
		expect(estoque.estornarVarios).toHaveBeenCalledWith([11, 12], expect.objectContaining({ req: REQ }));
		expect(mockEstado.op.SITUACAO).toBe('A');
		expect(auditoria.registrar).toHaveBeenCalledWith(REQ, expect.objectContaining({ tabela: 'producoes', registroId: 50, acao: 'A' }));
	});
});

describe('excluirOrdens', () => {
	beforeEach(() => { mockEstado.op.SITUACAO = 'A'; });
	test('sem ordens ou motivo curto: 422', async () => {
		await expect(reversao.excluirOrdens([], { req: REQ, motivo: 'x'.repeat(30) })).rejects.toMatchObject({ status: 422 });
		await expect(reversao.excluirOrdens([50], { req: REQ, motivo: 'curto' })).rejects.toMatchObject({ status: 422 });
	});
	test('OP em uso: 409 com os motivos e nada excluído', async () => {
		mockEstado.apontamentos = 1;
		await expect(reversao.excluirOrdens([50], { req: REQ, motivo: 'Pré-preparo cancelado no teste' })).rejects.toMatchObject({ status: 409, extra: { em_uso: [expect.objectContaining({ codigo: 50 })] } });
		expect(mockEstado.gravacoes).toHaveLength(0);
	});
	test('sem uso: exclui a OP e os dependentes e registra a auditoria', async () => {
		const r = await reversao.excluirOrdens([50], { req: REQ, motivo: 'Pré-preparo cancelado no teste' });
		expect(r.mensagem).toMatch(/excluída/);
		expect(mockEstado.gravacoes.some((s) => /DELETE FROM producoes WHERE CODIGO IN/.test(s))).toBe(true);
		expect(mockEstado.gravacoes.some((s) => /DELETE FROM .*fotos_producao WHERE PRODUCAO IN/.test(s))).toBe(true); // imagens não ficam órfãs
		expect(auditoria.registrar).toHaveBeenCalledWith(REQ, expect.objectContaining({ acao: 'E', registroId: 50 }));
	});
});
