/*
 * Pedagogia > Turmas > Avaliações (controllers/pedagogia/cadastros/avaliacoes.js, avaliacao_acoes.js e
 * services/pedagogia/notas.js), sem banco: média ponderada, situação do aluno, definição no motor (tela, filtros e
 * catálogos) e as ações de alunos e notas da turma.
 * Rodar: npx jest test/pedagogia/avaliacoes
 */
const respostas = [];
const mockBanco = {
	query: jest.fn(async (sql, opcoes = {}) => {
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

const notas = require('../../services/pedagogia/notas');
const cadastros = require('../../controllers/pedagogia/cadastros');
const acoes = require('../../controllers/pedagogia/avaliacao_acoes');

const resposta = () => {
	const res = {};
	res.status = jest.fn(() => res);
	res.json = jest.fn(() => res);
	return res;
};
const corpo = (res) => res.json.mock.calls[0][0];
const status = (res) => (res.status.mock.calls[0] || [200])[0];
const req = (extra = {}) => ({ params: {}, query: {}, body: {}, userId: 9, ...extra });

beforeEach(() => { respostas.length = 0; });

describe('média e situação', () => {
	test('média ponderada só com as notas lançadas', () => {
		expect(notas.media([{ nota: 8, peso: 5 }, { nota: 6, peso: 3 }, { nota: 10, peso: 2 }])).toBe(7.8);
		expect(notas.media([{ nota: 8, peso: 6 }, { nota: null, peso: 4 }])).toBe(8);
		expect(notas.media([{ nota: null, peso: 4 }])).toBeNull();
		expect(notas.media([])).toBeNull();
	});

	test('situação: em andamento até finalizar; depois pendentes, frequência, nota ou aprovado', () => {
		const minimos = { media: 7, frequencia: 75 };
		const base = { finalizada: true, pendentes: 0, media: 8, frequencia: 90, minimos };
		expect(notas.situacao({ ...base, finalizada: false, media: 2 })).toBe('EM_ANDAMENTO');
		expect(notas.situacao({ ...base, pendentes: 1 })).toBe('NOTAS_PENDENTES');
		expect(notas.situacao({ ...base, frequencia: 50, media: 3 })).toBe('REPROVADO_FREQUENCIA');
		expect(notas.situacao({ ...base, media: 6.9 })).toBe('REPROVADO_NOTA');
		expect(notas.situacao(base)).toBe('APROVADO');
		expect(notas.situacao({ ...base, media: 1, frequencia: 10, minimos: { media: 0, frequencia: 0 } })).toBe('APROVADO');
		Object.keys(notas.SITUACOES).forEach((s) => expect(notas.SITUACOES[s]).toBeTruthy());
	});
});

describe('definição da listagem', () => {
	const def = cadastros.DEFINICOES.avaliacoes;

	test('tela, permissão, tabela e telas de filtros salvos e colunas', () => {
		expect(def).toMatchObject({ tela: 'pedagogia_avaliacoes', item: '1061', tabela: 'avaliacoes' });
		expect(Object.keys(cadastros.telasFiltroSalvo())).toContain('pedagogia_avaliacoes');
		expect(Object.keys(cadastros.telasGrid())).toContain('pedagogia_avaliacoes');
	});

	test('filtros rápidos: valores inválidos são ignorados (nada de texto no SQL)', () => {
		expect(def.filtros.turma('5')[1]).toEqual({ filtro_turma: 5 });
		expect(def.filtros.turma("5' OR 1=1")).toBeNull();
		expect(def.filtros.tipo('x')).toBeNull();
		expect(def.filtros.pendentes('S')[0]).toContain('> 0');
		expect(def.filtros.pendentes('N')[0]).toContain('= 0');
		expect(def.filtros.pendentes('X')).toBeNull();
		expect(def.filtros.data_de('2026-12-01')[1]).toEqual({ filtro_data_de: '2026-12-01' });
		expect(def.filtros.data_ate('01/12/2026')).toBeNull();
	});

	test('toda coluna da grid tem dado e as fixas estão no padrão; campos com SQL', () => {
		const colunas = typeof def.colunas === 'function' ? def.colunas() : def.colunas;
		Object.values(colunas).forEach((c) => expect(c.dado).toBeTruthy());
		Object.values(colunas).filter((c) => c.fixa).forEach((c) => expect(c.padrao).toBe(true));
		const campos = typeof def.campos === 'function' ? def.campos() : def.campos;
		Object.values(campos).forEach((c) => expect(c.sql).toBeTruthy());
	});

	test('uma avaliação de cada tipo por turma e disciplina', () => {
		expect(def.unico).toBeTruthy();
		expect(JSON.stringify(def.unico)).toContain('LIG_ID_TIPOAVALIACAO');
	});
});

describe('ações', () => {
	test('alunos de turma inexistente ou de empresa não liberada: 404', async () => {
		const res = resposta();
		await acoes.alunos(req({ query: { turma: '99', disciplina: '25' } }), res);
		expect(status(res)).toBe(404);
		expect(corpo(res).message).toContain('Turma não encontrada');
	});

	test('notas da turma sem avaliação lançada: 404 com a explicação', async () => {
		respostas.push([/FROM teste_pedagogico\.turma t/, [{ codigo: 5, nome: 'Manhã', curso: 'Informática', curso_codigo: 15, inicio: '2026-12-12', termino: '2026-12-28', empresa: 1 }]]);
		const res = resposta();
		await acoes.notasDaTurma(req({ params: { turma: '5' }, query: {} }), res);
		expect(status(res)).toBe(404);
		expect(corpo(res).message).toContain('ainda não tem avaliação');
	});
});
