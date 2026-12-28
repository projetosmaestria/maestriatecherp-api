const mockQuery = jest.fn();
const mockLiberada = jest.fn();
const mockPermissao = jest.fn();
const mockRegistrar = jest.fn();
jest.mock('../../databases/sq_principal', () => ({ query: (...a) => mockQuery(...a), define: () => ({}), transaction: (f) => f('T') }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: (...a) => mockLiberada(...a) }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: (...a) => mockPermissao(...a) }));
jest.mock('../../utils/auditoria', () => ({ registrar: (...a) => mockRegistrar(...a) }));
jest.mock('../../controllers/contabil/competencia_filtros', () => ({ MESES: [], SQL: { EMPRESA: 'e.EMPRESA' } }));
jest.mock('../../services/contabil/lote', () => {
	class ErroLote extends Error {
		constructor(tipo, mensagem, detalhes) { super(mensagem); this.tipo = tipo; this.detalhes = detalhes; }
	}
	return { ErroLote, opcoes: jest.fn() };
});

const dre = require('../../services/contabil/dre');
const controller = require('../../controllers/contabil/dre');

const conta = (codigo, cod_contabil, nome, ana_sin = 'A', tipo = 'R') => ({ codigo, cod_contabil, nome, tipo, ana_sin, natureza: 'D', ativa: true });
const PLANO = new Map([
	conta(1, '3', 'Receitas', 'S'), conta(2, '3.1', 'Vendas'), conta(3, '3.2', 'Impostos sobre vendas'), conta(4, '4', 'Despesas', 'S'),
	conta(5, '4.1', 'Aluguel'), conta(6, '4.2', 'Juros'), conta(7, '5.1', 'Brindes'), conta(9, '1.1', 'Caixa', 'A', 'A'),
].map((c) => [c.codigo, c]));
const daLinha = (codigo) => { const c = PLANO.get(codigo); return { conta: codigo, cod_contabil: c.cod_contabil, nome: c.nome, sintetica: c.ana_sin === 'S', existe: true }; };
const linha = (id, tipo, nome, contas = []) => ({ id, ordem: id, tipo, tipo_texto: tipo, nome, contas: contas.map(daLinha) });
const LINHAS = [
	linha(1, 'CONTAS', 'Receita bruta', [1]), linha(2, 'CONTAS', 'Deduções', [3]), linha(3, 'SUBTOTAL', 'Receita líquida'),
	linha(4, 'CONTAS', 'Despesas gerais', [4]), linha(5, 'CONTAS', 'Despesas financeiras', [6]), linha(6, 'SUBTOTAL', 'Lucro'),
];
const mov = (atual, anterior = 0) => ({ atual, anterior });
const montar = (movimento) => dre.montar({ linhas: LINHAS, plano: PLANO, movimento: new Map(movimento) });
const valores = (r) => r.linhas.map((l) => l.valor);

beforeEach(() => { jest.clearAllMocks(); mockQuery.mockReset(); mockLiberada.mockResolvedValue(true); mockPermissao.mockResolvedValue(true); });

describe('montar', () => {
	it('soma cada analítica na linha mais próxima e acumula nos subtotais', () => {
		const r = montar([[2, mov(100000, 50000)], [3, mov(-10000)], [5, mov(-20000)], [6, mov(-5000)], [9, mov(77777)]]);
		expect(valores(r)).toEqual([1000, -100, 900, -200, -50, 650]);
		expect(r.linhas[0]).toMatchObject({ anterior: 500, variacao: 100 });
		expect(r.linhas[0].contas).toEqual([{ conta: 2, cod_contabil: '3.1', nome: 'Vendas', valor: 1000, anterior: 500, variacao: 100 }]);
		expect(r.fora).toEqual([]);
		expect(r.totais.dre).toEqual(r.totais.contas);
	});

	it('conta sem linha e lançamento na sintética ficam fora, com o motivo, e não entram no resultado', () => {
		const r = montar([[2, mov(100000)], [7, mov(-3000)], [4, mov(-1000)]]);
		expect(r.fora.map((c) => [c.conta, c.valor, c.motivo])).toEqual([[4, -10, 'lançamento em conta sintética'], [7, -30, 'sem linha no DRE']]);
		expect(r.totais).toMatchObject({ dre: { valor: 1000 }, contas: { valor: 960 }, fora: { valor: -40 } });
	});

	it('a variação usa o módulo do ano anterior e fica vazia sem base', () => {
		const r = montar([[2, mov(5000, -10000)], [5, mov(-100, 0)]]);
		expect(r.linhas[0].variacao).toBe(150);
		expect(r.linhas[3].variacao).toBeNull();
	});

	it('conta zerada nos dois períodos não aparece', () => {
		expect(montar([[7, mov(0, 0)], [2, mov(0, 0)]])).toMatchObject({ fora: [], linhas: [{ contas: [] }, {}, {}, {}, {}, {}] });
	});
});

