/*
 * Pedagogia > Dashboard (controllers/pedagogia/painel.js), sem banco: blocos pela permissão da tela de origem, empresa
 * não liberada, filtros inválidos, contas (ocupação, vagas, frequência, médias, extra classe) e o link de BI.
 * Rodar: npx jest test/pedagogia/painel
 */
let respostas = [];
const mockBanco = {
	query: jest.fn(async (sql, opcoes = {}) => {
		for (const [padrao, valor] of respostas) {
			if (padrao.test(sql)) return typeof valor === 'function' ? valor(sql, opcoes) : valor;
		}
		return opcoes.type === 'SELECT' ? [] : [[], { affectedRows: 0 }];
	}),
	transaction: jest.fn(async (fn) => fn({})),
};
jest.mock('../../databases/sq_principal', () => mockBanco);
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'),
	banco: (n) => `teste_${n}`,
	prefixo: () => 'teste',
}));
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarPermissao: jest.fn(async () => true) }));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => null),
	condicao: jest.fn(async () => ''),
	liberada: jest.fn(async () => true),
}));

const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const { painel } = require('../../controllers/pedagogia/painel');

async function chamar(query = {}) {
	const res = {};
	res.status = jest.fn(() => res);
	res.json = jest.fn(() => res);
	await painel({ params: {}, query, body: {}, userId: 9 }, res);
	return { status: (res.status.mock.calls[0] || [200])[0], corpo: res.json.mock.calls[0][0] };
}
const consultas = (padrao) => mockBanco.query.mock.calls.filter(([sql]) => padrao.test(sql));
const TURMAS = /ORDER BY t\.DESCRICAO$/;
const turma = (codigo, extra) => ({ codigo, descricao: `Turma ${codigo}`, nome_curso: 'Curso', andamento: 'EM_ANDAMENTO', capacidade: 0, permitir_matricula: 'S', data_inicio: '2026-12-01', data_termino: '2027-03-01', termina_logo: 'N', alunos: 0, ...extra });

beforeEach(() => {
	respostas = [];
	mockBanco.query.mockClear();
	helper.verificarPermissao.mockImplementation(async () => true);
	filiais.liberada.mockImplementation(async () => true);
	filiais.condicao.mockImplementation(async () => '');
});

describe('Entrada', () => {
	test('empresa não liberada responde 404, sem consultar os números', async () => {
		filiais.liberada.mockImplementation(async () => false);
		expect((await chamar({ empresa: '2' })).status).toBe(404);
		expect(mockBanco.query).not.toHaveBeenCalled();
	});
	test.each([['empresa', 'a empresa'], ['curso', 'o curso'], ['professor', 'o professor']])('%s inválido responde 422', async (campo, rotulo) => {
		const r = await chamar({ [campo]: "1' OR 1" });
		expect(r.status).toBe(422);
		expect(r.corpo.message).toContain(rotulo);
	});
	test('base sem o módulo responde 503 com a explicação', async () => {
		respostas.push([TURMAS, () => { throw Object.assign(new Error('x'), { original: { code: 'ER_NO_SUCH_TABLE' } }); }]);
		const r = await chamar();
		expect(r.status).toBe(503);
		expect(r.corpo.message).toContain('Pedagogia');
	});
});

describe('Permissões e empresas', () => {
	test('bloco sem a permissão da tela de origem volta bloqueado, com o caminho, e não consulta', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '434.01');
		const { status, corpo } = await chamar();
		expect(status).toBe(200);
		expect(corpo.turmas).toMatchObject({ bloqueado: true, permissao: '434.01' });
		expect(corpo.turmas.mensagem).toContain('434.01');
		expect(corpo.chamadas.bloqueado).toBeUndefined();
		expect(consultas(TURMAS)).toHaveLength(0);
	});
	test('sem nenhuma permissão, as listas dos filtros voltam vazias', async () => {
		helper.verificarPermissao.mockImplementation(async () => false);
		const { corpo } = await chamar({ opcoes: '1' });
		['turmas', 'chamadas', 'avaliacoes', 'extra'].forEach((b) => expect(corpo[b].bloqueado).toBe(true));
		expect(corpo.opcoes).toEqual({ cursos: [], professores: [] });
	});
	test('empresas liberadas entram em toda consulta de turma e de aula', async () => {
		filiais.condicao.mockImplementation(async () => ' AND FILIAIS_DO_USUARIO');
		await chamar({ opcoes: '1' });
		const deMovimento = consultas(/(JOIN|FROM) teste_pedagogico\.turma t /);
		expect(deMovimento.length).toBeGreaterThan(10);
		deMovimento.forEach(([sql]) => expect(sql).toContain('FILIAIS_DO_USUARIO'));
	});
	test('extra classe: só as atividades das empresas liberadas', async () => {
		filiais.permitidas.mockImplementationOnce(async () => [2, 3]);
		await chamar();
		expect(consultas(/FROM teste_pedagogico\.extra_classe x/)[0][0]).toContain('rs.LIG_ID_EMPRESA IN (2,3)');
	});
	test('os filtros vão como parâmetro', async () => {
		await chamar({ empresa: '1', curso: '15', professor: '4' });
		const [sql, op] = consultas(TURMAS)[0];
		expect(sql).toContain('t.LIG_ID_CURSO = :curso');
		expect(sql).toContain('fh.LIG_ID_PROFESSOR = :professor');
		expect(op.replacements).toMatchObject({ empresa: 1, curso: 15, professor: 4 });
	});
});

