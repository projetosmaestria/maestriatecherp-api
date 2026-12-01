/*
 * "Mais ações" de Produtos: Histórico (observações, ObsProduto.pas — 009.27 consultar, 009.28 inserir, 009.29 excluir)
 * e Distribuição em lotes e séries (009.23, LotesSeriesProd.pas). Sem banco: as consultas são respondidas pelo mock.
 * Rodar: npx jest test/compra/produto_observacoes_lotes
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(), transaction: jest.fn() }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(), logDesktop: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => ' AND s.FILIAL IN (1)') }));
jest.mock('../../services/precos', () => ({ custoMedio: { CUSTO_PRODUTO_NOVO: {} } }));
jest.mock('../../services/estoque/unidades', () => ({}));
jest.mock('../../utils/fornecedor_colaborador', () => ({}));

const publico = require('../../databases/sq_publico');
const principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const helper = require('../../utils/helper.util');
const acoes = require('../../controllers/compra/produto_acoes');
const lotes = require('../../services/estoque/lotes_consultas');

const PRODUTO = { codigo: 183, descricao: 'Tinta acrílica' };
const sqls = [];
function responder(banco, regras) {
	banco.query.mockImplementation(async (sql, opcoes) => {
		sqls.push({ sql, repl: opcoes && opcoes.replacements, tipo: opcoes && opcoes.type });
		for (const [padrao, resposta] of regras) if (padrao.test(sql)) return typeof resposta === 'function' ? resposta(sql, opcoes && opcoes.replacements) : resposta;
		return [];
	});
}
function resposta() {
	const r = { statusCode: 200 };
	r.status = jest.fn((c) => { r.statusCode = c; return r; });
	r.json = jest.fn((b) => { r.body = b; return r; });
	return r;
}
const req = (extra = {}) => ({ params: { id: '183' }, query: {}, body: {}, userId: 7, supervisor: 'N', headers: {}, ...extra });

beforeEach(() => {
	sqls.length = 0;
	publico.query.mockReset();
	principal.query.mockReset();
	auditoria.registrar.mockReset();
	auditoria.logDesktop.mockReset();
	helper.verificarPermissao.mockImplementation(async () => true);
});

describe('validação da observação', () => {
	const { validarObservacao } = acoes.interno;
	test('vazia ou só espaços é recusada', () => {
		expect(validarObservacao('   ').erro).toBe('Informe a observação.');
		expect(validarObservacao(undefined).erro).toBe('Informe a observação.');
	});
	test('mantém maiúsculas e minúsculas e acentos latin1', () => {
		expect(validarObservacao('  Cliente pediu Cor Azul — ação  ').texto).toBe('Cliente pediu Cor Azul - ação');
	});
	test('limite de 255 caracteres, como o Memo do desktop', () => {
		expect(validarObservacao('a'.repeat(255)).texto).toHaveLength(255);
		expect(validarObservacao('a'.repeat(256)).erro).toMatch(/limite é 255/);
	});
	test('caractere fora do latin1 vira "?"', () => {
		expect(validarObservacao('ok 😀').texto).toBe('ok ?');
	});
});

describe('GET /produto/:id/observacoes', () => {
	test('sem 009.27 responde 403 com o caminho', async () => {
		helper.verificarPermissao.mockImplementation(async (c) => c !== '009.27');
		const res = resposta();
		await acoes.observacoes(req(), res);
		expect(res.statusCode).toBe(403);
		expect(res.body.message).toMatch(/Consultar observações \(009\.27\)/);
	});

	test('lista na ordem do desktop (data e hora decrescentes), com o usuário e o log de consulta', async () => {
		helper.verificarPermissao.mockImplementation(async (c) => c !== '009.29');
		responder(publico, [
			[/FROM cad_prod WHERE CODIGO/, [PRODUTO]],
			[/SELECT COUNT\(\*\) total FROM teste_principal\.obs_prod/, [{ total: 1 }]],
			[/FROM teste_principal\.obs_prod o LEFT JOIN cad_vend/, [{ codigo: 5, data: '2026-11-08', hora: '10:00:00', usuario: 7, usuario_nome: 'Ana', observacao: 'Teste' }]],
		]);
		const res = resposta();
		await acoes.observacoes(req({ query: { registrar: '1' } }), res);
		expect(res.statusCode).toBe(200);
		expect(res.body).toMatchObject({ total: 1, limite: 255, pode_inserir: true, pode_excluir: false });
		expect(res.body.data[0]).toMatchObject({ codigo: 5, usuario_nome: 'Ana', data: '2026-11-08' });
		expect(sqls.find((s) => /obs_prod o LEFT JOIN/.test(s.sql)).sql).toMatch(/ORDER BY o\.DATA_CADASTRO DESC, o\.HORA_CADASTRO DESC/);
		expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '5', 'OBSERVAÇÕES DO PRODUTO - Cód.: 183');
		auditoria.logDesktop.mockReset();
		await acoes.observacoes(req(), resposta());
		expect(auditoria.logDesktop).not.toHaveBeenCalled();
	});

	test('produto inexistente responde 404', async () => {
		responder(publico, []);
		const res = resposta();
		await acoes.observacoes(req(), res);
		expect(res.statusCode).toBe(404);
	});
});

describe('POST /produto/:id/observacoes', () => {
	test('sem 009.28 responde 403 e não grava', async () => {
		helper.verificarPermissao.mockImplementation(async (c) => c !== '009.28');
		responder(publico, [[/FROM cad_prod WHERE CODIGO/, [PRODUTO]]]);
		const res = resposta();
		await acoes.incluirObservacao(req({ body: { observacao: 'x' } }), res);
		expect(res.statusCode).toBe(403);
		expect(sqls.some((s) => /INSERT/.test(s.sql))).toBe(false);
	});

	test('vazia responde 422', async () => {
		responder(publico, [[/FROM cad_prod WHERE CODIGO/, [PRODUTO]]]);
		const res = resposta();
		await acoes.incluirObservacao(req({ body: { observacao: ' ' } }), res);
		expect(res.statusCode).toBe(422);
	});

	test('grava com usuário, data e hora e registra a auditoria', async () => {
		responder(publico, [[/FROM cad_prod WHERE CODIGO/, [PRODUTO]], [/INSERT INTO teste_principal\.obs_prod/, [9, 1]]]);
		const res = resposta();
		await acoes.incluirObservacao(req({ body: { observacao: 'Cliente Pediu Cor Azul' } }), res);
		expect(res.statusCode).toBe(201);
		const ins = sqls.find((s) => /INSERT/.test(s.sql));
		expect(ins.repl).toMatchObject({ produto: 183, usuario: 7, texto: 'Cliente Pediu Cor Azul' });
		expect(ins.repl.data).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		expect(ins.repl.hora).toMatch(/^\d{2}:\d{2}:\d{2}$/);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'obs_prod', registroId: 183, acao: 'I' }));
	});
});

describe('DELETE /produto/:id/observacoes/:obs', () => {
	test('sem 009.29 responde 403', async () => {
		helper.verificarPermissao.mockImplementation(async (c) => c !== '009.29');
		const res = resposta();
		await acoes.excluirObservacao(req({ params: { id: '183', obs: '5' } }), res);
		expect(res.statusCode).toBe(403);
	});

	test('observação de outro produto responde 404 e não exclui', async () => {
		responder(publico, [[/FROM cad_prod WHERE CODIGO/, [PRODUTO]]]);
		const res = resposta();
		await acoes.excluirObservacao(req({ params: { id: '183', obs: '5' } }), res);
		expect(res.statusCode).toBe(404);
		expect(sqls.some((s) => /DELETE/.test(s.sql))).toBe(false);
	});

	test('exclui só do produto e registra o antes na auditoria', async () => {
		responder(publico, [
			[/FROM cad_prod WHERE CODIGO/, [PRODUTO]],
			[/FROM teste_principal\.obs_prod WHERE CODIGO = :obs AND PRODUTO/, [{ codigo: 5, observacao: 'Velha', data: '2026-11-01', hora: '08:00:00', usuario: 3 }]],
		]);
		const res = resposta();
		await acoes.excluirObservacao(req({ params: { id: '183', obs: '5' } }), res);
		expect(res.statusCode).toBe(200);
		expect(sqls.find((s) => /DELETE/.test(s.sql)).repl).toEqual({ obs: 5, produto: 183 });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'obs_prod', acao: 'E', antes: expect.objectContaining({ observacao: 'Velha' }) }));
	});
});

describe('GET /produto/:id/lotes (distribuição em lotes e séries)', () => {
	test('sem 009.23 responde 403', async () => {
		helper.verificarPermissao.mockImplementation(async (c) => c !== '009.23');
		const res = resposta();
		await acoes.lotes(req(), res);
		expect(res.statusCode).toBe(403);
		expect(res.body.message).toMatch(/Séries\/Lotes \(009\.23\)/);
	});

	test('produto sem controle: avisa e não consulta os lotes', async () => {
		responder(principal, [[/FROM teste_publico\.cad_prod/, [{ CODIGO: 1, DESCRICAO: 'Parafuso', CONTR_LOTE_SERIE: 'N' }]], [/parametros/, [{ c: 'L' }]]]);
		const res = resposta();
		await acoes.lotes(req({ params: { id: '1' } }), res);
		expect(res.body).toMatchObject({ controla: false, linhas: [], message: 'Este produto não controla lote/série.' });
		expect(sqls.some((s) => /lote_serie_setor/.test(s.sql))).toBe(false);
	});

	test('uma linha por lote e setor, só empresas liberadas, sem saldo zero, com vencido e total', async () => {
		responder(principal, [
			[/FROM teste_publico\.cad_prod/, [{ CODIGO: 183, DESCRICAO: 'Tinta', CONTR_LOTE_SERIE: 'S' }]],
			[/parametros/, [{ c: 'L' }]],
			[/lote_serie_setor/, [
				{ id: 1, lote: 'A1', serie: '', validade: '2000-01-01', setor: 2, setor_nome: 'Loja', filial: 1, unidade: 'GL', saldo: '3.5' },
				{ id: 1, lote: 'A1', serie: '', validade: '2000-01-01', setor: 3, setor_nome: 'Depósito', filial: 1, unidade: 'GL', saldo: '1.5' },
			]],
		]);
		const d = await lotes.distribuicao({ userId: 7 }, 183);
		const sql = sqls.find((s) => /lote_serie_setor/.test(s.sql)).sql;
		expect(sql).toMatch(/AND s\.FILIAL IN \(1\)/);
		expect(sql).toMatch(/GROUP BY ls\.CODIGO, lss\.SETOR HAVING saldo <> 0/);
		expect(sql).toMatch(/ORDER BY ls\.LOTE, ls\.SERIE, ls\.CODIGO/);
		expect(d.linhas).toHaveLength(2);
		expect(d.linhas[0]).toMatchObject({ lote: 'A1', setor: 2, saldo: 3.5, vencido: true });
		expect(d.total).toBe(5);
	});
});