describe('período', () => {
	const f = { de: 1, ate: 3 };
	it.each([
		['todos encerrados', [[1, 'E'], [2, 'E'], [3, 'E']], true, false],
		['um aberto', [[1, 'E'], [2, 'A'], [3, 'E']], true, true],
		['falta mês depois do último encerrado', [[1, 'E'], [2, 'E']], true, true],
		['começou no meio', [[3, 'E']], true, false],
		['sem competência e com valor', [], true, true],
		['sem competência e sem valor', [], false, false],
	])('%s', (_, situacoes, temValor, esperado) => expect(dre.provisorio(new Map(situacoes), f, temValor)).toBe(esperado));

	it('texto', () => {
		expect(dre.textoPeriodo({ periodo: 'mes', de: 3, ate: 3 }, 2026)).toBe('03/2026');
		expect(dre.textoPeriodo({ periodo: 'acumulado', de: 1, ate: 11 }, 2026)).toBe('01 a 11/2026');
		expect(dre.textoPeriodo({ periodo: 'anual', de: 1, ate: 12 }, 2025)).toBe('Exercício 2025');
	});
});

describe('filtros e consulta', () => {
	const banco = (respostas = {}) => mockQuery.mockImplementation(async (sql) => {
		for (const [trecho, r] of Object.entries(respostas)) if (sql.includes(trecho)) return r;
		return [];
	});
	it('lista todos os problemas', async () => {
		await expect(dre.lerFiltros({}, { exercicio: 'x', mes: 13, periodo: 'constructor' })).rejects.toMatchObject({ tipo: 'invalido', detalhes: { erros: expect.any(Array) } });
		await dre.lerFiltros({}, { exercicio: 'x', mes: 13, periodo: 'constructor' }).catch((e) => expect(e.detalhes.erros).toHaveLength(4));
	});
	it('recusa a empresa não liberada', async () => {
		banco({ empresas: [{ filial: 2, codigo: 2, nome: 'Exemplo' }] });
		mockLiberada.mockResolvedValue(false);
		await expect(dre.lerFiltros({}, { filial: 2, exercicio: 2026, mes: 3 })).rejects.toThrow('não está liberada');
	});
	it('lê só os lançamentos do período, sem apuração e encerramento', async () => {
		banco({ empresas: [{ filial: 2, codigo: 2, nome: 'Exemplo' }], 'FROM plano_contabil': [...PLANO.values()].map((c) => ({ ...c, natureza: 'D', ativa: 'S' })) });
		const r = await dre.consultarDre({}, { filial: 2, exercicio: 2026, mes: 3, periodo: 'mes' });
		const [sql, { replacements }] = mockQuery.mock.calls.find(([s]) => s.includes('contabil_lote_mvto'));
		expect(sql).toContain("NOT IN ('A', 'E')");
		expect(replacements).toEqual({ filial: 2, ano: 2026, de: 3, ate: 3 });
		expect(r).toMatchObject({ sem_linhas: true, atual: { texto: '03/2026' }, anterior: { texto: '03/2025' } });
	});
});