describe('Contas', () => {
	test('ocupação só com capacidade informada; vagas só onde permite matrícula e nunca negativas', async () => {
		respostas.push([TURMAS, [
			turma(1, { capacidade: 10, alunos: 5 }), turma(2, { alunos: 30 }), turma(3, { capacidade: 4, alunos: 6, termina_logo: 'S', data_termino: '2026-12-28' }),
			turma(4, { capacidade: 20, andamento: 'A_INICIAR', data_inicio: '2027-02-01' }), turma(5, { capacidade: 8, andamento: 'A_INICIAR', permitir_matricula: 'N' }),
		]]);
		const { turmas } = (await chamar()).corpo;
		expect(turmas).toMatchObject({ em_andamento: 3, a_iniciar: 2, ocupacao: { percentual: 78.6, alunos: 11, capacidade: 14, turmas: 2, sem_capacidade: 1 } });
		expect(turmas.com_vagas).toMatchObject({ total: 2, vagas: 25 });
		expect(turmas.com_vagas.itens.map((t) => t.codigo)).toEqual([1, 4]);
		expect(turmas.terminando.itens.map((t) => t.codigo)).toEqual([3]);
		expect(turmas.ocupacao_turmas.map((t) => t.codigo)).toEqual([3, 1]);
	});
	test('aluno ativo é o contrato, contado uma vez', async () => {
		respostas.push([/COUNT\(DISTINCT ct\.LIG_ID_CONTRATO\)/, [{ codigo: 5, nome: 'Frequentando', cor: 1, quantidade: 10 }, { codigo: null, nome: '', cor: null, quantidade: 2 }]]);
		const { turmas } = (await chamar()).corpo;
		expect(turmas.alunos).toBe(12);
		expect(turmas.contratos_status[1].nome).toBe('Sem status');
	});
	test('frequência = presenças sobre presenças e faltas; justificada não conta; sem chamada fica sem base', async () => {
		respostas.push([/GROUP BY semana/, [{ semana: '2026-12-14', presencas: 0, faltas: 0, justificadas: 2 }]]);
		respostas.push([/^SELECT SUM\(/, (sql, op) => [op.replacements.ini === '2026-12-01' ? { presencas: 47, faltas: 11, justificadas: 1 } : { presencas: null, faltas: null, justificadas: null }]]);
		const { chamadas } = (await chamar({ periodo: 'personalizado', data_inicial: '2026-12-01', data_final: '2026-12-22' })).corpo;
		expect(chamadas.no_periodo.frequencia).toEqual({ valor: 81, anterior: null });
		expect(chamadas.no_periodo.justificadas.valor).toBe(1);
		expect(chamadas.semanas[0].frequencia).toBeNull();
	});
	test('extra classe: aulas encerradas não somam matrículas nem vagas', async () => {
		respostas.push([/FROM teste_pedagogico\.extra_classe x/, [
			{ codigo: 1, capacidade: 12, a_iniciar: 0, encerrada: 0, matriculas: 6 }, { codigo: 2, capacidade: 3, a_iniciar: 1, encerrada: 0, matriculas: 3 },
			{ codigo: 3, capacidade: 9, a_iniciar: 0, encerrada: 1, matriculas: 5 }, { codigo: 4, capacidade: 0, a_iniciar: null, encerrada: null, matriculas: 1 },
		]]);
		expect((await chamar()).corpo.extra).toEqual({ em_andamento: 1, a_iniciar: 1, aulas_encerradas: 1, sem_aulas: 1, matriculas: 10, vagas: 6, com_vagas: 1 });
	});
});

describe('Link de BI', () => {
	test.each([['https://bi.exemplo.com.br/p', 'https://bi.exemplo.com.br/p'], ['', null], ['javascript:alert(1)', null], ['https://a b', null]])('%s', async (url, esperado) => {
		respostas.push([/URL_BI_MENU_PEDAGOGICO/, [{ url }]]);
		expect((await chamar()).corpo.bi).toBe(esperado);
		expect(consultas(/URL_BI_MENU_PEDAGOGICO/)[0][1].replacements).toEqual({ usuario: 9 });
	});
});
