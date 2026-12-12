/*
 * Testes de Contábil > Balancete (services/contabil/balancete.js e controllers/contabil/balancete.js), sem banco:
 * natureza e nível das contas, conta abaixo da sintética, filtros com a lista completa dos problemas (empresa obrigatória
 * e liberada, exercício, mês), o cálculo mensal (saldo anterior, débitos, créditos e saldo atual; resultado partindo do
 * zero ou acumulando; sintéticas somando as analíticas; contas zeradas, inativas e desmarcadas; tipo de conta; totais
 * e movimento fora do balancete), o anual (saldo no fim de cada mês e o último mês), que nada é gravado e a permissão
 * 167.01.
 * Rodar: npx jest test/contabil/balancete
 */
const mockEstado = { executados: [], liberadas: null, permissoes: new Set(['167.01']) };

jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(),
	escape: (v) => `'${String(v).replace(/'/g, "\\'")}'`,
	transaction: jest.fn(async (fn) => fn({ id: 'tx' })),
}));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async (codigo) => mockEstado.permissoes.has(codigo)),
}));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => mockEstado.liberadas),
	condicao: jest.fn(async () => ''),
	liberada: jest.fn(async (req, filial) => !mockEstado.liberadas || mockEstado.liberadas.includes(Number(filial))),
}));
jest.mock('../../utils/banco_empresa', () => ({ banco: (nome) => `demo_${nome}`, prefixo: () => 'demo' }));

const principal = require('../../databases/sq_principal');
const balancete = require('../../services/contabil/balancete');
const controller = require('../../controllers/contabil/balancete');

const espaco = (s) => s.replace(/\s+/g, ' ').trim();
const req = { userId: 1 };

// Plano do teste: ativo (1 > 1.1 > banco e caixa), passivo (2 > fornecedores), resultado (3 > receita e despesa)
const PLANO = [
	{ codigo: 1, cod_contabil: '1', nome: 'Ativo', ana_sin: 'S', tipo: 'A', natureza: 'D', ativa: 'S' },
	{ codigo: 11, cod_contabil: '1.1', nome: 'Ativo circulante', ana_sin: 'S', tipo: 'A', natureza: 'D', ativa: 'S' },
	{ codigo: 101, cod_contabil: '1.1.01', nome: 'Banco', ana_sin: 'A', tipo: 'A', natureza: 'D', ativa: 'S' },
	{ codigo: 102, cod_contabil: '1.1.02', nome: 'Caixa', ana_sin: 'A', tipo: 'A', natureza: 'D', ativa: 'S' },
	{ codigo: 110, cod_contabil: '1.10', nome: 'Ativo não circulante', ana_sin: 'S', tipo: 'A', natureza: 'D', ativa: 'S' },
	{ codigo: 111, cod_contabil: '1.10.01', nome: 'Imóveis', ana_sin: 'A', tipo: 'A', natureza: 'D', ativa: 'S' },
	{ codigo: 2, cod_contabil: '2', nome: 'Passivo', ana_sin: 'S', tipo: 'P', natureza: 'C', ativa: 'S' },
	{ codigo: 201, cod_contabil: '2.1.01', nome: 'Fornecedores', ana_sin: 'A', tipo: 'P', natureza: null, ativa: 'S' },
	{ codigo: 3, cod_contabil: '3', nome: 'Resultado', ana_sin: 'S', tipo: 'R', natureza: 'C', ativa: 'S' },
	{ codigo: 301, cod_contabil: '3.1.01', nome: 'Receita de vendas', ana_sin: 'A', tipo: 'R', natureza: 'C', ativa: 'S' },
	{ codigo: 302, cod_contabil: '3.2.01', nome: 'Despesas gerais', ana_sin: 'A', tipo: 'R', natureza: 'D', ativa: 'S' },
	{ codigo: 303, cod_contabil: '3.2.02', nome: 'Conta antiga', ana_sin: 'A', tipo: 'R', natureza: 'D', ativa: 'N' },
];

