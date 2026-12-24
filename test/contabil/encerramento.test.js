/*
 * Testes de Contábil > Competências > Encerrar (services/contabil/encerramento.js e o controller), sem banco: ordem dos
 * meses, contas do encerramento, apuração do resultado, saldos (mensal e anual) e as respostas 403, 404, 409 e 422.
 * Rodar: npx jest test/contabil/encerramento
 */
const mockEstado = { respostas: [], executados: [], liberadas: null, permissoes: new Set() };

jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(),
	escape: (v) => `'${v}'`,
	transaction: jest.fn(async (fn) => fn({ id: 'tx' })),
}));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async (codigo) => mockEstado.permissoes.has(codigo)),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => mockEstado.liberadas),
	condicao: jest.fn(async (req, coluna) => (mockEstado.liberadas ? ` AND ${coluna} IN (${mockEstado.liberadas.join(',')})` : '')),
	liberada: jest.fn(async () => true),
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));

const principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const servico = require('../../services/contabil/encerramento');
const controller = require('../../controllers/contabil/competencia');

const conta = (codigo, cod_contabil, tipo, natureza, extra = {}) => ({ codigo, cod_contabil, nome: `Conta ${codigo}`, ana_sin: 'A', tipo, natureza, ativa: 'S', ...extra });
const PLANO = [
	conta(1, '1', 'A', 'D', { ana_sin: 'S' }), conta(11, '1.1', 'A', 'D'), conta(12, '1.2', 'A', 'D', { ativa: 'N' }),
	conta(2, '2', 'L', 'C', { ana_sin: 'S' }), conta(21, '2.1', 'L', 'C'),
	conta(3, '3', 'R', 'C', { ana_sin: 'S' }), conta(31, '3.1', 'R', 'C'), conta(32, '3.2', 'R', 'D'), conta(39, '3.9', 'R', 'C'),
];
const plano = PLANO.map((c) => ({ ...c, sintetica: c.ana_sin === 'S', ativa: c.ativa === 'S' }));
const CONFIG = { apuracao: 39, resultado: 21, hist_apuracao: 5, hist_resultado: 6 };
const mov = (c, mes, debitos, creditos, encerramento = false) => ({ conta: c, mes, debitos, creditos, encerramento });
const periodos = (...l) => l.map(([periodo, encerrada, lotes = 1]) => ({ periodo, encerrada, lotes, codigo: periodo }));

describe('ordem dos meses', () => {
	test('mensal: primeiro período ou seguinte ao encerrado', () => {
		expect(servico.definirPeriodo({ exercicio: 2026, mes: 3, tipo: 'M', periodos: periodos([202603, false]) })).toMatchObject({ meses: [3], fim: 202603, problemas: [] });
		expect(servico.definirPeriodo({ exercicio: 2026, mes: 3, tipo: 'M', periodos: periodos([202602, true], [202603, false]) }).problemas).toEqual([]);
	});

	test('mensal: mês anterior aberto impede; posterior encerrado também', () => {
		expect(servico.definirPeriodo({ exercicio: 2026, mes: 3, tipo: 'M', periodos: periodos([202512, true], [202601, false], [202602, false], [202603, false]) }).problemas)
			.toEqual([expect.stringContaining('Encerre antes, em ordem: 01/2026, 02/2026')]);
		const r = servico.definirPeriodo({ exercicio: 2026, mes: 3, tipo: 'M', periodos: periodos([202603, false], [202604, true]) });
		expect(r.meses).toEqual([]);
		expect(r.problemas[0]).toContain('encerrada depois deste período (04/2026)');
	});

	test('anual: só os meses ainda não encerrados; o ano anterior aberto impede', () => {
		expect(servico.definirPeriodo({ exercicio: 2026, mes: 5, tipo: 'A', periodos: periodos([202603, true], [202605, false]) }))
			.toMatchObject({ meses: [4, 5, 6, 7, 8, 9, 10, 11, 12], fim: 202612, problemas: [] });
		expect(servico.definirPeriodo({ exercicio: 2026, mes: 5, tipo: 'A', periodos: periodos([202511, false], [202605, false]) }).problemas).toHaveLength(1);
	});
});

