/*
 * Pedagogia > Turmas (controllers/pedagogia/cadastros/turmas.js e controllers/pedagogia/turma_acoes.js), sem banco:
 * 403 da 434, regras (422 com a lista), status com 182.01, salas da empresa da turma, proteção das aulas lançadas contra
 * os gatilhos do desktop (remover horário, trocar curso ou início), exclusão 409 com aula lançada, alunos (Permitir
 * matrículas, capacidade com confirmação, remover com justificativa) e empresas liberadas.
 * Rodar: npx jest test/pedagogia/turmas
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

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const cadastros = require('../../controllers/pedagogia/cadastros');
const acoes = require('../../controllers/pedagogia/turma_acoes');
const { exigir } = require('../../middlewares/permissao_pedagogia');

const resposta = () => {
	const res = {};
	res.status = jest.fn(() => res);
	res.json = jest.fn(() => res);
	return res;
};
const corpo = (res) => res.json.mock.calls[0][0];
const status = (res) => (res.status.mock.calls[0] || [200])[0];
const c = () => cadastros.controlador('turmas');

const TURMA = (extra = {}) => ({
	codigo: 5, descricao: 'Inglês 1', empresa: 1, nome_empresa: 'Escola', curso: 3, nome_curso: 'Inglês', pacote: 0, nome_pacote: '',
	status: 20, nome_status: 'Em formação', capacidade: 2, permitir_matricula: 'S', data_inicio: '2027-02-01', data_termino: null, obs: '', ...extra,
});
const HORARIO = { codigo: 1, dia: 'SEGUNDA-FEIRA', inicio: '08:00', fim: '10:00', sala: 7, nome_sala: 'Sala 1', professor: 2, nome_professor: 'Ana', subpacote: 0, nome_subpacote: '' };
const CORPO = {
	descricao: 'Inglês 1', empresa: 1, curso: 3, data_inicio: '2027-02-01',
	horarios: [{ codigo: 1, dia: 'SEGUNDA-FEIRA', inicio: '08:00', fim: '10:00', sala: 7, professor: 2 }],
};

// Base mínima: coluna da empresa, empresa 1, curso 3 sem pacotes, status 20 inicial, sala 7 da empresa 1, professor 2
function base({ turma = null, mantidas = 0 } = {}) {
	respostas.push([/SHOW COLUMNS FROM teste_pedagogico\.turma/, [{ Field: 'LIG_ID_EMPRESA' }]]);
	respostas.push([/FROM teste_principal\.empresas WHERE FILIAL = :filial/, (s, { replacements }) => (replacements.filial === 1 ? [{ FILIAL: 1 }] : [])]);
	respostas.push([/FROM teste_pedagogico\.curso WHERE ID_CURSO/, [{ ID_CURSO: 3, ATIVO: 'S' }]]);
	respostas.push([/FROM teste_pedagogico\.curso_pacote/, []]);
	respostas.push([/LIG_ID_STATUS_TURMA01 status/, [{ status: 20 }]]);
	respostas.push([/FROM teste_publico\.cad_status WHERE CODIGO = :s/, [{ CODIGO: 20 }]]);
	respostas.push([/FROM teste_pedagogico\.sala WHERE ID_SALA = :s/, (s, { replacements }) => (replacements.s === 7 ? [{ ID_SALA: 7, empresa: 1, nome: 'Sala 1' }] : [{ ID_SALA: replacements.s, empresa: 2, nome: 'Sala Londrina' }])]);
	respostas.push([/FROM teste_publico\.cad_vend WHERE CODIGO = :p/, [{ CODIGO: 2 }]]);
	respostas.push([/SELECT COUNT\(\*\) qtd FROM teste_pedagogico\.pauta p WHERE p\.LIG_ID_TURMA = :codigo AND/, [{ qtd: mantidas }]]);
	if (turma) {
		respostas.push([/WHERE t\.ID_TURMA = :codigo/, [turma]]);
		respostas.push([/FROM teste_pedagogico\.turma_horario h\s+LEFT JOIN teste_pedagogico\.sala s/, [HORARIO]]);
	}
}

beforeEach(() => {
	respostas.length = 0;
	executadas.length = 0;
	jest.clearAllMocks();
	helper.verificarPermissao.mockResolvedValue(false);
	filiais.condicao.mockResolvedValue('');
	filiais.liberada.mockResolvedValue(true);
});

describe('permissão 434', () => {
	test('sem a permissão: 403 com o caminho do grupo Turmas', async () => {
		const res = resposta();
		await exigir('434.07')({ userId: 3 }, res, jest.fn());
		expect(status(res)).toBe(403);
		expect(corpo(res).message).toContain('Aba Pedagógico &gt; Turmas &gt; 434 - Turmas &gt; Marcar Adicionar aluno nesta turma (434.07)');
	});
});

describe('turmas: cadastro', () => {
	test('sem nome, sem início e sem horário: 422 com todos os problemas, nada gravado', async () => {
		base();
		const res = resposta();
		await c().create({ body: { empresa: 1, curso: 3 } }, res);
		expect(status(res)).toBe(422);
		expect(corpo(res).erros).toEqual(expect.arrayContaining(['Informe o nome da turma', 'Informe a data de início', 'Inclua ao menos um horário (dia da semana, início, fim, sala e professor)']));
		expect(executadas.some((e) => /INSERT INTO/.test(e.sql))).toBe(false);
	});

	test('sala de outra empresa e horários sobrepostos: 422', async () => {
		base();
		const res = resposta();
		await c().create({ body: { ...CORPO, horarios: [CORPO.horarios[0], { dia: 'SEGUNDA-FEIRA', inicio: '09:00', fim: '11:00', sala: 8, professor: 2 }] } }, res);
		expect(status(res)).toBe(422);
		expect(corpo(res).message).toContain('a sala Sala Londrina é de outra empresa');
		expect(corpo(res).message).toContain('sobrepõe outro horário da turma no mesmo dia');
	});

	test('nome repetido em qualquer empresa (sem diferenciar maiúsculas): 422', async () => {
		base();
		respostas.push([/SELECT ID_TURMA codigo FROM teste_pedagogico\.turma/, (sql) => {
			expect(sql).toContain('UPPER(TRIM(DESCRICAO)) = UPPER(:u0)');
			expect(sql).not.toContain('LIG_ID_EMPRESA');
			return [{ codigo: 9 }];
		}]);
		const res = resposta();
		await c().create({ body: { ...CORPO, descricao: 'inglês 1' } }, res);
		expect(status(res)).toBe(422);
		expect(corpo(res).message).toContain('Já existe uma turma com este nome (código 9)');
	});

	test('status diferente do inicial sem a 182.01: 422 com o caminho', async () => {
		base();
		const res = resposta();
		await c().create({ body: { ...CORPO, status: 30 } }, res);
		expect(status(res)).toBe(422);
		expect(corpo(res).message).toContain('182 - Alterar Status da Turma > Marcar Permitir (182.01)');
	});

	test('inclusão: status inicial, empresa, horários, pré-pauta na mesma transação e auditoria', async () => {
		base({ turma: TURMA({ codigo: 10 }) });
		respostas.push([/SELECT t\.ID_TURMA id, t\.LIG_ID_CURSO curso/, [{ id: 10, curso: 3, pacote: 0, inicio: '2027-02-01', empresa: 1 }]]);
		respostas.push([/FROM teste_pedagogico\.curso_disciplina cd\s+WHERE cd\.LIG_ID_CURSO/, [{ disciplina: 4, subpacote: 0, prioridade: 1, carga: 240 }]]);
		respostas.push([/TIME_FORMAT\(h\.HORA_FINAL, '%H:%i'\) fim,\s+h\.LIG_ID_PROFESSOR professor, h\.LIG_ID_SUBPACOTE subpacote/, [{ dia: 'SEGUNDA-FEIRA', inicio: '08:00', fim: '10:00', professor: 2, subpacote: 0 }]]);
		const res = resposta();
		await c().create({ body: CORPO, userId: 1 }, res);
		expect(status(res)).toBe(200);
		const insert = executadas.find((e) => /INSERT INTO teste_pedagogico\.turma \(/.test(e.sql));
		expect(insert.replacements).toMatchObject({ DESCRICAO: 'Inglês 1', LIG_ID_EMPRESA: 1, LIG_ID_STATUS: 20, PERMITIR_MATRICULA: 'True', DATA_INICIO: '2027-02-01' });
		expect(executadas.some((e) => /INSERT INTO teste_pedagogico\.turma_horario/.test(e.sql))).toBe(true);
		const pautas = executadas.find((e) => /INSERT INTO teste_pedagogico\.pauta/.test(e.sql));
		expect(pautas.replacements).toMatchObject({ dt0: '2027-02-01', dt1: '2027-02-08', h0: '08:00:00', t0: '02:00:00' });
		expect(corpo(res).pre_pauta).toMatchObject({ geradas: 2, termino: '2027-02-08' });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'turma', acao: 'I', registroId: 10 }));
	});

	test('com aula lançada: não remove horário nem troca o início (gatilhos do desktop apagariam as aulas)', async () => {
		base({ turma: TURMA(), mantidas: 3 });
		const res = resposta();
		await c().update({ params: { id: '5' }, body: { ...CORPO, status: 20, data_inicio: '2027-03-01', horarios: [{ ...CORPO.horarios[0], codigo: 0, dia: 'TERCA-FEIRA' }] } }, res);
		expect(status(res)).toBe(422);
		expect(corpo(res).message).toContain('Não dá para remover horário: a turma tem 3 aula(s) lançada(s)');
		expect(corpo(res).message).toContain('Não dá para trocar a data de início');
		expect(executadas.some((e) => /DELETE FROM teste_pedagogico\.turma_horario/.test(e.sql))).toBe(false);
	});

	test('alteração do horário no lugar (sem excluir) e nova pré-pauta', async () => {
		base({ turma: TURMA(), mantidas: 1 });
		respostas.push([/SELECT t\.ID_TURMA id, t\.LIG_ID_CURSO curso/, [{ id: 5, curso: 3, pacote: 0, inicio: '2027-02-01', empresa: 1 }]]);
		const res = resposta();
		await c().update({ params: { id: '5' }, body: { ...CORPO, status: 20, horarios: [{ ...CORPO.horarios[0], dia: 'TERCA-FEIRA' }] } }, res);
		expect(status(res)).toBe(200);
		expect(executadas.some((e) => /DELETE FROM teste_pedagogico\.turma_horario/.test(e.sql))).toBe(false);
		const update = executadas.find((e) => /UPDATE teste_pedagogico\.turma_horario SET/.test(e.sql));
		expect(update.replacements).toMatchObject({ id: 1, dia: 'TERCA-FEIRA' });
		expect(executadas.some((e) => /DELETE p FROM teste_pedagogico\.pauta p/.test(e.sql))).toBe(true);
	});

	test('exclusão com aula lançada: 409 e nada excluído', async () => {
		base({ turma: TURMA() });
		respostas.unshift([/SELECT COUNT\(\*\) qtd FROM teste_pedagogico\.pauta p WHERE p\.LIG_ID_TURMA = :codigo AND/, [{ qtd: 4 }]]);
		const res = resposta();
		await c().delete({ params: { id: '5' } }, res);
		expect(status(res)).toBe(409);
		expect(corpo(res).message).toContain('4 pauta(s) lançada(s), com chamada ou manual(is)');
		expect(executadas.some((e) => /DELETE FROM teste_pedagogico\.turma WHERE/.test(e.sql))).toBe(false);
	});

	test('turma de empresa não liberada: 404', async () => {
		respostas.push([/SHOW COLUMNS FROM teste_pedagogico\.turma/, [{ Field: 'LIG_ID_EMPRESA' }]]);
		filiais.condicao.mockResolvedValue(' AND x IN (1)');
		respostas.push([/WHERE t\.ID_TURMA = :codigo/, (sql) => (sql.includes('x IN (1)') ? [] : [TURMA()])]);
		const res = resposta();
		await c().read({ params: { id: '5' } }, res);
		expect(status(res)).toBe(404);
	});
});

describe('turmas: alunos', () => {
	test('turma sem permitir matrículas: 422', async () => {
		base({ turma: TURMA({ permitir_matricula: 'N' }) });
		const res = resposta();
		await acoes.adicionarAluno({ params: { id: '5' }, body: { contrato: 40 } }, res);
		expect(status(res)).toBe(422);
		expect(corpo(res).message).toContain('não permite matrículas');
	});

	test('capacidade completa pede confirmação; confirmado, inclui e registra no histórico', async () => {
		base({ turma: TURMA() });
		respostas.push([/FROM teste_principal\.cad_orca o\s+LEFT JOIN teste_publico\.cad_clie cl/, [{ CODIGO: 40, curso: 3, nome: 'Aluno Fictício' }]]);
		respostas.push([/SELECT ID_CONTROLE id, SITUACAO situacao/, []]);
		respostas.push([/SELECT COUNT\(\*\) qtd FROM teste_pedagogico\.contrato_turma WHERE LIG_ID_TURMA_ORIGEM/, [{ qtd: 2 }]]);
		let res = resposta();
		await acoes.adicionarAluno({ params: { id: '5' }, body: { contrato: 40 } }, res);
		expect(status(res)).toBe(409);
		expect(corpo(res).precisa_confirmar).toBe(true);
		res = resposta();
		await acoes.adicionarAluno({ params: { id: '5' }, body: { contrato: 40, confirmar: true } }, res);
		expect(status(res)).toBe(200);
		expect(executadas.some((e) => /INSERT INTO teste_pedagogico\.contrato_turma/.test(e.sql))).toBe(true);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'turma', acao: 'A' }));
	});

	test('contrato de outro curso: 422', async () => {
		base({ turma: TURMA() });
		respostas.push([/FROM teste_principal\.cad_orca o\s+LEFT JOIN teste_publico\.cad_clie cl/, [{ CODIGO: 40, curso: 8, nome: 'Aluno' }]]);
		const res = resposta();
		await acoes.adicionarAluno({ params: { id: '5' }, body: { contrato: 40 } }, res);
		expect(status(res)).toBe(422);
		expect(corpo(res).message).toContain('outro curso');
	});

	test('remover sem justificativa: 422; com justificativa, fica como removido', async () => {
		base({ turma: TURMA() });
		respostas.push([/SELECT ct\.ID_CONTROLE id, IFNULL\(c\.NOME, ''\) nome FROM teste_pedagogico\.contrato_turma/, [{ id: 77, nome: 'Aluno' }]]);
		let res = resposta();
		await acoes.removerAluno({ params: { id: '5', contrato: '40' }, body: {} }, res);
		expect(status(res)).toBe(422);
		res = resposta();
		await acoes.removerAluno({ params: { id: '5', contrato: '40' }, body: { justificativa: 'Mudou de cidade', data: '2027-03-10' } }, res);
		expect(status(res)).toBe(200);
		const upd = executadas.find((e) => /UPDATE teste_pedagogico\.contrato_turma SET SITUACAO = 'False'/.test(e.sql));
		expect(upd.replacements).toEqual({ id: 77, obs: 'Mudou de cidade', data: '2027-03-10' });
	});
});
