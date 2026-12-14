/*
 * CRM e BI > Cadastros > Estratégias (controllers/crm/estrategia.js, 194) e Configurações > Status de oportunidades
 * (controllers/crm/status_oportunidade.js, 1049), sem banco: o sq_principal responde por um roteador de SQL.
 * Cobre permissões (194.02/.03/.04/.05 e 1049.02/.03/.04), validação (422 com todos os problemas), duplicidade sem
 * diferenciar maiúsculas, fase em uso que não pode sair (409), exclusão tudo ou nada (409), empresa não liberada
 * (404/422) e auditoria.
 * Rodar: npx jest test/crm/estrategia.test.js
 */

const mockGravacoes = [];
let mockRotas = [];
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async (sql, opcoes = {}) => {
		const r = mockRotas.find(([padrao]) => padrao.test(sql));
		if (!/^\s*SELECT/i.test(sql)) {
			mockGravacoes.push({ sql, repl: opcoes.replacements || {} });
			return opcoes.type === 'INSERT' ? [99, 1] : [[], 1];
		}
		if (!r) return [];
		return typeof r[1] === 'function' ? r[1](opcoes.replacements || {}, sql) : r[1];
	}),
	transaction: jest.fn(async (fn) => fn({})),
	escape: (v) => `'${v}'`,
}));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true),
	verificarDecodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => n, prefixo: () => 'teste' }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => [1]),
	liberada: jest.fn(async (req, filial) => Number(filial) === 1),
	condicao: jest.fn(async () => ' AND e.LIG_ID_EMPRESA IN (1)'),
	where: jest.fn(async () => ({})),
}));
jest.mock('../../utils/usos', () => ({ emUso: jest.fn(async () => []), referenciaBloqueada: () => null }));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const { emUso } = require('../../utils/usos');
const estrategia = require('../../controllers/crm/estrategia');
const status = require('../../controllers/crm/status_oportunidade');

const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (j) => { res.corpo = j; return res; };
	return res;
};
const pedir = async (fn, req = {}) => {
	const res = resposta();
	await fn({ userId: 3, query: {}, params: {}, body: {}, headers: {}, ...req }, res);
	return res;
};
const negar = (codigo) => helper.verificarPermissao.mockImplementation(async (c) => c !== codigo);
const gravou = (padrao) => mockGravacoes.filter((g) => padrao.test(g.sql));

// Estratégia 5 (empresa 1) com duas fases: 34 sem uso e 35 com uma oportunidade parada
const ESTRATEGIAS = { 5: { codigo: 5, descricao: 'Venda consultiva', ativo: 'S', empresa: 1, empresa_nome: 'Empresa Exemplo' } };
const FASES = [
	{ fase: 34, prioridade: 1, descricao: 'Primeiro contato', cor: 0, ativo: 'S', encerra: 'N', oportunidades: 0, leads: 0 },
	{ fase: 35, prioridade: 2, descricao: 'Proposta', cor: 0, ativo: 'S', encerra: 'N', oportunidades: 1, leads: 0 },
];
// Status do cadastro: 34, 35 e 36 são fases; 40 não é fase; 37 é fase inativa
const CAD_STATUS = [
	{ codigo: 34, descricao: 'Primeiro contato', fase: 'S', ativo: 'S' },
	{ codigo: 35, descricao: 'Proposta', fase: 'S', ativo: 'S' },
	{ codigo: 36, descricao: 'Fechamento', fase: 'S', ativo: 'S' },
	{ codigo: 37, descricao: 'Antiga', fase: 'S', ativo: 'N' },
	{ codigo: 40, descricao: 'Lead novo', fase: 'N', ativo: 'S' },
];
let repetida = null;

beforeEach(() => {
	jest.clearAllMocks();
	mockGravacoes.length = 0;
	repetida = null;
	helper.verificarPermissao.mockImplementation(async () => true);
	emUso.mockImplementation(async () => []);
	mockRotas = [
		[/f\.LIG_ID_FASE fase, f\.PRIORIDADE prioridade/, (r) => (Number(r.id) === 5 ? FASES : [])],
		[/FROM principal\.crm_estrategia e LEFT JOIN/, (r) => (ESTRATEGIAS[r.id] ? [{ ...ESTRATEGIAS[r.id] }] : [])],
		[/FROM publico\.cad_status WHERE CODIGO IN/, (r) => CAD_STATUS.filter((s) => r.lista.includes(s.codigo))],
		[/SELECT FILIAL FROM principal\.empresas/, (r) => [{ FILIAL: r.empresa }]],
		[/UPPER\(TRIM\(DESCRICAO\)\) = UPPER\(:descricao\)/, () => (repetida ? [{ id: repetida }] : [])],
		[/SELECT ID_REGISTRO registro/, (r) => (Number(r.id) === 5 ? FASES : []).map((f, i) => ({ registro: i + 1, fase: f.fase }))],
	];
});

