/*
 * Pedagogia > Pautas de chamada (services/pedagogia/chamada.js, controllers/pedagogia/pauta_acoes.js e
 * controllers/pedagogia/cadastros/pautas.js), sem banco: regra nova das faltas e do status do contrato (falta
 * justificada não conta, reposição com presença vale presença), texto do diário gravado em RTF, permissões (1059, 181,
 * 183, 001.19 com o caminho de Clientes), validações da chamada (422 com a lista) e aula de empresa não liberada (404).
 * Rodar: npx jest test/pedagogia/pautas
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
const chamada = require('../../services/pedagogia/chamada');
const cadastros = require('../../controllers/pedagogia/cadastros');
const acoes = require('../../controllers/pedagogia/pauta_acoes');
const { exigir, mensagem } = require('../../middlewares/permissao_pedagogia');

const resposta = () => {
	const res = {};
	res.status = jest.fn(() => res);
	res.json = jest.fn(() => res);
	return res;
};
const corpo = (res) => res.json.mock.calls[0][0];
const status = (res) => (res.status.mock.calls[0] || [200])[0];
const permitir = (...codigos) => helper.verificarPermissao.mockImplementation(async (c) => codigos.includes(c));

const AULA = (extra = {}) => ({
	codigo: 50, data: '2026-12-10', hora: '08:00', tempo: '02:00', minutos: 120, dia_semana: 'QUINTA-FEIRA', turma: 5, nome_turma: 'Manhã', curso: 3,
	nome_curso: 'Informática', disciplina: 7, nome_disciplina: 'Planilhas', sigla_disciplina: 'PLA', professor: 2, nome_professor: 'Carla', empresa: 1,
	nome_empresa: 'Escola', situacao: 'PREVISTA', manual: 'N', disciplina_finalizada: 'N', justificativa_professor: '', qtd_alunos: 0, presentes: 0,
	faltas: 0, perc_presenca: null, frequente: 0, evasao: 0, qtd_conteudos: 0, turma_id: 5, turma_origem: null, obs: '', ...extra,
});
const ALUNOS = [{ contrato: 100, aluno: 1, nome: 'Ana' }, { contrato: 101, aluno: 2, nome: 'Bruno' }];

beforeEach(() => {
	respostas.length = 0;
	executadas.length = 0;
	helper.verificarPermissao.mockReset();
	helper.verificarPermissao.mockImplementation(async () => false);
	auditoria.registrar.mockClear();
});
const comAula = (aula) => respostas.push([/FROM teste_pedagogico\.pauta p[\s\S]*WHERE p\.ID_PAUTA = :codigo/, [aula]]);

describe('regra das faltas (decisão 7)', () => {
	const linha = (presenca, extra = {}) => ({ presenca, justificada: 'False', reposicao_presente: 0, ...extra });

	test('faltas seguidas e evasão no limite; presença zera', () => {
		const conta = chamada.contarFaltas([linha('False'), linha('False'), linha('True'), linha('False'), linha('False'), linha('False')], 3);
		expect(conta.linhas.map((l) => l.consecutivas)).toEqual([1, 2, 0, 1, 2, 3]);
		expect(conta.linhas.map((l) => l.evasao)).toEqual(['N', 'N', 'N', 'N', 'N', 'S']);
		expect(conta).toMatchObject({ presencas: 1, faltas: 5, consecutivas: 3, ultimo: 'F' });
	});

	test('falta justificada não conta nem interrompe a sequência', () => {
		const conta = chamada.contarFaltas([linha('False'), linha('False', { justificada: 'True' }), linha('False')], 2);
		expect(conta.linhas.map((l) => l.consecutivas)).toEqual([1, 1, 2]);
		expect(conta.faltas).toBe(2);
		expect(conta.linhas[2].evasao).toBe('S');
	});

	test('reposição com presença vale presença; limite 0 desliga a evasão', () => {
		const conta = chamada.contarFaltas([linha('False'), linha('False', { reposicao_presente: 1 }), linha('False')], 0);
		expect(conta.linhas.map((l) => l.consecutivas)).toEqual([1, 0, 1]);
		expect(conta.linhas.every((l) => l.evasao === 'N')).toBe(true);
		expect(conta.presencas).toBe(1);
	});

	test('status do contrato: só faltas → 04; seguidas no limite → 05; última presença → 03; sem parâmetro → mantém', () => {
		const p = { s03: 30, s04: 40, s05: 50, limite: 3 };
		expect(chamada.statusPelaRegra({ presencas: 0, faltas: 3, consecutivas: 3, ultimo: 'F' }, p)).toBe(40);
		expect(chamada.statusPelaRegra({ presencas: 1, faltas: 3, consecutivas: 3, ultimo: 'F' }, p)).toBe(50);
		expect(chamada.statusPelaRegra({ presencas: 2, faltas: 1, consecutivas: 0, ultimo: 'P' }, p)).toBe(30);
		expect(chamada.statusPelaRegra({ presencas: 2, faltas: 1, consecutivas: 1, ultimo: 'F' }, p)).toBe(0);
		expect(chamada.statusPelaRegra({ presencas: 0, faltas: 1, consecutivas: 1, ultimo: 'F' }, null)).toBe(0);
	});
});

test('diário em RTF vira texto; texto simples volta como está', () => {
	const rtf = '{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Arial;}}\\f0\\fs20 Aula pr\\\'e1tica\\par Exerc\\\'edcio 3\\par}';
	expect(chamada.rtfParaTexto(rtf)).toBe('Aula prática\nExercício 3');
	expect(chamada.rtfParaTexto('Só texto')).toBe('Só texto');
	expect(chamada.rtfParaTexto(null)).toBe('');
});

describe('permissões', () => {
	test('1059.02 sem liberação: 403 com o caminho da aba Pedagógico', async () => {
		const res = resposta();
		const next = jest.fn();
		await exigir('1059.02')({ userId: 9 }, res, next);
		expect(next).not.toHaveBeenCalled();
		expect(status(res)).toBe(403);
		expect(corpo(res).message).toContain('Aba Pedagógico &gt; Pautas de chamada &gt; 1059 - Pautas de chamada &gt; Marcar Lançar chamada (1059.02)');
	});

	test('observação do aluno usa o caminho de Clientes', () => {
		expect(mensagem('001.19')).toContain('Clientes &gt; 001 - Cadastro &gt; Marcar Inserir observações (001.19)');
	});

	test('aula prevista exige 1059.02; lançada exige 181.01', async () => {
		comAula(AULA());
		let res = resposta();
		await acoes.gravarChamada({ params: { id: 50 }, body: {}, userId: 9, query: {} }, res);
		expect(status(res)).toBe(403);
		expect(corpo(res).permissao).toBe('1059.02');

		respostas.length = 0;
		comAula(AULA({ situacao: 'LANCADA' }));
		permitir('1059.02');
		res = resposta();
		await acoes.gravarChamada({ params: { id: 50 }, body: {}, userId: 9, query: {} }, res);
		expect(status(res)).toBe(403);
		expect(corpo(res).permissao).toBe('181.01');
	});

	test('mudar a data da aula exige 183.01', async () => {
		comAula(AULA());
		permitir('1059.02');
		const res = resposta();
		await acoes.gravarChamada({ params: { id: 50 }, body: { data: '2026-12-09' }, userId: 9, query: {} }, res);
		expect(status(res)).toBe(403);
		expect(corpo(res).permissao).toBe('183.01');
	});
});

describe('lançar a chamada', () => {
	beforeEach(() => {
		permitir('1059.02', '181.01', '183.01', '1059.04');
		respostas.push([/FROM teste_principal\.cad_orca o[\s\S]*MOSTRAR_PAUTA/, ALUNOS]);
		respostas.push([/FROM teste_publico\.cad_vend WHERE CODIGO = :p/, [{ CODIGO: 2 }]]);
		respostas.push([/FROM teste_pedagogico\.aula a JOIN teste_pedagogico\.aula_conteudo/, [{ codigo: 70 }, { codigo: 71 }]]);
	});

	test('422 com todos os problemas de uma vez e nada gravado', async () => {
		comAula(AULA());
		const res = resposta();
		await acoes.gravarChamada({ params: { id: 50 }, body: {
			data: '2099-01-01', professor: 3, presencas: [{ contrato: 100, presente: 'S' }, { contrato: 999, presente: 'N' }], conteudos: [80],
		}, userId: 9, query: {} }, res);
		expect(status(res)).toBe(422);
		const erros = corpo(res).erros.join(' | ');
		expect(erros).toContain('não pode ser depois de hoje');
		expect(erros).toContain('justificativa da troca de professor');
		expect(erros).toContain('O contrato 999 não faz parte da chamada');
		expect(erros).toContain('Conteúdo que não é da disciplina da aula: 80');
		expect(mockBanco.transaction).not.toHaveBeenCalled();
	});

	test('precisa de conteúdo ou diário e de todos os alunos marcados', async () => {
		comAula(AULA());
		const res = resposta();
		await acoes.gravarChamada({ params: { id: 50 }, body: { data: '2026-12-10', professor: 2, presencas: [{ contrato: 100, presente: 'S' }] }, userId: 9, query: {} }, res);
		expect(status(res)).toBe(422);
		expect(corpo(res).erros).toEqual(expect.arrayContaining([
			'Marque presente ou falta de todos os alunos (1 sem marcar)',
			'Marque os conteúdos dados na aula ou escreva o diário de classe',
		]));
	});

	test('grava numa transação: aula lançada, chamada, conteúdos e histórico', async () => {
		mockBanco.transaction.mockClear();
		comAula(AULA());
		const res = resposta();
		await acoes.gravarChamada({ params: { id: 50 }, body: {
			data: '2026-12-10', professor: 2, diario: 'Exercícios no laboratório', conteudos: [70],
			presencas: [{ contrato: 100, presente: 'S' }, { contrato: 101, presente: 'N' }],
		}, userId: 9, query: {} }, res);
		expect(status(res)).toBe(200);
		expect(corpo(res).message).toBe('Chamada lançada.');
		expect(mockBanco.transaction).toHaveBeenCalledTimes(1);
		const sqls = executadas.map((e) => e.sql).join('\n');
		expect(sqls).toMatch(/UPDATE teste_pedagogico\.pauta SET SITUACAO_PAUTA = 'True'/);
		expect(executadas.filter((e) => /INSERT INTO teste_pedagogico\.pauta_aula /.test(e.sql))).toHaveLength(2);
		expect(sqls).toMatch(/INSERT INTO teste_pedagogico\.pauta_conteudo/);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'pauta', registroId: 50, acao: 'I' }));
	});

	test('disciplina finalizada bloqueia a alteração (422)', async () => {
		comAula(AULA({ situacao: 'LANCADA', disciplina_finalizada: 'S' }));
		const res = resposta();
		await acoes.gravarChamada({ params: { id: 50 }, body: {}, userId: 9, query: {} }, res);
		expect(status(res)).toBe(422);
		expect(corpo(res).message).toContain('Estorne a finalização');
	});
});

test('aula de empresa não liberada (ou inexistente): 404', async () => {
	permitir('1059.02');
	const res = resposta();
	await acoes.lancamento({ params: { id: 77 }, userId: 9, query: {} }, res);
	expect(status(res)).toBe(404);
});

test('listagem registrada no motor com tela própria (filtros salvos e colunas)', () => {
	expect(cadastros.DEFINICOES.pautas.tela).toBe('pedagogia_pautas');
	expect(cadastros.telasGrid()).toEqual(expect.objectContaining({ pedagogia_pautas: expect.anything() }));
});