/**
 * Banco simulado. `base`: última competência encerrada (aaaamm); `gravados`: contabil_saldos (conta → saldo com crédito
 * positivo); `antes`: lançamentos entre a base e o período (conta → saldo); `movimento`: linhas { conta, mes, debitos,
 * creditos }; `situacoes`: competências do exercício (mes → status).
 */
function responder({ base = 0, gravados = {}, antes = {}, movimento = [], situacoes = {}, estrutura = 'M', empresas = { 1: 'Empresa Demo' } } = {}) {
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const t = espaco(sql);
		const r = opcoes.replacements || {};
		mockEstado.executados.push({ sql: t, replacements: r });
		if (/FROM empresas e WHERE e\.FILIAL = :filial/.test(t)) return empresas[r.filial] ? [{ filial: r.filial, nome: empresas[r.filial] }] : [];
		if (/FROM contabil_estrutura/.test(t)) return [{ tipo: estrutura }];
		if (/FROM contabil_competencia WHERE FILIAL = :filial AND EXERCICIO = :exercicio/.test(t)) {
			return Object.entries(situacoes).map(([mes, status]) => ({ mes: Number(mes), status }));
		}
		if (/MAX\(EXERCICIO \* 100 \+ COMPETENCIA\) base/.test(t)) return [{ base: base || null }];
		if (/FROM plano_contabil/.test(t)) return PLANO;
		if (/FROM contabil_saldos/.test(t)) return Object.entries(gravados).map(([conta, saldo]) => ({ conta: Number(conta), saldo }));
		if (/SUM\(x\.valor\) saldo/.test(t)) return Object.entries(antes).map(([conta, saldo]) => ({ conta: Number(conta), saldo }));
		if (/x\.mes, SUM\(x\.debito\)/.test(t)) return movimento.filter((m) => m.mes >= r.mi && m.mes <= r.mf);
		throw new Error(`SQL inesperado: ${t}`);
	});
}

const linha = (dados, conta) => dados.data.find((l) => l.conta === conta);

beforeEach(() => {
	mockEstado.executados = [];
	mockEstado.liberadas = null;
	mockEstado.permissoes = new Set(['167.01']);
	principal.query.mockReset();
});

describe('apoio', () => {
	test('natureza: a do plano; sem ela, passivo e patrimônio líquido credores e as demais devedoras', () => {
		expect(balancete.natureza({ natureza: 'C', tipo: 'A' })).toBe('C');
		expect(balancete.natureza({ natureza: null, tipo: 'P' })).toBe('C');
		expect(balancete.natureza({ natureza: '', tipo: 'L' })).toBe('C');
		expect(balancete.natureza({ natureza: null, tipo: 'R' })).toBe('D');
	});

	test('nível pelo código e conta abaixo da sintética só com separador depois do código', () => {
		expect(balancete.profundidade('1')).toBe(0);
		expect(balancete.profundidade('01.01.001.002')).toBe(3);
		expect(balancete.abaixoDe('1.1.01', '1.1')).toBe(true);
		expect(balancete.abaixoDe('1.10.01', '1.1')).toBe(false);
		expect(balancete.abaixoDe('1.1', '1.1')).toBe(false);
		expect(balancete.abaixoDe('2.1.01', '1')).toBe(false);
	});

	test('saldo com natureza: crédito positivo; zero fica com a natureza da conta', () => {
		expect(balancete.comNatureza(1050, 'D')).toEqual({ valor: 10.5, dc: 'C' });
		expect(balancete.comNatureza(-1050, 'C')).toEqual({ valor: 10.5, dc: 'D' });
		expect(balancete.comNatureza(0, 'C')).toEqual({ valor: 0, dc: 'C' });
	});

	test('último mês do anual: dezembro nos anos anteriores, o mês atual no ano corrente, nenhum no futuro', () => {
		expect(balancete.ultimoMesDoAnual(2025, '2026-12-11')).toBe(12);
		expect(balancete.ultimoMesDoAnual(2026, '2026-12-11')).toBe(12);
		expect(balancete.ultimoMesDoAnual(2026, '2026-03-02')).toBe(3);
		expect(balancete.ultimoMesDoAnual(2027, '2026-12-11')).toBe(0);
	});
});

