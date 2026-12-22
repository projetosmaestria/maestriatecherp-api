/*
 * Pedagogia > Atividade extra classe (controllers/pedagogia/cadastros/extra_classes.js, extra_matriculas.js e
 * extra_classe_acoes.js), sem banco: definição no motor, validação da atividade (aulas, sobreposição, chamada),
 * matrícula (repetida, com chamada, atividade fechada), capacidade (463.08), chamada e certificados.
 * Rodar: npx jest test/pedagogia/extra_classe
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

const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const cadastros = require('../../controllers/pedagogia/cadastros');
const acoes = require('../../controllers/pedagogia/extra_classe_acoes');

const resposta = () => {
	const res = {};
	res.status = jest.fn(() => res);
	res.json = jest.fn(() => res);
	return res;
};
const corpo = (res) => res.json.mock.calls[0][0];
const status = (res) => (res.status.mock.calls[0] || [200])[0];
const req = (extra = {}) => ({ params: {}, query: {}, body: {}, userId: 9, ...extra });

const AULA = { data: '2027-01-11', inicio: '14:00', fim: '16:00', sala: 3 };
const ATIVIDADE = { descricao: 'Oficina', tipo: 95, responsavel: 4, capacidade: 10, valor: '150,50', aulas: [AULA] };
const cadastrosExistem = () => respostas.push(
	[/FROM teste_publico\.cad_status WHERE CODIGO/, [{ CODIGO: 95, extra: 'True' }]],
	[/FROM teste_publico\.cad_vend WHERE CODIGO/, [{ CODIGO: 4 }]],
	[/FROM teste_pedagogico\.sala WHERE ID_SALA/, [{ ID_SALA: 3, empresa: 1, nome: 'Sala 3' }]],
	[/FROM teste_publico\.cad_clie WHERE CODIGO/, [{ CODIGO: 7 }]],
);
const inserts = () => mockBanco.query.mock.calls.filter(([sql]) => /INSERT INTO/.test(sql));

beforeEach(() => {
	respostas.length = 0;
	jest.clearAllMocks();
	helper.verificarPermissao.mockImplementation(async () => true);
	filiais.permitidas.mockImplementation(async () => null);
});

describe('definições', () => {
	const { extra_classes: a, extra_matriculas: m } = cadastros.DEFINICOES;

	test('telas, permissão 463 e catálogos registrados', () => {
		expect(a).toMatchObject({ tela: 'pedagogia_extra_classes', item: '463', tabela: 'extra_classe' });
		expect(m).toMatchObject({ tela: 'pedagogia_extra_matriculas', item: '463', tabela: 'extra_classe_matricula' });
		for (const tela of [a.tela, m.tela]) {
			expect(Object.keys(cadastros.telasFiltroSalvo())).toContain(tela);
			expect(Object.keys(cadastros.telasGrid())).toContain(tela);
		}
	});

	test('visibilidade: aulas nas empresas liberadas ou atividade ainda sem aula', async () => {
		expect(await a.restricao(req())).toBe('');
		filiais.permitidas.mockImplementation(async () => [2, 5]);
		const r = await a.restricao(req());
		expect(r).toMatch(/NOT EXISTS/);
		expect(r).toMatch(/LIG_ID_EMPRESA IN \(2,5\)/);
		filiais.permitidas.mockImplementation(async () => []);
		expect(await m.restricao(req())).not.toMatch(/LIG_ID_EMPRESA/);
	});
});

describe('filtros de lista com texto (todas as telas da Pedagogia)', () => {
	test('opção de texto exige valorTexto, para o filtro avançado não responder "Valor inválido"', () => {
		const esperados = {
			turmas: ['andamento', 'dia_semana'], pautas: ['situacao', 'dia_semana'], presencas: ['situacao', 'dia_semana'],
			reposicoes: ['tipo', 'dia_semana', 'presenca'], extra_classes: ['andamento'],
		};
		for (const [chave, campos] of Object.entries(esperados)) {
			const catalogo = cadastros.DEFINICOES[chave].campos();
			for (const campo of campos) expect([chave, campo, catalogo[campo].valorTexto]).toEqual([chave, campo, true]);
		}
	});

	test('atalhos sobre campo sim/não usam os operadores sim e não', () => {
		for (const [chave, def] of Object.entries(cadastros.DEFINICOES)) {
			const catalogo = def.campos();
			for (const atalho of def.atalhos || []) {
				for (const i of atalho.definicao.itens) {
					if (catalogo[i.campo] && catalogo[i.campo].tipo === 'sn') expect([chave, atalho.nome, ['sim', 'nao'].includes(i.operador)]).toEqual([chave, atalho.nome, true]);
				}
			}
		}
	});
});

describe('atividade', () => {
	const gravar = async (body) => {
		const res = resposta();
		await acoes.gravarAtividade(req({ body }), res, 'create');
		return res;
	};

	test('vazia: 422 com a lista e nada gravado', async () => {
		const res = await gravar({ aulas: [] });
		expect(status(res)).toBe(422);
		expect(corpo(res).message).toMatch(/ao menos uma aula/i);
		expect(inserts()).toHaveLength(0);
	});

	test('fim antes do início e aulas sobrepostas', async () => {
		cadastrosExistem();
		const res = await gravar({ ...ATIVIDADE, aulas: [AULA, { ...AULA, inicio: '15:00', fim: '17:00' }, { ...AULA, data: '2027-01-12', inicio: '10:00', fim: '09:00' }] });
		expect(status(res)).toBe(422);
		expect(corpo(res).message).toMatch(/Aula 2: sobrepõe/);
		expect(corpo(res).message).toMatch(/Aula 3: o fim deve ser depois do início/);
	});

	test('sala ocupada pede confirmação e não grava', async () => {
		cadastrosExistem();
		respostas.unshift([/UNION ALL/, [{ tipo: 'turma', nome: 'Informática', nome_sala: 'Sala 3', inicio: '14:00', fim: '15:00' }]]);
		const res = await gravar(ATIVIDADE);
		expect(status(res)).toBe(409);
		expect(corpo(res)).toMatchObject({ precisa_confirmar: true });
		expect(corpo(res).message).toMatch(/turma Informática/);
		expect(inserts()).toHaveLength(0);
	});

	test('aula com chamada não sai nem muda de data', async () => {
		cadastrosExistem();
		respostas.push([/SELECT DISTINCT DATE_FORMAT\(p\.DATA_AULA/, [{ data: '2027-01-11' }, { data: '2027-01-12' }]]);
		const problemas = [];
		const body = { ...ATIVIDADE, aulas: [{ ...AULA, codigo: 1, data: '2027-01-20' }] };
		const v = {
			problema: (t) => problemas.push(t), texto: (c) => body[c], inteiro: (c) => Number(body[c]) || 0, sn: (c, p) => body[c] || p,
			bruto: (c) => String(body[c] ?? ''), lista: (c) => body[c],
		};
		await cadastros.DEFINICOES.extra_classes.montar(body, {
			v, req: req(), PED: 'teste_pedagogico', PUB: 'teste_publico', codigoAtual: 1, consultar: (sql, replacements) => mockBanco.query(sql, { type: 'SELECT', replacements }),
			atual: { tipo: 95, aulas: [{ ...AULA, codigo: 1 }, { ...AULA, codigo: 2, data: '2027-01-12' }] },
		});
		expect(problemas.join('; ')).toMatch(/11\/01\/2027 já tem chamada e não pode mudar de data/);
		expect(problemas.join('; ')).toMatch(/12\/01\/2027 já tem chamada e não pode ser removida/);
	});
});

describe('matrícula', () => {
	const gravar = async (body) => {
		const res = resposta();
		await acoes.gravarMatricula(req({ body: { atividade: 1, pessoa: 7, ...body } }), res, 'create');
		return res;
	};
	const lotada = () => respostas.unshift([/CAPACIDADE capacidade/, [{ nome: 'Palestra', capacidade: 3, matriculas: 3 }]]);

	test('atividade lotada: sem a 463.08, 403 com o caminho', async () => {
		lotada();
		helper.verificarPermissao.mockImplementation(async (c) => c !== '463.08');
		const res = await gravar();
		expect(status(res)).toBe(403);
		expect(corpo(res)).toMatchObject({ permissao: '463.08' });
		expect(corpo(res).message).toMatch(/463/);
		expect(inserts()).toHaveLength(0);
	});

	test('atividade lotada: com a 463.08, pede confirmação', async () => {
		lotada();
		const res = await gravar();
		expect(status(res)).toBe(409);
		expect(corpo(res)).toMatchObject({ precisa_confirmar: true });
		expect(inserts()).toHaveLength(0);
	});

	test('inativa não conferida pela capacidade; sem capacidade não há limite', async () => {
		lotada();
		expect(status(await gravar({ ativo: 'N' }))).not.toBe(409);
		respostas.length = 0;
		respostas.push([/CAPACIDADE capacidade/, [{ nome: 'Livre', capacidade: 0, matriculas: 50 }]]);
		expect(status(await gravar())).not.toBe(409);
	});

	test('atividade concluída e aluno já matriculado: 422', async () => {
		cadastrosExistem();
		respostas.push(
			[/x\.CONCLUIDO concluido/, [{ ID_EXTRA_CLASSE: 1, situacao: 'True', concluido: 'S' }]],
			[/m\.LIG_ID_PESSOA = :p/, [{ codigo: 12 }]],
		);
		const res = await gravar();
		expect(status(res)).toBe(422);
		expect(corpo(res).message).toMatch(/está concluída/);
		expect(corpo(res).message).toMatch(/nº 12/);
	});
});

describe('chamada', () => {
	const alunos = [{ matricula: 1, pessoa: 7, nome: 'Ana', ativo: 'S', chamada: null, presente: '' }, { matricula: 2, pessoa: 8, nome: 'Beto', ativo: 'S', chamada: 5, presente: 'S' }];
	const preparar = () => respostas.push(
		[/ID_REGISTRO codigo/, [{ ...AULA, codigo: 1, nome_sala: 'Sala 3' }]],
		[/p\.ID_CHAMADA chamada/, alunos],
		[/ID_EXTRA_CLASSE codigo, x\.DESCRICAO/, [{ codigo: 1, descricao: 'Oficina', obs: '' }]],
	);
	const lancar = async (body) => {
		const res = resposta();
		await acoes.lancarChamada(req({ params: { id: 1 }, body }), res);
		return res;
	};

	test('data sem aula e aluno sem marcação: 422', async () => {
		preparar();
		expect(status(await lancar({ data: '2027-02-01', presencas: [] }))).toBe(422);
		const res = await lancar({ data: AULA.data, presencas: [{ matricula: 1, presente: 'S' }] });
		expect(status(res)).toBe(422);
		expect(corpo(res).message).toMatch(/Beto/);
		expect(mockBanco.transaction).not.toHaveBeenCalled();
	});

	test('grava a nova, corrige a existente, numa transação, com log', async () => {
		preparar();
		const res = await lancar({ data: AULA.data, presencas: [{ matricula: 1, presente: 'S' }, { matricula: 2, presente: 'N' }] });
		expect(corpo(res)).toMatchObject({ presentes: 1, faltas: 1 });
		expect(mockBanco.transaction).toHaveBeenCalledTimes(1);
		expect(inserts()).toHaveLength(1);
		expect(mockBanco.query.mock.calls.some(([sql]) => /UPDATE teste_pedagogico\.extra_classe_pauta/.test(sql))).toBe(true);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'extra_classe', acao: 'A', antes: { chamada: 'Beto: presente' } }));
	});
});

describe('certificados', () => {
	const pedir = async (ids) => {
		const res = resposta();
		await acoes.certificados(req({ params: { ids } }), res);
		return res;
	};
	test('sem matrícula, acima de 10 e inexistente', async () => {
		expect(status(await pedir(''))).toBe(422);
		expect(status(await pedir('1-2-3-4-5-6-7-8-9-10-11'))).toBe(422);
		expect(status(await pedir('1'))).toBe(404);
	});
	test('aceita hífen e devolve a carga em minutos', async () => {
		respostas.push([/carga_minutos/, [{ matricula: 1, nome: 'Ana', empresa: null, carga_minutos: '690' }, { matricula: 2, nome: 'Beto', empresa: null, carga_minutos: '690' }]]);
		const res = await pedir('1-2');
		expect(corpo(res).map((c) => c.carga_minutos)).toEqual([690, 690]);
	});
});