describe('estratégias: permissões', () => {
	test.each([
		['criar', '194.02', () => pedir(estrategia.create, { body: { descricao: 'Nova', empresa: 1, fases: [34] } })],
		['alterar', '194.03', () => pedir(estrategia.update, { params: { id: 5 }, body: { descricao: 'Outra' } })],
		['excluir', '194.04', () => pedir(estrategia.delete, { params: { id: '5' } })],
	])('sem a permissão de %s: 403 com o caminho e nada gravado', async (_, codigo, chamar) => {
		negar(codigo);
		const res = await chamar();
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain(codigo);
		expect(mockGravacoes).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('inativar exige a 194.05 além da 194.03', async () => {
		negar('194.05');
		const res = await pedir(estrategia.update, { params: { id: 5 }, body: { ativo: 'N' } });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('194.05');
		expect(mockGravacoes).toHaveLength(0);
	});

	test('alterar só a descrição não pede a 194.05', async () => {
		negar('194.05');
		const res = await pedir(estrategia.update, { params: { id: 5 }, body: { descricao: 'Venda consultiva B2B' } });
		expect(res.statusCode).toBe(200);
	});
});

describe('estratégias: validação', () => {
	test('422 lista todos os problemas: sem descrição, empresa não liberada e sem fases', async () => {
		const res = await pedir(estrategia.create, { body: { descricao: ' ', empresa: 2, fases: [] } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(['Informe a descrição.', 'A empresa 2 não está liberada para você.', 'Inclua pelo menos uma fase.']);
		expect(mockGravacoes).toHaveLength(0);
	});

	test('fase repetida, que não é do CRM ou inativa é recusada', async () => {
		let res = await pedir(estrategia.create, { body: { descricao: 'X', empresa: 1, fases: [34, 34] } });
		expect(res.corpo.erros).toContain('A mesma fase aparece mais de uma vez.');
		res = await pedir(estrategia.create, { body: { descricao: 'X', empresa: 1, fases: [34, 40, 37, 99] } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual([
			'O status "Lead novo" não está marcado como "CRM: fase" no cadastro de Status.',
			'O status "Antiga" está inativo.',
			'O status 99 não existe no cadastro de Status.',
		]);
	});

	test('descrição repetida na empresa (sem diferenciar maiúsculas): 422', async () => {
		repetida = 5;
		const res = await pedir(estrategia.create, { body: { descricao: 'VENDA CONSULTIVA', empresa: 1, fases: [34] } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toContain('código 5');
	});
});

describe('estratégias: gravação', () => {
	test('cadastra com as fases na ordem e registra a auditoria', async () => {
		ESTRATEGIAS[99] = { codigo: 99, descricao: 'Nova', ativo: 'S', empresa: 1 };
		const res = await pedir(estrategia.create, { body: { descricao: 'Nova', empresa: 1, fases: [36, 34] } });
		expect(res.statusCode).toBe(201);
		const fases = gravou(/INSERT INTO principal\.crm_estrategia_fase/).map((g) => [g.repl.fase, g.repl.prioridade]);
		expect(fases).toEqual([[36, 1], [34, 2]]);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'crm_estrategia', acao: 'I', registroId: 99, rotulos: expect.any(Object) }));
		delete ESTRATEGIAS[99];
	});

	test('reordenar as fases atualiza a prioridade sem apagar nenhuma', async () => {
		const res = await pedir(estrategia.update, { params: { id: 5 }, body: { fases: [35, 34] } });
		expect(res.statusCode).toBe(200);
		expect(gravou(/DELETE FROM principal\.crm_estrategia_fase/)).toHaveLength(0);
		expect(gravou(/SET PRIORIDADE/).map((g) => [g.repl.registro, g.repl.prioridade])).toEqual([[2, 1], [1, 2]]);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ acao: 'A', antes: expect.any(Object), depois: expect.any(Object) }));
	});

	test('retirar a fase com oportunidade parada nela: 409 e nada gravado', async () => {
		const res = await pedir(estrategia.update, { params: { id: 5 }, body: { fases: [34] } });
		expect(res.statusCode).toBe(409);
		expect(res.corpo.erros).toEqual(['Proposta: 1 oportunidade(s)']);
		expect(mockGravacoes).toHaveLength(0);
	});

	test('estratégia de empresa não liberada (ou inexistente): 404 ao ler, alterar e excluir', async () => {
		expect((await pedir(estrategia.read, { params: { id: 20 } })).statusCode).toBe(404);
		expect((await pedir(estrategia.update, { params: { id: 20 }, body: { descricao: 'X' } })).statusCode).toBe(404);
		expect((await pedir(estrategia.delete, { params: { id: '20' } })).statusCode).toBe(404);
		expect(filiais.condicao).toHaveBeenCalledWith(expect.anything(), 'e.LIG_ID_EMPRESA');
		expect(mockGravacoes).toHaveLength(0);
	});
});

describe('estratégias: exclusão', () => {
	test('em uso: 409 dizendo o que usa e nenhuma excluída', async () => {
		ESTRATEGIAS[6] = { codigo: 6, descricao: 'Sem uso', ativo: 'S', empresa: 1 };
		emUso.mockImplementation(async (usos, { codigo }) => (codigo === 5 ? ['5 oportunidade(s)'] : []));
		const res = await pedir(estrategia.delete, { params: { id: '5,6' } });
		expect(res.statusCode).toBe(409);
		expect(res.corpo.erros).toEqual(['5 - Venda consultiva: 5 oportunidade(s)']);
		expect(mockGravacoes).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
		delete ESTRATEGIAS[6];
	});

	test('sem uso: apaga as fases e a estratégia e registra a exclusão', async () => {
		const res = await pedir(estrategia.delete, { params: { id: '5' } });
		expect(res.statusCode).toBe(200);
		expect(gravou(/DELETE FROM principal\.crm_estrategia_fase/)).toHaveLength(1);
		expect(gravou(/DELETE FROM principal\.crm_estrategia WHERE/)).toHaveLength(1);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'crm_estrategia', acao: 'E', registroId: 5 }));
	});
});