describe('filtros', () => {
	test('lista todos os problemas de uma vez', async () => {
		responder();
		await expect(balancete.lerFiltros(req, { exercicio: '26', mes: '13' })).rejects.toMatchObject({
			tipo: 'invalido',
			detalhes: { erros: ['Escolha a empresa.', 'Informe o exercício (ano com 4 dígitos).', 'Informe o mês da competência (1 a 12).'] },
		});
	});

	test('empresa inexistente ou não liberada', async () => {
		responder();
		await expect(balancete.lerFiltros(req, { filial: '9', exercicio: '2026', mes: '3' })).rejects.toThrow('A empresa 9 não existe.');
		mockEstado.liberadas = [2];
		await expect(balancete.lerFiltros(req, { filial: '1', exercicio: '2026', mes: '3' })).rejects.toThrow('não está liberada');
	});

	test('anual dispensa o mês; padrões dos demais filtros', async () => {
		responder();
		const f = await balancete.lerFiltros(req, { filial: '1', exercicio: '2026', modo: 'anual', tipo_conta: '' });
		expect(f).toMatchObject({ filial: 1, modo: 'anual', mes: 0, nivel: 'analitico', tipoConta: 'todas', zeradas: 'N', resultado: 'N' });
	});

	test('tipo de conta inválido', async () => {
		responder();
		await expect(balancete.lerFiltros(req, { filial: '1', exercicio: '2026', mes: '3', tipo_conta: 'X' })).rejects.toThrow('Tipo de conta inválido.');
	});
});

