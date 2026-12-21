/*
 * Pedagogia > Cursos (controllers/pedagogia/cadastros: cursos, pacotes, sub-pacotes), sem banco: mensagem do 403
 * (1055/1056), regras do curso do desktop (422 com a lista), registro 0 escondido, unicidade sem diferenciar
 * maiúsculas, 409 tudo ou nada com o registro em uso e auditoria na inclusão.
 * Rodar: npx jest test/pedagogia/cursos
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

describe('permissões 1055 e 1056', () => {
	test('sem a permissão: 403 com o caminho de liberação', async () => {
		const res = resposta();
		const next = jest.fn();
		await exigir('1056.02')({ userId: 3 }, res, next);
		expect(next).not.toHaveBeenCalled();
		expect(status(res)).toBe(403);
		expect(corpo(res).permissao).toBe('1056.02');
		expect(corpo(res).message).toContain('Aba Pedagógico &gt; Cursos &gt; 1056 - Pacotes e sub-pacotes &gt; Marcar Novo (1056.02)');
	});

	test('com a permissão (ou supervisor): segue', async () => {
		helper.verificarPermissao.mockResolvedValueOnce(true);
		const next = jest.fn();
		await exigir('1055.04')({ userId: 1 }, resposta(), next);
		expect(next).toHaveBeenCalled();
		expect(mensagem('1055.03')).toContain('1055 - Cursos &gt; Marcar Alterar (1055.03)');
	});
});

describe('pacotes', () => {
	const c = () => cadastros.controlador('pacotes');

	test('o registro 0 "INDEFINIDO" do desktop não é lido nem alterado (404)', async () => {
		const res = resposta();
		await c().read({ params: { id: '0' } }, res);
		expect(status(res)).toBe(404);
		expect(executadas).toHaveLength(0);
	});

	test('a listagem esconde o registro 0', async () => {
		respostas.push([/COUNT\(\*\) total/, [{ total: 0 }]]);
		await c().index({ query: {} }, resposta());
		expect(executadas.join('\n')).toMatch(/p\.ID_PACOTE <> 0/);
	});

	test('descrição vazia e repetida (sem diferenciar maiúsculas): 422 sem gravar', async () => {
		let res = resposta();
		await c().create({ body: { descricao: '  ' } }, res);
		expect(status(res)).toBe(422);
		expect(corpo(res).erros).toEqual(expect.arrayContaining([expect.stringMatching(/descrição/i)]));

		respostas.push([/UPPER\(TRIM\(DESCRICAO\)\)/, [{ codigo: 4 }]]);
		res = resposta();
		await c().create({ body: { descricao: 'informática essencial' } }, res);
		expect(status(res)).toBe(422);
		expect(executadas.some((s) => /INSERT INTO/.test(s))).toBe(false);
	});

	test('inclusão grava e registra a auditoria', async () => {
		respostas.push([/FROM teste_pedagogico\.pacote p\s+WHERE p\.ID_PACOTE = :codigo|WHERE p\.ID_PACOTE = :codigo/, [{ codigo: 10, descricao: 'Novo pacote', ativo: 'S' }]]);
		const res = resposta();
		await c().create({ body: { descricao: 'Novo pacote', ativo: 'S' } }, res);
		expect(status(res)).toBe(200);
		expect(executadas.some((s) => /INSERT INTO teste_pedagogico\.pacote/.test(s))).toBe(true);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'pacote', acao: 'I', registroId: 10 }));
	});

	test('exclusão tudo ou nada: um selecionado em uso bloqueia todos (409) e nada é apagado', async () => {
		respostas.push([/WHERE p\.ID_PACOTE = :codigo/, (sql, { replacements }) => [{ codigo: replacements.codigo, descricao: `Pacote ${replacements.codigo}`, ativo: 'S' }]]);
		respostas.push([/curso_pacote/, (sql, { replacements }) => [{ qtd: replacements.codigo === 2 ? 3 : 0 }]]);
		const res = resposta();
		await c().delete({ params: { id: '1,2' } }, res);
		expect(status(res)).toBe(409);
		expect(corpo(res).bloqueados).toEqual([expect.stringContaining('Pacote 2 (código 2): 3')]);
		expect(executadas.some((s) => /^\s*DELETE/.test(s))).toBe(false);
	});
});

describe('cursos: regras do desktop', () => {
	const c = () => cadastros.controlador('cursos');
	const base = { descricao: 'Curso teste', sigla: 'CT', idade_minima: 10, categoria: 7 };

	test('campos obrigatórios e listas vazias: 422 com todos os problemas', async () => {
		const res = resposta();
		await c().create({ body: { formato: 'MODULAR' } }, res);
		expect(status(res)).toBe(422);
		expect(corpo(res).erros).toEqual(expect.arrayContaining([
			'Informe a idade mínima', 'Escolha a categoria', 'Inclua ao menos um pacote (curso modular)', 'Inclua ao menos uma disciplina',
		]));
	});

	test('categoria que não é status de curso, média acima de 10, frequência acima de 100 e duas condições padrão', async () => {
		respostas.push([/cad_status WHERE CODIGO/, [{ m: 'False' }]]);
		respostas.push([/disciplina WHERE ID_DISCIPLINA IN/, [{ id: 1, d: 'Planilhas' }]]);
		respostas.push([/tipo_condicao_parcela_orcamento WHERE ID IN/, [{ id: 1, d: 'Mensal' }, { id: 2, d: 'À vista' }]]);
		const res = resposta();
		await c().create({ body: {
			...base, formato: 'REGULAR',
			disciplinas: [{ disciplina: 1, media: 11, frequencia: 120 }],
			condicoes: [{ tipo_condicao: 1, valor: 10, padrao: 'S' }, { tipo_condicao: 2, valor: 5, padrao: 'S' }],
		} }, res);
		expect(corpo(res).erros).toEqual(expect.arrayContaining([
			expect.stringMatching(/não é um status de curso/),
			'Média da disciplina Planilhas: informe um valor de 0 a 10',
			'Frequência da disciplina Planilhas: informe um percentual de 0 a 100',
			'Marque só uma condição de parcelamento como padrão',
		]));
	});

	test('desconto zero, condição repetida e disciplina repetida', async () => {
		respostas.push([/cad_status WHERE CODIGO/, [{ m: 'True' }]]);
		respostas.push([/disciplina WHERE ID_DISCIPLINA IN/, [{ id: 1, d: 'Planilhas' }]]);
		respostas.push([/tipo_condicao_parcela_orcamento WHERE ID IN/, [{ id: 1, d: 'Mensal' }]]);
		const res = resposta();
		await c().create({ body: {
			...base, formato: 'REGULAR',
			disciplinas: [{ disciplina: 1, media: 7, frequencia: 75 }, { disciplina: 1, media: 7, frequencia: 75 }],
			condicoes: [{ tipo_condicao: 1, valor: 0 }, { tipo_condicao: 1, valor: 5 }],
		} }, res);
		expect(corpo(res).erros).toEqual(expect.arrayContaining([
			'Disciplina repetida na lista: Planilhas',
			'Desconto da condição Mensal: informe um valor maior que zero',
			'Tipo de condição repetido: Mensal',
		]));
	});

	test('modular: pacote inteiro e por sub-pacote ao mesmo tempo, e pacote sem disciplina', async () => {
		respostas.push([/cad_status WHERE CODIGO/, [{ m: 'True' }]]);
		respostas.push([/FROM teste_pedagogico\.pacote_sub s?\s*WHERE ID_PACOTE_SUB IN|pacote_sub WHERE ID_PACOTE_SUB IN/, [{ id: 5, pacote: 1, d: 'Módulo 1', ativo: 'S' }]]);
		respostas.push([/pacote WHERE ID_PACOTE IN/, [{ id: 1, d: 'Informática', ativo: 'S' }, { id: 2, d: 'Design', ativo: 'S' }]]);
		respostas.push([/disciplina WHERE ID_DISCIPLINA IN/, [{ id: 1, d: 'Planilhas' }]]);
		respostas.push([/SELECT DESCRICAO d FROM teste_pedagogico\.pacote WHERE/, [{ d: 'Design' }]]);
		const res = resposta();
		await c().create({ body: {
			...base, formato: 'MODULAR', tipo_avaliacao: 'POR PACOTE',
			pacotes: [{ pacote: 1, sub_pacote: 0 }, { pacote: 1, sub_pacote: 5 }, { pacote: 2, sub_pacote: 0 }],
			disciplinas: [{ disciplina: 1, media: 7, frequencia: 75, pacote: 1, sub_pacote: 0 }],
		} }, res);
		expect(status(res)).toBe(422);
		expect(corpo(res).erros).toEqual(expect.arrayContaining([
			'O pacote Informática entrou inteiro e também por sub-pacote: use um jeito só',
			'Inclua ao menos uma disciplina no pacote Design',
		]));
	});

	test('regular grava a avaliação "POR DISCIPLINA" e sem pacotes; empresa não liberada é recusada', async () => {
		filiais.permitidas.mockResolvedValue([1]);
		respostas.push([/cad_status WHERE CODIGO/, [{ m: 'True' }]]);
		respostas.push([/disciplina WHERE ID_DISCIPLINA IN/, [{ id: 1, d: 'Planilhas' }]]);
		respostas.push([/empresas WHERE FILIAL IN/, [{ id: 1 }, { id: 2 }]]);
		let res = resposta();
		await c().create({ body: { ...base, formato: 'REGULAR', tipo_avaliacao: 'POR PACOTE', disciplinas: [{ disciplina: 1, media: 7, frequencia: 75 }], empresas: [1, 2] } }, res);
		expect(corpo(res).erros).toEqual(['Empresa 2: não está liberada para você (Colaboradores > Liberação de filial)']);

		respostas.push([/ID_PACOTE = 0\) p/, [{ p: 1, s: 1 }]]);
		respostas.push([/WHERE c\.ID_CURSO = :codigo/, [{ codigo: 10, descricao: 'Curso teste', sigla: 'CT' }]]);
		executadas.length = 0;
		res = resposta();
		await c().create({ body: { ...base, formato: 'REGULAR', tipo_avaliacao: 'POR PACOTE', disciplinas: [{ disciplina: 1, media: 7, frequencia: 75 }], empresas: [1] } }, res);
		expect(status(res)).toBe(200);
		const insert = mockBanco.query.mock.calls.find(([s]) => /INSERT INTO teste_pedagogico\.curso /.test(s));
		expect(insert[1].replacements).toMatchObject({ TIPO_AVALIACAO: 'POR DISCIPLINA', FORMATO: 'REGULAR', SIGLA: 'CT' });
		expect(executadas.some((s) => /INSERT INTO teste_pedagogico\.curso_pacote/.test(s))).toBe(false);
		expect(executadas.some((s) => /INSERT INTO teste_pedagogico\.curso_disciplina/.test(s))).toBe(true);
	});

	test('curso usado em turma não é excluído (409)', async () => {
		respostas.push([/WHERE c\.ID_CURSO = :codigo/, [{ codigo: 1, descricao: 'Informática completa', sigla: 'INFC' }]]);
		respostas.push([/FROM teste_pedagogico\.turma/, [{ qtd: 2 }]]);
		const res = resposta();
		await c().delete({ params: { id: '1' } }, res);
		expect(status(res)).toBe(409);
		expect(corpo(res).message).toMatch(/inative o curso/);
		expect(executadas.some((s) => /^\s*DELETE/.test(s))).toBe(false);
	});
});
