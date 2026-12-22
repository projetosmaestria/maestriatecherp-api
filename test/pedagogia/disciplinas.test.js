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
const { compilar } = require('../../utils/filtro_avancado');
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

describe('conteúdos programáticos das aulas', () => {
	const conteudos = [
		{ codigo: 101, aula: 11, descricao: 'Operadores', pautas: 2 },
		{ codigo: 102, aula: 11, descricao: 'SOMA e SE', pautas: 0 },
		{ codigo: 103, aula: 12, descricao: 'Pizza', pautas: 0 },
	];
	const comConteudos = (lista = conteudos) => {
		respostas.push([/FROM teste_pedagogico\.aula_conteudo c JOIN/, lista]);
		respostas.push([/SELECT LAST_INSERT_ID\(\)/, [{ id: 50 }]]);
		registro();
	};
	const base = { descricao: 'Planilhas', sigla: 'PLA' };
	const alterar = async (aulas) => {
		const res = resposta();
		await c().update({ params: { id: '5' }, body: { ...base, aulas } }, res);
		return res;
	};
	const comandos = (padrao) => mockBanco.query.mock.calls.filter(([s]) => padrao.test(s)).map(([, o]) => o.replacements);
	const formulas = (extra) => ({ codigo: 11, descricao: 'Fórmulas', duracao: '01:30', ...extra });
	const graficos = { codigo: 12, descricao: 'Gráficos', duracao: '01:30' };

	test('leitura: conteúdos por aula, na ordem, com a quantidade de pautas', async () => {
		comConteudos();
		const res = resposta();
		await c().read({ params: { id: '5' } }, res);
		const [a, b] = corpo(res).aulas;
		expect(a.qtd_conteudos).toBe(2);
		expect(a.conteudos[0]).toEqual({ codigo: 101, descricao: 'Operadores', prioridade: 1, pautas: 2 });
		expect(b.conteudos.map((x) => x.descricao)).toEqual(['Pizza']);
	});

	test('grava no lugar: altera pelo código, inclui o novo, remove o que saiu e guarda a ordem', async () => {
		comConteudos();
		const res = await alterar([formulas({ conteudos: [{ descricao: 'Referências' }, { codigo: 101, descricao: 'Operadores básicos' }] }), graficos]);
		expect(status(res)).toBe(200);
		expect(comandos(/DELETE FROM teste_pedagogico\.aula_conteudo/)).toEqual([{ aula: 11, sair: [102] }]);
		expect(comandos(/UPDATE teste_pedagogico\.aula_conteudo/)).toEqual([{ aula: 11, id: 101, descricao: 'Operadores básicos', prioridade: 2 }]);
		expect(comandos(/INSERT INTO teste_pedagogico\.aula_conteudo/)).toEqual([expect.objectContaining({ aula: 11, descricao: 'Referências', prioridade: 1 })]);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ antes: expect.objectContaining({ conteudos: 'Fórmulas: Operadores; SOMA e SE | Gráficos: Pizza' }) }));
	});

	test('aula sem o campo conteudos ou diferencial mantém o que está gravado', async () => {
		comConteudos();
		expect(status(await alterar([formulas(), graficos]))).toBe(200);
		expect(executadas.some((s) => /(INSERT INTO|UPDATE|DELETE FROM) teste_pedagogico\.aula_conteudo/.test(s))).toBe(false);
		expect(executadas.some((s) => /DIFERENCIAL_AULA = /.test(s))).toBe(false);
	});

	test('conteúdo já dado em pauta não sai (422 com a quantidade), nem a aula dele', async () => {
		comConteudos();
		const res = await alterar([formulas({ conteudos: [{ codigo: 102, descricao: 'SOMA e SE' }] }), graficos]);
		expect(status(res)).toBe(422);
		expect(corpo(res).erros).toEqual(['Aula 1 (Fórmulas): o conteúdo Operadores não pode ser retirado, porque já foi dado em 2 pautas de chamada']);
		const res2 = await alterar([graficos]);
		expect(status(res2)).toBe(422);
		expect(corpo(res2).erros).toEqual(['A aula Fórmulas não pode ser retirada: o conteúdo Operadores já foi dado em 2 pautas de chamada']);
		expect(executadas.some((s) => /^\s*DELETE/.test(s))).toBe(false);
	});

	test('vazio, longo, repetido sem diferenciar maiúsculas e código de outra aula: 422 com todos', async () => {
		comConteudos();
		const res = await alterar([formulas({ conteudos: [{ codigo: 101, descricao: 'Operadores' }, 'operadores', { descricao: ' ' }, { descricao: 'x'.repeat(101) }, { codigo: 103, descricao: 'Pizza' }] }), graficos]);
		expect(corpo(res).erros).toEqual([
			'Aula 1 (Fórmulas): o conteúdo operadores está repetido',
			'Aula 1 (Fórmulas), conteúdo 3: informe o conteúdo',
			'Aula 1 (Fórmulas), conteúdo 4: o texto deve ter até 100 caracteres',
			'Aula 1 (Fórmulas), conteúdo 5: o código 103 não é desta aula',
		]);
	});

	test('inclusão: conteúdos e diferencial vão para a aula nova, sem aproveitar códigos (duplicar)', async () => {
		comConteudos();
		const res = resposta();
		await c().create({ body: { ...base, aulas: [{ descricao: 'Fórmulas', duracao: '01:30', diferencial: 'Laboratório', conteudos: [{ codigo: 101, descricao: 'Operadores' }] }] } }, res);
		expect(status(res)).toBe(200);
		expect(comandos(/INSERT INTO teste_pedagogico\.aula_conteudo/)).toEqual([expect.objectContaining({ aula: 50, id: 0, descricao: 'Operadores' })]);
		expect(comandos(/SET DIFERENCIAL_AULA/)).toEqual([{ aula: 50, diferencial: 'Laboratório' }]);
	});

	test('conteúdo usado em pauta com a tela aberta: a chave recusa e a resposta é 422', async () => {
		comConteudos();
		respostas.unshift([/DELETE FROM teste_pedagogico\.aula_conteudo/, () => { throw Object.assign(new Error('fk'), { original: { code: 'ER_ROW_IS_REFERENCED_2' } }); }]);
		const res = await alterar([formulas({ conteudos: [{ codigo: 101, descricao: 'Operadores' }] }), graficos]);
		expect(status(res)).toBe(422);
		expect(corpo(res).message).toContain('acabou de ser usado em uma pauta');
	});

	test('filtro por nome de conteúdo procura em cada um; "não contém" é nenhum deles', () => {
		const campos = cadastros.DEFINICOES.disciplinas.campos();
		const sql = (operador) => {
			const r = compilar({ op: 'E', itens: [{ campo: 'conteudo', operador, valor: 'soma' }] }, campos);
			return JSON.stringify(r);
		};
		expect(sql('contem')).toMatch(/EXISTS \(SELECT 1 .*xc\.DESCRICAO LIKE/);
		expect(sql('contem')).not.toContain('NOT EXISTS');
		expect(sql('nao_contem')).toMatch(/NOT EXISTS \(SELECT 1/);
	});
});