describe('balancete mensal', () => {
	const MARCO = [
		{ conta: 101, mes: 3, debitos: 1000, creditos: 300 },
		{ conta: 201, mes: 3, debitos: 300, creditos: 0 },
		{ conta: 301, mes: 3, debitos: 0, creditos: 1000 },
		{ conta: 302, mes: 3, debitos: 50, creditos: 0 },
		{ conta: 102, mes: 3, debitos: 0, creditos: 50 },
	];

	test('saldo anterior da última competência encerrada + lançamentos depois dela; resultado parte do zero', async () => {
		responder({ base: 202601, gravados: { 101: -500, 201: 800, 301: 400 }, antes: { 101: -200, 302: -30 }, movimento: MARCO, situacoes: { 1: 'E', 3: 'A' } });
		const d = await balancete.consultarBalancete(req, { filial: '1', exercicio: '2026', mes: '3' });
		expect(d).toMatchObject({ competencia: '03/2026', situacao: 'A', situacao_texto: 'Em aberto', base: '01/2026', tipo_competencia: 'M' });
		// Banco: anterior -500 - 200 = 700 D; +300 C - 1000 D = 1.400 D
		expect(linha(d, 101)).toMatchObject({ saldo_anterior: 700, saldo_anterior_dc: 'D', debitos: 1000, creditos: 300, saldo_atual: 1400, saldo_atual_dc: 'D', nivel: 2, sintetica: false });
		// Fornecedores (natureza vazia no plano → credora): 800 C - 300 D = 500 C
		expect(linha(d, 201)).toMatchObject({ natureza: 'C', saldo_anterior: 800, saldo_anterior_dc: 'C', saldo_atual: 500, saldo_atual_dc: 'C' });
		// Resultado parte do zero (o saldo gravado de 400 e os -30 anteriores ficam de fora)
		expect(linha(d, 301)).toMatchObject({ saldo_anterior: 0, saldo_anterior_dc: 'C', saldo_atual: 1000, saldo_atual_dc: 'C' });
		expect(linha(d, 302)).toMatchObject({ saldo_anterior: 0, saldo_atual: 50, saldo_atual_dc: 'D' });
		// Sintéticas: 1.1 soma banco e caixa (não soma 1.10); 1 soma tudo do ativo
		expect(linha(d, 11)).toMatchObject({ sintetica: true, saldo_anterior: 700, saldo_anterior_dc: 'D', debitos: 1000, creditos: 350, saldo_atual: 1350, saldo_atual_dc: 'D' });
		expect(linha(d, 1)).toMatchObject({ saldo_atual: 1350, saldo_atual_dc: 'D', nivel: 0 });
		// Totais fecham (todas as contas)
		expect(d.totais).toEqual({ debitos: 1350, creditos: 1350, diferenca: 0, confere: true, fora: null });
		// Nada é gravado e a competência não é criada
		expect(mockEstado.executados.some((e) => /^(INSERT|UPDATE|DELETE)/i.test(e.sql))).toBe(false);
	});

	test('com "acumular resultado" a conta de resultado leva o saldo anterior', async () => {
		responder({ base: 202601, gravados: { 301: 400 }, antes: { 301: 100 }, movimento: MARCO });
		const d = await balancete.consultarBalancete(req, { filial: '1', exercicio: '2026', mes: '3', resultado: 'S' });
		expect(linha(d, 301)).toMatchObject({ saldo_anterior: 500, saldo_anterior_dc: 'C', saldo_atual: 1500 });
	});

	test('sem competência encerrada, soma todos os lançamentos anteriores', async () => {
		responder({ antes: { 101: -100 }, movimento: [] });
		const d = await balancete.consultarBalancete(req, { filial: '1', exercicio: '2026', mes: '3' });
		const consultaAntes = mockEstado.executados.find((e) => /SUM\(x\.valor\) saldo/.test(e.sql));
		expect(consultaAntes.replacements).toMatchObject({ base: 0, periodo: 202603, filial: 1 });
		expect(mockEstado.executados.some((e) => /FROM contabil_saldos/.test(e.sql))).toBe(false);
		expect(linha(d, 101)).toMatchObject({ saldo_anterior: 100, saldo_atual: 100, saldo_atual_dc: 'D' });
		expect(d.situacao_texto).toBe('Não cadastrada');
		expect(d.base_texto).toMatch(/não há competência encerrada/);
	});

	test('contas zeradas e inativas: só com valor; "zeradas" mostra as ativas sem valor', async () => {
		responder({ movimento: [{ conta: 101, mes: 3, debitos: 10, creditos: 0 }, { conta: 102, mes: 3, debitos: 0, creditos: 10 }] });
		let d = await balancete.consultarBalancete(req, { filial: '1', exercicio: '2026', mes: '3' });
		expect(d.data.map((l) => l.conta)).toEqual([1, 11, 101, 102]);
		d = await balancete.consultarBalancete(req, { filial: '1', exercicio: '2026', mes: '3', zeradas: 'S' });
		expect(d.data.map((l) => l.conta)).toEqual([1, 11, 101, 102, 110, 111, 2, 201, 3, 301, 302]);
		// Conta inativa com movimento aparece
		responder({ movimento: [{ conta: 303, mes: 3, debitos: 5, creditos: 0 }, { conta: 101, mes: 3, debitos: 0, creditos: 5 }] });
		d = await balancete.consultarBalancete(req, { filial: '1', exercicio: '2026', mes: '3' });
		expect(linha(d, 303)).toMatchObject({ ativa: false, saldo_atual: 5, saldo_atual_dc: 'D' });
	});

	test('sintético mostra só as sintéticas; tipo de conta filtra contas e totais', async () => {
		responder({ movimento: MARCO });
		let d = await balancete.consultarBalancete(req, { filial: '1', exercicio: '2026', mes: '3', nivel: 'sintetico' });
		expect(d.data.every((l) => l.sintetica)).toBe(true);
		expect(d.data.map((l) => l.conta)).toEqual([1, 11, 2, 3]);
		d = await balancete.consultarBalancete(req, { filial: '1', exercicio: '2026', mes: '3', tipo_conta: 'R' });
		expect(d.data.map((l) => l.conta)).toEqual([3, 301, 302]);
		expect(d.totais).toMatchObject({ debitos: 50, creditos: 1000, confere: null, fora: null });
	});

	test('movimento em conta fora do balancete entra no aviso e a diferença aparece', async () => {
		responder({ movimento: [{ conta: 101, mes: 3, debitos: 100, creditos: 0 }, { conta: 999, mes: 3, debitos: 0, creditos: 100 }, { conta: 11, mes: 3, debitos: 0, creditos: 0 }] });
		const d = await balancete.consultarBalancete(req, { filial: '1', exercicio: '2026', mes: '3' });
		expect(d.totais).toEqual({ debitos: 100, creditos: 0, diferenca: -100, confere: false, fora: { contas: [999], debitos: 0, creditos: 100 } });
	});
});

