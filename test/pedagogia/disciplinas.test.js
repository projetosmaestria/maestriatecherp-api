/*
 * Pedagogia > Disciplinas (controllers/pedagogia/cadastros/disciplinas.js), sem banco: 403 da 1057, regras do
 * desktop (422 com a lista), aulas gravadas no lugar (o código liga a linha à aula), sigla sem diferenciar
 * maiúsculas e 409 tudo ou nada com a disciplina em uso.
 * Rodar: npx jest test/pedagogia/disciplinas
 */
const respostas = [];
const executadas = [];
const mockBanco = {
	query: jest.fn(async (sql, opcoes = {}) => {
		executadas.push(sql);
		for (const [padrao, valor] of respostas) {
			if (padrao.test(sql)) return typeof valor === 'function' ? valor(sql, opcoes) : valor;
		}
		if (opcoes.type === 'INSERT') return [10, 1];
		return opcoes.type === 'SELECT' ? [] : [[], 0];
	}),
	transaction: jest.fn(async (fn) => fn({})),
};
jest.mock('../../databases/sq_principal', () => mockBanco);
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'),
	banco: (n) => `teste_${n}`,
	prefixo: () => 'teste',
}));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => false),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => null), condicao: jest.fn(async () => '') }));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const cadastros = require('../../controllers/pedagogia/cadastros');
const { exigir, mensagem } = require('../../middlewares/permissao_pedagogia');

const resposta = () => {
	const res = {};
	res.status = jest.fn(() => res);
	res.json = jest.fn(() => res);
	return res;
};
const corpo = (res) => res.json.mock.calls[0][0];
const status = (res) => (res.status.mock.calls[0] || [200])[0];

beforeEach(() => {
	respostas.length = 0;
	executadas.length = 0;
	jest.clearAllMocks();
	filiais.permitidas.mockResolvedValue(null);
});

const c = () => cadastros.controlador('disciplinas');
const atual = (codigo = 5) => [{ codigo, descricao: 'Planilhas', sigla: 'PLA', valor_hora: 42, ativo: 'S' }];
const aulasGravadas = [
	{ codigo: 11, descricao: 'Fórmulas', duracao: '01:30', minutos: 90, prioridade: 1, qtd_conteudos: 3 },
	{ codigo: 12, descricao: 'Gráficos', duracao: '01:30', minutos: 90, prioridade: 2, qtd_conteudos: 0 },
];
const registro = () => {
	respostas.push([/WHERE d\.ID_DISCIPLINA = :codigo/, (sql, { replacements }) => atual(replacements.codigo)]);
	respostas.push([/FROM teste_pedagogico\.aula a WHERE a\.LIG_ID_DISCIPLINA = :codigo ORDER BY/, aulasGravadas]);
};

describe('permissão 1057', () => {
	test('sem a permissão: 403 com o caminho no grupo Disciplinas', async () => {
		const res = resposta();
		await exigir('1057.02')({ userId: 3 }, res, jest.fn());
		expect(status(res)).toBe(403);
		expect(corpo(res).message).toContain('Aba Pedagógico &gt; Disciplinas &gt; 1057 - Disciplinas &gt; Marcar Novo (1057.02)');
		expect(mensagem('1055.03')).toContain('Aba Pedagógico &gt; Cursos &gt; 1055 - Cursos &gt; Marcar Alterar (1055.03)');
	});
});