describe('contas do encerramento', () => {
	const contas = new Map(plano.map((c) => [c.codigo, c]));
	test.each([
		[{ ...CONFIG }, []],
		[{ ...CONFIG, apuracao: 0 }, ['Informe a conta de apuração']],
		[{ ...CONFIG, apuracao: 99 }, ['não existe no plano']],
		[{ ...CONFIG, apuracao: 3 }, ['sintética']],
		[{ ...CONFIG, resultado: 12 }, ['inativa']],
		[{ ...CONFIG, resultado: 31 }, ['é de resultado']],
		[{ ...CONFIG, apuracao: 21 }, ['precisam ser diferentes']],
	])('%j', (config, esperado) => {
		expect(servico.conferirContas(config, contas)).toEqual(esperado.map((t) => expect.stringContaining(t)));
	});
});

describe('apuração', () => {
	const soma = (l, c) => l.reduce((t, x) => t + (x.credito === c ? x.valor : 0) - (x.debito === c ? x.valor : 0), 0);

	test('lucro: zera cada conta e transfere o resultado; a conta de apuração fica zerada', () => {
		const r = servico.apurar({ plano, meses: [3], config: CONFIG, movimento: [mov(31, 3, 0, 100000), mov(32, 3, 30000, 0), mov(11, 3, 70000, 0)] });
		expect(r).toMatchObject({ total: 70000, credores: 100000, devedores: 30000, anterior: 0 });
		expect(r.lancamentos).toEqual([
			{ debito: 31, credito: 39, valor: 100000, tipo: 'zeramento' },
			{ debito: 39, credito: 32, valor: 30000, tipo: 'zeramento' },
			{ debito: 39, credito: 21, valor: 70000, tipo: 'resultado' },
		]);
		expect(soma(r.lancamentos, 39)).toBe(0);
		expect(soma(r.lancamentos, 21)).toBe(70000);
	});

	test('prejuízo vai a débito da mesma conta', () => {
		const r = servico.apurar({ plano, meses: [3], config: CONFIG, movimento: [mov(32, 3, 5000, 0)] });
		expect(r.lancamentos[1]).toEqual({ debito: 21, credito: 39, valor: 5000, tipo: 'resultado' });
	});

	test('mês já zerado não entra de novo; o que ficou sem zerar entra e é avisado', () => {
		const zerado = servico.apurar({ plano, meses: [3], config: CONFIG, movimento: [mov(31, 2, 0, 900), mov(31, 2, 900, 0, true), mov(31, 3, 0, 100)] });
		expect(zerado).toMatchObject({ total: 100, anterior: 0 });
		const sobra = servico.apurar({ plano, meses: [3], config: CONFIG, movimento: [mov(31, 2, 0, 900), mov(31, 3, 0, 100)] });
		expect(sobra).toMatchObject({ total: 1000, anterior: 900 });
	});

	test('saldo que já estava na conta de apuração também é transferido', () => {
		const r = servico.apurar({ plano, meses: [3], config: CONFIG, movimento: [mov(39, 3, 0, 250)] });
		expect(r.contas).toEqual([]);
		expect(r.lancamentos).toEqual([{ debito: 39, credito: 21, valor: 250, tipo: 'resultado' }]);
	});

	test('sem movimento de resultado: nenhum lançamento', () => {
		expect(servico.apurar({ plano, meses: [3], config: CONFIG, movimento: [mov(11, 3, 10, 0)] }).lancamentos).toEqual([]);
	});
});

