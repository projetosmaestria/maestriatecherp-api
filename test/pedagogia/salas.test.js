/*
 * Pedagogia > Salas de Aula (controllers/pedagogia/cadastros/salas.js), sem banco: 403 da 1058, regras do desktop
 * (422 com a lista), nome sem repetir na empresa (sem diferenciar maiúsculas), empresa liberada ao usuário (listagem
 * filtrada, 404 na leitura e 422 na gravação) e 409 tudo ou nada com a sala em uso.
 * Rodar: npx jest test/pedagogia/salas
 */
const respostas = [];
const executadas = [];
const mockBanco = {
	query: jest.fn(async (sql, opcoes = {}) => {
		executadas.push({ sql, replacements: opcoes.replacements });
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
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => null),
	condicao: jest.fn(async () => ''),
	liberada: jest.fn(async () => true),
}));

const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const cadastros = require('../../controllers/pedagogia/cadastros');
const { exigir } = require('../../middlewares/permissao_pedagogia');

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
	filiais.condicao.mockResolvedValue('');
	filiais.liberada.mockResolvedValue(true);
});

const c = () => cadastros.controlador('salas');
const sala = (codigo = 3) => ({ codigo, descricao: 'Laboratório 1', empresa: 1, nome_empresa: 'Escola Centro', ativo: 'S', obs: '' });
const empresaExiste = () => respostas.push([/FROM teste_principal\.empresas WHERE FILIAL = :filial/, (sql, { replacements }) => (replacements.filial === 1 || replacements.filial === 2 ? [{ FILIAL: replacements.filial }] : [])]);

describe('permissão 1058', () => {
	test('sem a permissão: 403 com o caminho no grupo Salas de Aula', async () => {
		const res = resposta();
		await exigir('1058.04')({ userId: 3 }, res, jest.fn());
		expect(status(res)).toBe(403);
		expect(corpo(res).message).toContain('Aba Pedagógico &gt; Salas de Aula &gt; 1058 - Salas de aula &gt; Marcar Excluir (1058.04)');
	});
});

describe('salas: regras do desktop', () => {
	test('sem nome e com empresa inexistente: 422 com todos os problemas, nada gravado', async () => {
		empresaExiste();
		const res = resposta();
		await c().create({ body: { descricao: '  ', empresa: 99 } }, res);
		expect(status(res)).toBe(422);
		expect(corpo(res).erros).toEqual(['Informe o nome da sala', 'A empresa 99 não existe']);
		expect(executadas.some((e) => /INSERT INTO/.test(e.sql))).toBe(false);
	});

	test('sem empresa: 422', async () => {
		const res = resposta();
		await c().create({ body: { descricao: 'Sala 1' } }, res);
		expect(status(res)).toBe(422);
		expect(corpo(res).erros).toContain('Informe a empresa');
	});

	test('nome repetido na mesma empresa (sem diferenciar maiúsculas): 422 com o código da outra sala', async () => {
		empresaExiste();
		respostas.push([/SELECT ID_SALA codigo FROM teste_pedagogico\.sala/, (sql, { replacements }) => {
			expect(sql).toContain('LIG_ID_EMPRESA = :u0');
			expect(sql).toContain('UPPER(TRIM(DESCRICAO)) = UPPER(:u1)');
			expect(replacements).toMatchObject({ u0: 1, u1: 'laboratório 1' });
			return [{ codigo: 3 }];
		}]);
		const res = resposta();
		await c().create({ body: { descricao: 'laboratório 1', empresa: 1 } }, res);
		expect(status(res)).toBe(422);
		expect(corpo(res).message).toContain('Já existe uma sala com este nome nesta empresa (código 3)');
	});

	test('inclusão grava como o desktop (True/False, texto como digitado, data de cadastro) e registra a auditoria', async () => {
		empresaExiste();
		respostas.push([/WHERE s\.ID_SALA = :codigo/, [sala(10)]]);
		const res = resposta();
		await c().create({ body: { descricao: 'Laboratório de Química', empresa: 1, ativo: 'N', obs: 'Bancadas novas' } }, res);
		expect(status(res)).toBe(200);
		const insert = executadas.find((e) => /INSERT INTO teste_pedagogico\.sala/.test(e.sql));
		expect(insert.replacements).toMatchObject({ DESCRICAO: 'Laboratório de Química', LIG_ID_EMPRESA: 1, SITUACAO: 'False', OBS: 'Bancadas novas' });
		expect(insert.replacements.DATA_CADASTRO).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'sala', acao: 'I', registroId: 10 }));
	});
});

describe('salas: empresas liberadas ao usuário', () => {
	test('a listagem só traz as salas das empresas liberadas', async () => {
		filiais.condicao.mockResolvedValue(' AND s.LIG_ID_EMPRESA IN (1)');
		respostas.push([/SELECT COUNT\(\*\) total/, [{ total: 0 }]]);
		const res = resposta();
		await c().index({ query: {} }, res);
		expect(status(res)).toBe(200);
		const contagem = executadas.find((e) => /SELECT COUNT\(\*\) total/.test(e.sql));
		expect(contagem.sql).toContain('s.LIG_ID_EMPRESA IN (1)');
	});

	test('sala de empresa não liberada: 404 na leitura', async () => {
		filiais.condicao.mockResolvedValue(' AND s.LIG_ID_EMPRESA IN (1)');
		respostas.push([/WHERE s\.ID_SALA = :codigo/, (sql) => (sql.includes('s.LIG_ID_EMPRESA IN (1)') ? [] : [sala(5)])]);
		const res = resposta();
		await c().read({ params: { id: '5' } }, res);
		expect(status(res)).toBe(404);
		expect(corpo(res).message).toBe('Sala não encontrada.');
	});

	test('gravar em empresa não liberada: 422', async () => {
		empresaExiste();
		filiais.liberada.mockResolvedValue(false);
		const res = resposta();
		await c().create({ body: { descricao: 'Sala 2', empresa: 2 } }, res);
		expect(status(res)).toBe(422);
		expect(corpo(res).message).toContain('A empresa 2 não está liberada para você');
	});
});

describe('salas: exclusão', () => {
	test('uma das selecionadas em uso: 409 e nenhuma é excluída', async () => {
		respostas.push([/WHERE s\.ID_SALA = :codigo/, (sql, { replacements }) => [sala(replacements.codigo)]]);
		respostas.push([/FROM teste_pedagogico\.turma_horario WHERE LIG_ID_SALA = :codigo/, (sql, { replacements }) => [{ qtd: replacements.codigo === 3 ? 4 : 0 }]]);
		const res = resposta();
		await c().delete({ params: { id: '3,4' } }, res);
		expect(status(res)).toBe(409);
		expect(corpo(res).message).toContain('4 horário(s) de turma');
		expect(executadas.some((e) => /DELETE FROM/.test(e.sql))).toBe(false);
	});

	test('sem uso: exclui e registra a auditoria de cada uma', async () => {
		respostas.push([/WHERE s\.ID_SALA = :codigo/, (sql, { replacements }) => [sala(replacements.codigo)]]);
		const res = resposta();
		await c().delete({ params: { id: '3,4' } }, res);
		expect(status(res)).toBe(200);
		expect(corpo(res).message).toBe('2 salas excluídas.');
		expect(executadas.some((e) => /DELETE FROM teste_pedagogico\.sala WHERE ID_SALA IN \(:lista\)/.test(e.sql))).toBe(true);
		expect(auditoria.registrar).toHaveBeenCalledTimes(2);
	});
});