describe('disciplinas: regras do desktop', () => {
	test('sem descrição, sigla, aulas e com hora-aula acima de 999,99: 422 com todos os problemas', async () => {
		const res = resposta();
		await c().create({ body: { valor_hora: '1.000,00' } }, res);
		expect(status(res)).toBe(422);
		expect(corpo(res).erros).toEqual(expect.arrayContaining([
			'Informe a descrição da disciplina', 'Informe a sigla', 'Inclua ao menos uma aula', 'O valor da hora-aula deve ser de R$ 0,00 a R$ 999,99',
		]));
		expect(executadas.some((s) => /INSERT INTO/.test(s))).toBe(false);
	});

	test('aula sem nome, sem duração e acima de 99:59; sigla repetida sem diferenciar maiúsculas', async () => {
		respostas.push([/UPPER\(TRIM\(SIGLA\)\)/, [{ codigo: 8 }]]);
		const res = resposta();
		await c().create({ body: { descricao: 'Excel', sigla: 'pla', aulas: [{ descricao: '', duracao: '01:00' }, { descricao: 'Macros', duracao: '00:00' }, { descricao: 'Longa', duracao: '100:00' }] } }, res);
		expect(status(res)).toBe(422);
		expect(corpo(res).erros).toEqual(expect.arrayContaining([
			'Aula 1: informe o nome da aula',
			'Aula 2 (Macros): informe a duração (horas:minutos), maior que zero',
			'Aula 3 (Longa): a duração vai até 99:59',
			'A sigla informada já é usada em outra disciplina (código 8)',
		]));
	});

	test('inclusão grava a disciplina (texto como digitado, True, valor com vírgula) e as aulas na ordem, com auditoria', async () => {
		registro();
		const res = resposta();
		await c().create({ body: { descricao: 'Excel avançado', sigla: 'XlAv', valor_hora: '58,50', ativo: 'S', aulas: [{ codigo: 99, descricao: 'Procura', duracao: '02:00' }, { descricao: 'Macros', duracao: '90' }] } }, res);
		expect(status(res)).toBe(200);
		const insercao = mockBanco.query.mock.calls.find(([s]) => /INSERT INTO teste_pedagogico\.disciplina/.test(s));
		expect(insercao[1].replacements).toEqual(expect.objectContaining({ DESCRICAO: 'Excel avançado', SIGLA: 'XlAv', VALOR: 58.5, SITUACAO: 'True' }));
		const aulas = mockBanco.query.mock.calls.filter(([s]) => /INSERT INTO teste_pedagogico\.aula/.test(s)).map(([, o]) => o.replacements);
		// Na inclusão o código que vier (ex.: duplicação) é ignorado: toda aula é nova
		expect(aulas).toEqual([
			expect.objectContaining({ descricao: 'Procura', duracao: '02:00:00', prioridade: 1, id: 0 }),
			expect.objectContaining({ descricao: 'Macros', duracao: '01:30:00', prioridade: 2 }),
		]);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'disciplina', acao: 'I' }));
	});

	test('alteração grava as aulas no lugar: altera pelo código, inclui a nova e remove a que saiu (sem apagar todas)', async () => {
		registro();
		const res = resposta();
		await c().update({ params: { id: '5' }, body: { descricao: 'Planilhas', sigla: 'PLA', valor_hora: 45, aulas: [{ codigo: 11, descricao: 'Fórmulas e funções', duracao: '01:30' }, { descricao: 'Funções de data', duracao: '01:30' }] } }, res);
		expect(status(res)).toBe(200);
		const sqls = mockBanco.query.mock.calls.map(([s, o]) => [s, o && o.replacements]);
		const apagar = sqls.filter(([s]) => /DELETE FROM teste_pedagogico\.aula/.test(s));
		expect(apagar).toHaveLength(1);
		expect(apagar[0][1].sair).toEqual([12]);
		expect(sqls.find(([s]) => /UPDATE teste_pedagogico\.aula/.test(s))[1]).toEqual(expect.objectContaining({ id: 11, descricao: 'Fórmulas e funções', prioridade: 1 }));
		expect(sqls.find(([s]) => /INSERT INTO teste_pedagogico\.aula/.test(s))[1]).toEqual(expect.objectContaining({ descricao: 'Funções de data', prioridade: 2 }));
		expect(sqls.some(([s]) => /UPDATE teste_pedagogico\.disciplina SET .*`id_saxweb`/.test(s))).toBe(false); // sem o campo, o código do SAXWeb fica como está
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ acao: 'A', antes: expect.objectContaining({ valor_hora: 'R$ 42,00' }) }));
	});

	test('aula de outra disciplina na alteração: 422', async () => {
		registro();
		const res = resposta();
		await c().update({ params: { id: '5' }, body: { descricao: 'Planilhas', sigla: 'PLA', aulas: [{ codigo: 77, descricao: 'Outra', duracao: '01:00' }] } }, res);
		expect(status(res)).toBe(422);
		expect(corpo(res).erros).toContain('Aula 1: a aula de código 77 não é desta disciplina');
	});

	test('disciplina usada em curso não é excluída (409) e a outra também não', async () => {
		respostas.push([/WHERE d\.ID_DISCIPLINA = :codigo/, (sql, { replacements }) => [{ codigo: replacements.codigo, descricao: `Disciplina ${replacements.codigo}`, sigla: 'X', ativo: 'S' }]]);
		respostas.push([/FROM teste_pedagogico\.curso_disciplina WHERE LIG_ID_DISCIPLINA = :codigo/, (sql, { replacements }) => [{ qtd: replacements.codigo === 2 ? 2 : 0 }]]);
		const res = resposta();
		await c().delete({ params: { id: '1,2' } }, res);
		expect(status(res)).toBe(409);
		expect(corpo(res).bloqueados).toEqual([expect.stringContaining('Disciplina 2 (X) (código 2): 2 curso(s)')]);
		expect(executadas.some((s) => /^\s*DELETE/.test(s))).toBe(false);
	});

	test('sem uso: exclui (aulas e conteúdos saem pela chave em cascata)', async () => {
		respostas.push([/WHERE d\.ID_DISCIPLINA = :codigo/, (sql, { replacements }) => [{ codigo: replacements.codigo, descricao: 'Redação', sigla: 'RED', ativo: 'S' }]]);
		const res = resposta();
		await c().delete({ params: { id: '3' } }, res);
		expect(status(res)).toBe(200);
		expect(executadas.some((s) => /DELETE FROM teste_pedagogico\.disciplina WHERE ID_DISCIPLINA IN/.test(s))).toBe(true);
	});

	test('duração: HH:MM, HH:MM:SS e minutos', () => {
		const { minutosDe } = cadastros.DEFINICOES.disciplinas;
		expect(minutosDe('01:30')).toBe(90);
		expect(minutosDe('02:00:00')).toBe(120);
		expect(minutosDe('45')).toBe(45);
		expect(minutosDe('1:75')).toBeNull();
		expect(minutosDe('abc')).toBeNull();
	});
});
