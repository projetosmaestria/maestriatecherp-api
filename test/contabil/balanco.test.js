const mockQuery = jest.fn();
const mockLiberada = jest.fn();
const mockPermissao = jest.fn();
jest.mock('../../databases/sq_principal', () => ({ query: (...a) => mockQuery(...a), define: () => ({}) }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: (...a) => mockLiberada(...a) }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: (...a) => mockPermissao(...a) }));
jest.mock('../../controllers/contabil/competencia_filtros', () => ({ MESES: [], SQL: { EMPRESA: 'e.EMPRESA' } }));
jest.mock('../../services/contabil/lote', () => {
	class ErroLote extends Error {
		constructor(tipo, mensagem, detalhes) { super(mensagem); this.tipo = tipo; this.detalhes = detalhes; }
	}
	return { ErroLote, opcoes: jest.fn() };
});

const balanco = require('../../services/contabil/balanco');
const controller = require('../../controllers/contabil/balanco');

const conta = (codigo, cod_contabil, nome, tipo, ana_sin = 'A', natureza = tipo === 'A' ? 'D' : 'C', ativa = true) => (
	{ codigo, cod_contabil, nome, tipo, ana_sin, natureza, ativa });
const PLANO = [
	conta(1, '1', 'Ativo', 'A', 'S'), conta(2, '1.1', 'Ativo circulante', 'A', 'S'), conta(3, '1.1.01', 'Caixa', 'A'),
	conta(4, '1.1.02', '(-) Provisão para perdas', 'A', 'A', 'C'), conta(5, '1.1.03', 'Bancos', 'A'),
	conta(10, '2', 'Passivo', 'P', 'S'), conta(11, '2.1', 'Passivo circulante', 'P', 'S'), conta(12, '2.1.01', 'Fornecedores', 'P'),
	conta(20, '2.4', 'Patrimônio líquido', 'L', 'S'), conta(21, '2.4.01', 'Capital social', 'L'),
	conta(30, '3', 'Despesas', 'R', 'S', 'D'), conta(31, '3.1', 'Aluguel', 'R', 'A', 'D'), conta(40, '9.1', 'Compensação', 'C'),
];
const lanc = (c, atual, anterior = 0, antigos = 0) => ({ conta: c, atual, anterior, antigos });
const montar = (extra = {}) => balanco.montar({
	plano: PLANO,
	saldos: new Map([[3, -100000], [4, 5000], [12, 30000], [21, 50000], [2, -999999]]),
	saldosAntes: new Map([[3, -50000], [21, 50000]]),
	lancamentos: [lanc(31, 15000), lanc(3, -100000)],
	f: { nivel: 0, zeradas: 'N' },
	...extra,
});
const secao = (r, tipo) => r.secoes.find((s) => s.tipo === tipo);
const linha = (r, tipo, codigo) => secao(r, tipo).linhas.find((l) => l.conta === codigo);

beforeEach(() => { jest.clearAllMocks(); mockQuery.mockReset(); mockLiberada.mockResolvedValue(true); mockPermissao.mockResolvedValue(true); });