describe('linhas', () => {
	const PLANO_SQL = [{ codigo: 2, cod: '3.1', nome: 'Vendas', tipo: 'R' }, { codigo: 9, cod: '1.1', nome: 'Caixa', tipo: 'A' }];
	const banco = ({ usadas = [], linhas = [], qtd = 0 } = {}) => mockQuery.mockImplementation(async (sql) => {
		if (sql.startsWith('INSERT INTO contabil_dre_linha')) return [10, 1];
		if (sql.includes('COUNT(*) qtd')) return [{ qtd }];
		if (sql.includes('MAX(SEQUENCIA)')) return [{ seq: 4 }];
		if (sql.includes('JOIN contabil_dre_linha')) return usadas;
		if (sql.includes('CODIGO IN (:contas)')) return PLANO_SQL;
		if (sql.startsWith('SELECT ID id')) return linhas;
		return [];
	});

	it('exige nome e tipo, e recusa conta patrimonial, inexistente ou de outra linha', async () => {
		banco({ usadas: [{ conta: 2, nome: 'Receita bruta' }] });
		await expect(dre.validarLinha({ tipo: 'X', nome: ' ' })).rejects.toMatchObject({ detalhes: { erros: [expect.stringContaining('tipo'), expect.stringContaining('nome')] } });
		await dre.validarLinha({ tipo: 'CONTAS', nome: 'A', contas: [2, 9, 55] }).then(() => { throw new Error('devia falhar'); }, (e) => {
			expect(e.detalhes.erros).toEqual([expect.stringContaining('55'), expect.stringContaining('1.1 Caixa não é de resultado'), expect.stringContaining('já está na linha "Receita bruta"')]);
		});
	});
	it('subtotal não leva contas e a linha de contas pode ficar vazia', async () => {
		banco();
		expect(await dre.validarLinha({ tipo: 'SUBTOTAL', nome: ' Lucro  bruto ', contas: [2] })).toEqual({ tipo: 'SUBTOTAL', nome: 'Lucro bruto', contas: [] });
		expect(await dre.validarLinha({ tipo: 'CONTAS', nome: 'Participações' })).toMatchObject({ contas: [] });
	});
	it('o modelo só entra com o cadastro vazio e segue a ordem da lei', async () => {
		banco({ qtd: 1 });
		await expect(dre.criarModelo()).rejects.toMatchObject({ tipo: 'em_uso' });
		banco();
		await dre.criarModelo();
		expect(mockQuery.mock.calls.filter(([s]) => s.startsWith('INSERT INTO contabil_dre_linha'))).toHaveLength(17);
		expect(dre.MODELO[0].nome).toContain('Receita bruta');
		expect(dre.MODELO[16]).toEqual({ tipo: 'SUBTOTAL', nome: expect.stringContaining('líquido') });
	});
	it('a ordem precisa ter todas as linhas; devolve só as que mudaram', async () => {
		banco({ linhas: [1, 2, 3].map((id) => ({ id, tipo: 'CONTAS', nome: `L${id}` })) });
		await expect(dre.ordenarLinhas({ ids: [1, 2] })).rejects.toMatchObject({ tipo: 'invalido' });
		expect(await dre.ordenarLinhas({ ids: [2, 1, 3] })).toEqual([{ id: 2, nome: 'L2', antes: 2, depois: 1 }, { id: 1, nome: 'L1', antes: 1, depois: 2 }]);
	});
	it('conta usada por outra pessoa ao mesmo tempo vira 422', async () => {
		banco();
		const base = mockQuery.getMockImplementation();
		mockQuery.mockImplementation(async (sql, o) => {
			if (sql.startsWith('INSERT INTO contabil_dre_conta')) throw Object.assign(new Error('dup'), { name: 'SequelizeUniqueConstraintError' });
			return base(sql, o);
		});
		await expect(dre.incluirLinha({ tipo: 'CONTAS', nome: 'A', contas: [2] })).rejects.toMatchObject({ tipo: 'invalido' });
	});
});

describe('controller', () => {
	const chamar = async (acao, req = {}) => {
		const res = { status: jest.fn(() => res), json: jest.fn(() => res) };
		await controller[acao]({ userId: 3, query: {}, params: {}, body: {}, ...req }, res);
		return res;
	};
	it.each([['index', ['167.05']], ['linhas', ['167.05', '167.06']], ['incluir', ['167.06']], ['modelo', ['167.06']], ['alterar', ['167.06']], ['excluir', ['167.06']], ['ordenar', ['167.06']]])('%s responde 403 sem a permissão', async (acao, codigos) => {
		mockPermissao.mockResolvedValue(false);
		const res = await chamar(acao);
		expect(res.status).toHaveBeenCalledWith(403);
		expect(mockPermissao.mock.calls.map(([c]) => c)).toEqual(codigos);
		expect(mockQuery).not.toHaveBeenCalled();
	});
	it('a exclusão registra no log o que havia na linha', async () => {
		mockQuery.mockImplementation(async (sql) => (sql.startsWith('SELECT ID id') ? [{ id: 5, tipo: 'CONTAS', nome: 'Brindes' }] : []));
		await chamar('excluir', { params: { id: '5' } });
		expect(mockRegistrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'contabil_dre_linha', registroId: 5, acao: 'E', antes: expect.objectContaining({ nome: 'Brindes' }) }));
	});
	it('linha inexistente responde 404 e filtro inválido, 422', async () => {
		mockQuery.mockResolvedValue([]);
		expect((await chamar('alterar', { params: { id: '99' } })).status).toHaveBeenCalledWith(404);
		expect((await chamar('index')).status).toHaveBeenCalledWith(422);
	});
});