describe('status de oportunidades', () => {
	const STATUS = { 8: { codigo: 8, descricao: 'Ganha', cor: 0x60AE27, encerrado: 'S', padrao_encerramento: 'S', oportunidades: 1 } };
	let nomeRepetido = null;
	let corRepetida = null;
	beforeEach(() => {
		nomeRepetido = null;
		corRepetida = null;
		mockRotas = [
			[/FROM principal\.status_oportunidade_crm s WHERE s\.ID = :id/, (r) => (STATUS[r.id] ? [{ ...STATUS[r.id] }] : [])],
			[/UPPER\(TRIM\(NOME_EXTERNO\)\) = UPPER\(:nome\)/, () => (nomeRepetido ? [{ id: nomeRepetido }] : [])],
			[/WHERE COR = :cor/, () => (corRepetida ? [{ id: corRepetida, nome: 'Ganha' }] : [])],
		];
	});

	test.each([
		['criar', '1049.02', () => pedir(status.create, { body: { descricao: 'Nova', cor: '#112233', encerrado: 'N' } })],
		['alterar', '1049.03', () => pedir(status.update, { params: { id: 8 }, body: { descricao: 'Vendida' } })],
		['excluir', '1049.04', () => pedir(status.delete, { params: { id: '8' } })],
	])('sem a permissão de %s: 403 com o caminho e nada gravado', async (_, codigo, chamar) => {
		negar(codigo);
		const res = await chamar();
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain(codigo);
		expect(mockGravacoes).toHaveLength(0);
	});

	test('422 com nome repetido (sem diferenciar maiúsculas) e cor já usada, juntos', async () => {
		nomeRepetido = 8;
		corRepetida = 8;
		const res = await pedir(status.create, { body: { descricao: 'GANHA', cor: '#27ae60', encerrado: 'S' } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toHaveLength(2);
		expect(mockGravacoes).toHaveLength(0);
	});

	test('cadastra com a cor no formato do desktop (TColor) e registra a auditoria', async () => {
		STATUS[99] = { codigo: 99, descricao: 'Perdida', cor: 0x2B39C0, encerrado: 'S' };
		const res = await pedir(status.create, { body: { descricao: 'Perdida', cor: '#c0392b', encerrado: 'S' } });
		expect(res.statusCode).toBe(201);
		const [insert] = gravou(/INSERT INTO principal\.status_oportunidade_crm/);
		expect(insert.repl).toEqual({ NOME_EXTERNO: 'Perdida', COR: 0x2B39C0, SITUACAO_INTERNA: 1 });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'status_oportunidade_crm', acao: 'I', registroId: 99 }));
		delete STATUS[99];
	});

	test('em uso por oportunidades ou parâmetros: 409 e nenhum excluído', async () => {
		emUso.mockImplementation(async () => ['1 oportunidade(s)']);
		const res = await pedir(status.delete, { params: { id: '8' } });
		expect(res.statusCode).toBe(409);
		expect(mockGravacoes).toHaveLength(0);
	});

	test('inexistente: 404', async () => {
		expect((await pedir(status.read, { params: { id: 77 } })).statusCode).toBe(404);
	});
});