describe('montar', () => {
	it('fecha com o resultado do período no patrimônio líquido', () => {
		const r = montar();
		expect(r.totais.saldo).toEqual({ ativo: 950, passivo: 300, patrimonio_liquido: 650, passivo_pl: 950, diferenca: 0, confere: true, fora: 0, sem_explicacao: 0 });
		expect(secao(r, 'L').resultado).toEqual([{ chave: 'exercicio', nome: expect.stringContaining('Resultado do período'), saldo: 150, anterior: 0 }]);
		expect(r.totais.anterior).toMatchObject({ ativo: 500, passivo_pl: 500, confere: true });
	});

	it('mostra a redutora negativa e soma nas sintéticas', () => {
		const r = montar();
		expect(linha(r, 'A', 4).saldo).toBe(-50);
		expect(linha(r, 'A', 1)).toMatchObject({ saldo: 950, anterior: 500, sintetica: true, nivel: 0 });
	});

	it('o passivo não soma o patrimônio líquido que fica abaixo dele no plano', () => {
		const r = montar();
		expect(linha(r, 'P', 10).saldo).toBe(300);
		expect(linha(r, 'L', 20).saldo).toBe(500);
		expect(secao(r, 'P').linhas.some((l) => l.conta === 21)).toBe(false);
	});

	it('nível de detalhe esconde as contas abaixo sem mudar os totais', () => {
		const r = montar({ f: { nivel: 1, zeradas: 'N' } });
		expect(secao(r, 'A').linhas.map((l) => l.conta)).toEqual([1]);
		// o patrimônio líquido não tem sintética de 1º nível: a conta continua visível
		expect(secao(r, 'L').linhas.map((l) => l.conta)).toEqual([21]);
		expect(r.totais.saldo.ativo).toBe(950);
	});

	it('contas zeradas só aparecem quando pedidas, e nunca as inativas', () => {
		expect(linha(montar(), 'A', 5)).toBeUndefined();
		const plano = [...PLANO, conta(6, '1.1.04', 'Antiga', 'A', 'A', 'D', false)];
		const r = montar({ plano, f: { nivel: 0, zeradas: 'S' } });
		expect(linha(r, 'A', 5).saldo).toBe(0);
		expect(linha(r, 'A', 6)).toBeUndefined();
	});

	it('separa o resultado de exercícios anteriores não encerrados', () => {
		const r = montar({ lancamentos: [lanc(31, 15000, -4000, -1000)] });
		expect(secao(r, 'L').resultado).toEqual([
			expect.objectContaining({ chave: 'exercicio', saldo: 150, anterior: -40 }),
			expect.objectContaining({ chave: 'anteriores', saldo: -50, anterior: -10 }),
		]);
	});

	it('encerrado (resultado zerado) não mostra a linha do resultado', () => {
		expect(secao(montar({ lancamentos: [lanc(31, 0)] }), 'L').resultado).toEqual([]);
	});

	it('explica a diferença dos lançamentos em conta sintética, sem plano ou de compensação', () => {
		const r = montar({ lancamentos: [lanc(31, 5000), lanc(2, 7000), lanc(77, 1000), lanc(40, 2000)] });
		expect(r.totais.saldo).toMatchObject({ confere: false, diferenca: 100, fora: 100, sem_explicacao: 0 });
		expect(r.fora.map((x) => [x.conta, x.motivo])).toEqual([
			[2, 'conta sintética'], [40, 'conta de compensação'], [77, 'fora do plano contábil ou sem nome']]);
	});

	it('mostra o que sobra sem explicação', () => {
		expect(montar({ lancamentos: [] }).totais.saldo).toMatchObject({ confere: false, diferenca: 150, fora: 0, sem_explicacao: 150 });
	});
});

describe('conferirPlano', () => {
	const motivos = (plano) => balanco.conferirPlano(plano).map((i) => [i.conta, i.motivo]);

	it('plano bem classificado não gera aviso', () => {
		expect(motivos(PLANO)).toEqual([]);
	});

	it('aponta patrimônio líquido como passivo, grupo de resultado como ativo, natureza e conta sem tipo', () => {
		expect(motivos([
			conta(1, '02.04', 'PATRIMÔNIO LÍQUIDO', 'P', 'S', 'D'), conta(2, '03', 'DEMONSTRATIVO DE RESULTADO', 'A', 'S'),
			conta(3, '03.01', 'Custos fixos', 'R', 'A', 'D'), conta(4, '04', 'Outros', '', 'A', 'D'),
		])).toEqual([[1, 'patrimonio'], [1, 'natureza'], [2, 'resultado'], [4, 'tipo']]);
	});

	it('aponta a conta com tipo diferente do grupo, mas não o patrimônio líquido dentro do passivo', () => {
		expect(motivos([conta(1, '2', 'Passivo', 'P', 'S'), conta(2, '2.1', 'Clientes', 'A'), conta(3, '2.4', 'Reservas', 'L')])).toEqual([[2, 'grupo']]);
	});

	it('receitas diferidas e resultados futuros são passivo mesmo', () => {
		expect(motivos([conta(1, '2.3', 'Resultados futuros', 'P', 'S'), conta(2, '2.5', 'Receitas diferidas', 'P')])).toEqual([]);
	});

	it('não aponta redutora nem participação no capital de outra empresa', () => {
		expect(motivos([conta(1, '1', 'Ativo', 'A', 'S'), conta(2, '1.1', 'Depreciação acumulada', 'A', 'A', 'C'),
			conta(3, '1.2', 'Participação no capital social da controlada', 'A')])).toEqual([]);
	});

	it('marca as contas com saldo', () => {
		const [a] = balanco.conferirPlano([conta(4, '04', 'Outros', '')], new Set([4]));
		expect(a.com_saldo).toBe(true);
	});
});