describe('saldos', () => {
	const de = (linhas, mes, c) => linhas.find((l) => l.mes === mes && l.conta === c).saldo;

	test('anual: patrimoniais acumulam mês a mês, inativas levam o saldo, sintética soma as analíticas', () => {
		const movimento = [mov(11, 1, 1000, 0), mov(31, 1, 0, 1000), mov(11, 2, 500, 0), mov(31, 2, 0, 500)];
		const { lancamentos } = servico.apurar({ plano, meses: [1, 2], config: CONFIG, movimento });
		const l = servico.calcularSaldos({ plano, anteriores: new Map([[12, -300], [31, 777]]), movimento, lancamentos, meses: [1, 2] });
		expect([de(l, 1, 11), de(l, 2, 11)]).toEqual([-1000, -1500]);
		expect([de(l, 1, 12), de(l, 2, 12)]).toEqual([-300, -300]);
		expect([de(l, 1, 1), de(l, 2, 1)]).toEqual([-1300, -1800]);
		expect([de(l, 1, 21), de(l, 2, 21)]).toEqual([0, 1500]);
		// Resultado: movimento do mês antes do zeramento, sem saldo anterior
		expect([de(l, 1, 31), de(l, 2, 31), de(l, 2, 3)]).toEqual([1000, 500, 500]);
		expect(l).toHaveLength(PLANO.length * 2);
	});
});

// Rotas, com o banco simulado
function responder(regras) {
	principal.query.mockImplementation(async (sql, o = {}) => {
		const texto = sql.replace(/\s+/g, ' ').trim();
		mockEstado.executados.push({ sql: texto, r: o.replacements, transaction: o.transaction });
		const regra = regras.find(([e]) => e.test(texto));
		if (regra) return typeof regra[1] === 'function' ? regra[1](o) : regra[1];
		return o.type === 'INSERT' ? [88, 1] : [];
	});
}
const linha = (d = {}) => ({ codigo: 10, filial: 1, exercicio: 2026, mes: 3, situacao: 'A', data_apuracao: null, data_encerramento: null, data_cadastro: '2026-03-01', empresa_nome: 'Empresa Demo', ...d });
const cenario = ({ comp = linha(), lancamentos = 4, ruins = [], config = CONFIG, credito = 100 } = {}) => [
	[/FROM contabil_competencia cc LEFT JOIN empresas/, comp ? [comp] : []],
	[/^SELECT x\.periodo/, [{ periodo: 202603, codigo: 10, encerrada: 0, lotes: 1 }]],
	[/FROM plano_contabil WHERE CODIGO > 0/, PLANO],
	[/^SELECT ID_CONTA_RESULTADO_EXERCICIO/, [config]],
	[/^SELECT x\.conta, x\.mes/, () => [
		{ conta: 11, mes: 3, encerramento: 0, debitos: credito, creditos: 0 }, { conta: 31, mes: 3, encerramento: 0, debitos: 0, creditos: credito },
	]],
	[/^SELECT m\.ID_MVTO id/, ruins],
	[/^SELECT COUNT\(DISTINCT lo\.ID_LOTE\) lotes/, [{ lotes: 1, lancamentos }]],
];
const chamar = async (acao, body) => {
	const res = { statusCode: 200, corpo: null };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	await controller[acao]({ params: { id: '10' }, body, userId: 1 }, res);
	return res;
};
const escritas = () => mockEstado.executados.filter((e) => /^(INSERT|UPDATE|DELETE)/.test(e.sql));

beforeEach(() => {
	jest.clearAllMocks();
	Object.assign(mockEstado, { executados: [], liberadas: null, permissoes: new Set(['176.01']) });
});

