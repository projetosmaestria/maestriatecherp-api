/*
 * Pedagogia > Agendamentos > Reposições (controllers/pedagogia/cadastros/reposicoes.js, reposicao_acoes.js e as regras
 * de reposição de pauta_acoes.js), sem banco: definição no motor (tela, filtros e catálogos), regras da turma de destino
 * (status dos parâmetros 01/02 e aula já dada), data antes da aula perdida, aviso de conflito em dia especial, alteração
 * com a presença já registrada, presença antes do dia e exclusão em lote tudo ou nada.
 * Rodar: npx jest test/pedagogia/reposicoes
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
	verificarPermissao: jest.fn(async () => true),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => null),
	condicao: jest.fn(async () => ''),
	liberada: jest.fn(async () => true),
}));

const cadastros = require('../../controllers/pedagogia/cadastros');
const pauta = require('../../controllers/pedagogia/pauta_acoes');
const acoes = require('../../controllers/pedagogia/reposicao_acoes');

const resposta = () => {
	const res = {};
	res.status = jest.fn(() => res);
	res.json = jest.fn(() => res);
	return res;
};
const corpo = (res) => res.json.mock.calls[0][0];
const status = (res) => (res.status.mock.calls[0] || [200])[0];
const req = (extra = {}) => ({ params: {}, query: {}, body: {}, userId: 9, ...extra });

const AULA = { codigo: 50, data: '2026-12-10', turma: 5, curso: 3, disciplina: 7, empresa: 1, nome_turma: 'Manhã', nome_disciplina: 'Planilhas', situacao: 'LANCADA' };
const TURMA_DESTINO = (extra = {}) => ({ id: 6, curso: 3, nome: 'Noite', status: 88, nome_status: 'Em formação', empresa: 1, ja_dada: null, ...extra });

beforeEach(() => {
	respostas.length = 0;
	executadas.length = 0;
});

const comTurma = (t) => respostas.push([/FROM teste_pedagogico\.turma t LEFT JOIN teste_publico\.cad_status st[\s\S]*WHERE t\.ID_TURMA = :turma/, [t]]);
const comParametros = () => {
	respostas.push([/FROM teste_pedagogico\.parametro/, [{ t01: 88, t02: 89, t03: 90 }]]);
	respostas.push([/FROM teste_publico\.cad_status WHERE CODIGO IN/, [{ CODIGO: 88, nome: 'Em formação' }, { CODIGO: 89, nome: 'Em andamento' }]]);
};
const comHorario = () => respostas.push([/FROM teste_pedagogico\.turma_horario h WHERE h\.LIG_ID_TURMA = :turma AND UPPER/, [{ professor: 4, sala: 1, inicio: '19:00', fim: '21:00' }]]);
const comCadastros = () => {
	respostas.push([/FROM teste_publico\.cad_vend WHERE CODIGO = :p/, [{ CODIGO: 4 }]]);
	respostas.push([/FROM teste_pedagogico\.sala WHERE ID_SALA = :s/, [{ ID_SALA: 1, empresa: 1 }]]);
};

describe('definição da listagem', () => {
	const def = cadastros.DEFINICOES.reposicoes;

	test('tela, permissão e telas de filtros salvos e colunas', () => {
		expect(def).toMatchObject({ tela: 'pedagogia_reposicoes', item: '1059', tabela: 'pauta_aula_reposicao', somenteLeitura: true });
		expect(Object.keys(cadastros.telasFiltroSalvo())).toContain('pedagogia_reposicoes');
		expect(Object.keys(cadastros.telasGrid())).toContain('pedagogia_reposicoes');
	});

	test('período: próximas (de hoje em diante) e realizadas; valor inválido é ignorado', () => {
		expect(def.filtros.momento('PROXIMAS')[0]).toContain('DATA_REPOSICAO >= CURDATE()');
		expect(def.filtros.momento('REALIZADAS')[0]).toContain('DATA_REPOSICAO < CURDATE()');
		expect(def.filtros.momento('OUTRO')).toBeNull();
		expect(def.filtros.presenca('FALTOU')[1]).toEqual({ filtro_presenca: 'FALTOU' });
	});

	test('toda coluna da grid tem dado e as fixas estão no padrão; campos com SQL', () => {
		const colunas = def.colunas();
		Object.values(colunas).forEach((c) => expect(c.dado).toBeTruthy());
		Object.values(colunas).filter((c) => c.fixa).forEach((c) => expect(c.padrao).toBe(true));
		Object.values(def.campos()).forEach((c) => expect(c.sql).toBeTruthy());
	});
});

describe('regras da turma de destino', () => {
	test('turma que já deu a aula perdida e status fora dos parâmetros: 422 com os dois motivos de cada caso', async () => {
		comTurma(TURMA_DESTINO({ ja_dada: '2026-12-08' }));
		comParametros();
		comHorario();
		comCadastros();
		await expect(pauta.validarReposicao(req(), AULA, { tipo: 'OUTRA_TURMA', turma: 6, data: '2026-12-15' }))
			.rejects.toMatchObject({ status: 422, message: expect.stringContaining('já teve esta aula em 08/12/2026') });

		respostas.length = 0;
		comTurma(TURMA_DESTINO({ status: 90, nome_status: 'Encerrada' }));
		comParametros();
		comHorario();
		comCadastros();
		await expect(pauta.validarReposicao(req(), AULA, { tipo: 'OUTRA_TURMA', turma: 6, data: '2026-12-15' }))
			.rejects.toMatchObject({ status: 422, message: expect.stringContaining('só recebem reposição as turmas com status Em formação ou Em andamento') });
	});

	test('turma válida: professor, sala e horário vêm do horário da turma', async () => {
		comTurma(TURMA_DESTINO());
		comParametros();
		comHorario();
		comCadastros();
		const { dados, avisos } = await pauta.validarReposicao(req(), AULA, { tipo: 'OUTRA_TURMA', turma: 6, data: '2026-12-15' });
		expect(dados).toMatchObject({ tipo: 'OUTRA_TURMA', turma: 6, professor: 4, sala: 1, inicio: '19:00', fim: '21:00', data: '2026-12-15' });
		expect(avisos).toEqual([]);
	});

	test('reposição antes da aula perdida: 422', async () => {
		comCadastros();
		await expect(pauta.validarReposicao(req(), AULA, { tipo: 'DIA_ESPECIAL', data: '2026-12-01', hora_inicio: '10:00', hora_fim: '11:00', professor: 4, sala: 1 }))
			.rejects.toMatchObject({ status: 422, message: expect.stringContaining('não pode ser antes da aula perdida (10/12/2026)') });
	});

	test('dia especial com o professor ocupado: grava com o aviso (não bloqueia)', async () => {
		comCadastros();
		respostas.push([/FROM teste_pedagogico\.pauta p[\s\S]*WHERE p\.AULA_DATA = :data/, [{ turma: 'Tarde', inicio: '14:00', fim: '16:00', mesmo_professor: 1, mesma_sala: 0 }]]);
		const { avisos } = await pauta.validarReposicao(req(), AULA, { tipo: 'DIA_ESPECIAL', data: '2026-12-15', hora_inicio: '15:00', hora_fim: '17:00', professor: 4, sala: 1 });
		expect(avisos).toEqual(['O professor já tem aula da turma Tarde das 14:00 às 16:00']);
	});
});

describe('ações da tela', () => {
	const REPOSICAO = (extra = {}) => ({ id: 3, controle: 80, pauta: 50, tipo: 2, turma: null, professor: 4, sala: 1, data: '2026-12-15', inicio: '15:00', fim: '17:00', presenca: null, justificativa: '', ...extra });
	const comReposicao = (r) => {
		respostas.push([/FROM teste_pedagogico\.pauta_aula_reposicao r JOIN teste_pedagogico\.pauta_aula pa ON pa\.ID_CONTROLE = r\.LIG_ID_PAUTA_AULA\s+LEFT JOIN teste_publico\.cad_vend v ON v\.CODIGO = r\.LIG_ID_PROFESSOR WHERE r\.ID_REPOSICAO = :id/, (sql, o) => (o.replacements.id === r.id ? [r] : [])]);
		respostas.push([/FROM teste_pedagogico\.pauta p[\s\S]*WHERE p\.ID_PAUTA = :codigo/, [{ ...AULA }]]);
		respostas.push([/FROM teste_pedagogico\.pauta_aula pa LEFT JOIN[\s\S]*WHERE pa\.ID_CONTROLE = :controle/, [{ id: 80, contrato: 100, aluno: 1, nome: 'Ana', presenca: 'False', justificada: 'False', reposicao: r.id }]]);
	};

	test('alterar com a presença registrada: só a observação muda (422 ao mudar a data)', async () => {
		comReposicao(REPOSICAO({ presenca: 'True' }));
		const res = resposta();
		await acoes.alterar(req({ params: { id: 3 }, body: { tipo: 'DIA_ESPECIAL', data: '2026-12-16' } }), res);
		expect(status(res)).toBe(422);
		expect(corpo(res).message).toContain('só a observação pode mudar');
		expect(executadas.some((e) => /UPDATE teste_pedagogico\.pauta_aula_reposicao SET LIG_ID_TURMA/.test(e.sql))).toBe(false);
	});

	test('presença antes do dia da reposição: 422', async () => {
		comReposicao(REPOSICAO({ data: '2099-01-10' }));
		respostas.push([/SELECT DATE_FORMAT\(DATA_REPOSICAO, '%Y-%m-%d'\) data FROM teste_pedagogico\.pauta_aula_reposicao WHERE ID_REPOSICAO = :id/, [{ data: '2099-01-10' }]]);
		const res = resposta();
		await acoes.presenca(req({ params: { id: 3 }, body: { presente: 'S' } }), res);
		expect(status(res)).toBe(422);
		expect(corpo(res).message).toContain('a partir do dia da reposição');
	});

	test('exclusão em lote: uma não encontrada e nenhuma é excluída', async () => {
		comReposicao(REPOSICAO());
		const res = resposta();
		await acoes.excluir(req({ params: { id: '3,99' } }), res);
		expect(status(res)).toBe(404);
		expect(corpo(res).message).toContain('Reposição 99 não encontrada: nenhuma foi excluída');
		expect(executadas.some((e) => /DELETE FROM teste_pedagogico\.pauta_aula_reposicao/.test(e.sql))).toBe(false);
	});
});