describe('consultarBalanco e controller', () => {
	const responder = (sql) => {
		if (/FROM empresas/.test(sql)) return [{ filial: 1, nome: 'Empresa' }];
		if (/FROM plano_contabil/.test(sql)) return PLANO.map((c) => ({ ...c, ativa: 'S' }));
		if (/STATUS status/.test(sql)) return [{ mes: 11, status: 'E' }, { mes: 12, status: 'A' }];
		if (/TIPO_COMPETENCIA/.test(sql)) return [{ tipo: 'M' }];
		if (/MAX\(EXERCICIO/.test(sql)) return [{ base: null }];
		if (/antigos/.test(sql)) return [{ conta: 31, antigos: 0, anterior: 0, atual: '-10.00' }];
		if (/GROUP BY x.conta/.test(sql)) return [{ conta: 3, saldo: '-90.00' }, { conta: 21, saldo: '100.00' }];
		return [];
	};
	const res = () => { const r = {}; r.status = jest.fn(() => r); r.json = jest.fn(() => r); return r; };

	it('usa a posição no fim do mês e no fim do exercício anterior', async () => {
		mockQuery.mockImplementation(async (sql) => responder(sql));
		const r = await balanco.consultarBalanco({}, { filial: '1', exercicio: '2026', mes: '2', nivel: '2' });
		expect(r.atual).toMatchObject({ data: '28/02/2026', provisorio: true, situacao_texto: 'Não cadastrada' });
		expect(r.anterior).toMatchObject({ data: '31/12/2025', provisorio: true });
		const periodos = mockQuery.mock.calls.filter(([sql]) => /MAX\(EXERCICIO/.test(sql)).map(([, o]) => o.replacements.periodo);
		expect(periodos.sort()).toEqual([202601, 202603]);
		expect(r.totais.saldo).toMatchObject({ ativo: 90, passivo_pl: 90, confere: true });
	});

	it('exercício anterior sem competência e sem valores não é provisório', async () => {
		mockQuery.mockImplementation(async (sql, o) => {
			if (/STATUS status/.test(sql)) return [];
			if (/GROUP BY x.conta/.test(sql) && !/antigos/.test(sql) && o.replacements.periodo === 202601) return [];
			return responder(sql);
		});
		const r = await balanco.consultarBalanco({}, { filial: '1', exercicio: '2026', mes: '2' });
		expect([r.atual.provisorio, r.anterior.provisorio]).toEqual([true, false]);
	});

	it('competência encerrada não é provisória', async () => {
		mockQuery.mockImplementation(async (sql) => responder(sql));
		expect((await balanco.consultarBalanco({}, { filial: '1', exercicio: '2026', mes: '11' })).atual.provisorio).toBe(false);
	});

	it('422 com todos os problemas dos filtros', async () => {
		const r = res();
		await controller.index({ query: { mes: '13', nivel: 'x' } }, r);
		expect(r.status).toHaveBeenCalledWith(422);
		expect(r.json.mock.calls[0][0].erros).toHaveLength(4);
	});

	it('422 para empresa não liberada', async () => {
		mockQuery.mockImplementation(async (sql) => responder(sql));
		mockLiberada.mockResolvedValue(false);
		await expect(balanco.consultarBalanco({}, { filial: '1', exercicio: '2026', mes: '1' })).rejects.toThrow('não está liberada');
	});

	it('403 com o caminho da permissão 167.04, sem consultar o banco', async () => {
		mockPermissao.mockResolvedValue(false);
		const r = res();
		await controller.index({ query: {}, userId: 3 }, r);
		expect(r.status).toHaveBeenCalledWith(403);
		expect(r.json.mock.calls[0][0].permissao).toBe('167.04');
		expect(mockQuery).not.toHaveBeenCalled();
	});
});