describe('balancete anual', () => {
	test('saldo no fim de cada mês, só até o último mês e com a situação dos meses', async () => {
		responder({
			base: 202512, gravados: { 101: -100 }, situacoes: { 1: 'E', 2: 'A' },
			movimento: [{ conta: 101, mes: 1, debitos: 50, creditos: 0 }, { conta: 101, mes: 3, debitos: 0, creditos: 30 }, { conta: 301, mes: 2, debitos: 0, creditos: 70 }, { conta: 102, mes: 2, debitos: 70, creditos: 0 }],
		});
		const d = await balancete.consultarBalancete(req, { filial: '1', exercicio: '2025', modo: 'anual' });
		expect(d.ultimo_mes).toBe(12);
		expect(d.periodo_texto).toBe('Exercício 2025');
		expect(linha(d, 101).meses.slice(0, 4)).toEqual([-150, -150, -120, -120]);
		expect(linha(d, 101).meses).toHaveLength(12);
		expect(linha(d, 101)).toMatchObject({ saldo_atual: 120, saldo_atual_dc: 'D' });
		expect(linha(d, 301).meses.slice(0, 3)).toEqual([0, 70, 70]);
		expect(d.meses[0]).toMatchObject({ rotulo: 'Jan/2025', situacao: 'E', calculado: true });
		expect(d.meses[2]).toMatchObject({ situacao: null, situacao_texto: 'Não cadastrada' });
		const mov = mockEstado.executados.find((e) => /x\.mes, SUM\(x\.debito\)/.test(e.sql));
		expect(mov.replacements).toMatchObject({ mi: 1, mf: 12, exercicio: 2025 });
		const antes = mockEstado.executados.find((e) => /SUM\(x\.valor\) saldo/.test(e.sql));
		expect(antes.replacements).toMatchObject({ periodo: 202501, base: 202512 });
	});
});

describe('controller', () => {
	const resposta = () => {
		const res = { statusCode: 200, corpo: null };
		res.status = (s) => { res.statusCode = s; return res; };
		res.json = (c) => { res.corpo = c; return res; };
		return res;
	};

	test('sem a 167.01 responde 403 com o caminho', async () => {
		mockEstado.permissoes = new Set();
		const res = resposta();
		await controller.index({ userId: 1, query: {} }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo).toMatchObject({ permissao: '167.01' });
		expect(res.corpo.message).toMatch(/167 - Relatório Balancete/);
	});

	test('filtros inválidos respondem 422 com a lista', async () => {
		responder();
		const res = resposta();
		await controller.index({ userId: 1, query: { exercicio: '2026', mes: '3' } }, res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(['Escolha a empresa.']);
	});
});