describe('prévia e encerramento', () => {
	test('sem a 176.01: 403 nas duas, sem ler nada', async () => {
		mockEstado.permissoes = new Set(['163.01']);
		expect((await chamar('previaEncerramento')).statusCode).toBe(403);
		const res = await chamar('encerrar', { conferencia: 'x' });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('176 - Apuração de Resultados');
		expect(principal.query).not.toHaveBeenCalled();
	});

	test('competência de empresa não liberada: 404', async () => {
		mockEstado.liberadas = [2];
		responder(cenario({ comp: null }));
		expect((await chamar('previaEncerramento')).statusCode).toBe(404);
	});

	test('já encerrada: 409', async () => {
		responder(cenario({ comp: linha({ situacao: 'E' }) }));
		expect((await chamar('previaEncerramento')).statusCode).toBe(409);
	});

	test('a prévia mostra o resultado e não grava', async () => {
		responder(cenario());
		const res = await chamar('previaEncerramento');
		expect(res.corpo).toMatchObject({ tipo_texto: 'Mensal', meses: ['03/2026'], data_lancamento: '2026-03-31', resultado: 100, resultado_texto: 'Lucro', pode_encerrar: true, problemas: [] });
		expect(res.corpo.contas).toEqual([expect.objectContaining({ codigo: 31, creditos: 100, saldo: 100, saldo_dc: 'C' })]);
		expect(escritas()).toEqual([]);
	});

	test('grava tudo na transação: lote, saldos, situações e a competência seguinte', async () => {
		responder(cenario());
		const { conferencia } = (await chamar('previaEncerramento')).corpo;
		mockEstado.executados = [];
		const res = await chamar('encerrar', { conferencia });
		expect(res.statusCode).toBe(200);
		expect(res.corpo).toMatchObject({ lote: 88, resultado: 100, proxima: '04/2026' });
		expect(res.corpo.message).toContain('lucro de');
		const e = escritas();
		expect(e.every((x) => x.transaction)).toBe(true);
		expect(e.map((x) => x.sql.match(/^(\w+ (?:INTO |FROM )?\w+)/)[1])).toEqual([
			'INSERT INTO contabil_lote', 'INSERT INTO contabil_lote_mvto', 'DELETE FROM contabil_saldos', 'INSERT INTO contabil_saldos',
			'UPDATE contabil_lote_mvto', 'UPDATE contabil_lote', 'UPDATE contabil_competencia', 'INSERT INTO contabil_competencia',
		]);
		expect(e[0].r).toMatchObject({ filial: 1, exercicio: 2026, mes: 3, data: '2026-03-31', total: 200 });
		expect(e[1].r.linhas.map((l) => [l[4], l[8], l[5], l[10]])).toEqual([[31, 39, 100, ''], [39, 21, 100, '']]);
		expect(e[7].r).toMatchObject({ filial: 1, exercicio: 2026, mes: 4, situacao: 'A' });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ acao: 'A', descricao: expect.stringContaining('encerramento: lucro de') }));
	});

	test('mudou depois da prévia: 409; sem prévia: 422; nada gravado', async () => {
		responder(cenario({ lancamentos: 4 }));
		const { conferencia } = (await chamar('previaEncerramento')).corpo;
		responder(cenario({ lancamentos: 5 }));
		expect((await chamar('encerrar', { conferencia })).statusCode).toBe(409);
		expect((await chamar('encerrar', {})).statusCode).toBe(422);
		expect(escritas()).toEqual([]);
	});

	test('lançamento sem conta e contas não configuradas: 422 com todos os problemas', async () => {
		responder(cenario({ ruins: [{ id: 1, lote: 7 }, { id: 2, lote: 7 }], config: null }));
		const previa = (await chamar('previaEncerramento')).corpo;
		expect(previa.pode_encerrar).toBe(false);
		const res = await chamar('encerrar', { conferencia: previa.conferencia });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual([expect.stringContaining('conta de apuração'), expect.stringContaining('lucro ou prejuízo'), expect.stringContaining('2 lançamento(s) sem conta')]);
		expect(escritas()).toEqual([]);
	});

	test('valor que não cabe no banco antigo: 422 e nada gravado', async () => {
		responder([[/information_schema/, [{ tabela: 'contabil_saldos' }]], ...cenario({ credito: 150000000 })]);
		const { conferencia } = (await chamar('previaEncerramento')).corpo;
		const res = await chamar('encerrar', { conferencia });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toContain('ainda não cabem no banco');
		expect(escritas()).toEqual([]);
	});
});
