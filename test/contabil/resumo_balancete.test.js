/*
 * Testes de Contábil > Resumo do balancete (services/contabil/resumo_balancete.js e controllers/contabil/resumo_balancete.js),
 * sem banco: sinal pela natureza, blocos com operação e linha de diferença (a regra do ALAC), sintética somando todas as
 * analíticas abaixo dela sem contar duas vezes no total do bloco, colunas por empresa e total no mensal, por mês no
 * anual, provisório com competência não encerrada, filtros com a lista completa dos problemas, os blocos (validação,
 * inclusão, alteração, exclusão, ordem e auditoria) e as permissões 167.02 e 167.03.
 * Rodar: npx jest test/contabil/resumo_balancete
 */
const mockEstado = { liberadas: null, permissoes: new Set(['167.02', '167.03']), executados: [] };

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
	condicao: jest.fn(async () => (mockEstado.liberadas ? `AND e.FILIAL IN (${mockEstado.liberadas.join(',')})` : '')),
	liberada: jest.fn(async (req, filial) => !mockEstado.liberadas || mockEstado.liberadas.includes(Number(filial))),
}));
jest.mock('../../utils/banco_empresa', () => ({ banco: (nome) => `demo_${nome}`, prefixo: () => 'demo' }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/parametros_cliente', () => ({ empresaDoLogin: jest.fn(async () => null) }));

const principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const resumo = require('../../services/contabil/resumo_balancete');
const controller = require('../../controllers/contabil/resumo_balancete');

const espaco = (s) => s.replace(/\s+/g, ' ').trim();
const req = { userId: 1 };

// Plano: disponível (1.1 > banco e caixa), depósito judicial, provisões (2.1 credoras), contas a pagar e a receber
const PLANO = [
	{ codigo: 11, cod_contabil: '1.1', nome: 'Disponível', ana_sin: 'S', tipo: 'A', natureza: 'D', ativa: 'S' },
	{ codigo: 101, cod_contabil: '1.1.01', nome: 'Banco', ana_sin: 'A', tipo: 'A', natureza: 'D', ativa: 'S' },
	{ codigo: 102, cod_contabil: '1.1.02', nome: 'Caixa', ana_sin: 'A', tipo: 'A', natureza: 'D', ativa: 'S' },
	{ codigo: 110, cod_contabil: '1.10.01', nome: 'Imóveis', ana_sin: 'A', tipo: 'A', natureza: 'D', ativa: 'S' },
	{ codigo: 120, cod_contabil: '1.2.01', nome: 'Depósito judicial', ana_sin: 'A', tipo: 'A', natureza: 'D', ativa: 'S' },
	{ codigo: 130, cod_contabil: '1.3.01', nome: 'Contas a receber', ana_sin: 'A', tipo: 'A', natureza: 'D', ativa: 'S' },
	{ codigo: 201, cod_contabil: '2.1.01', nome: 'Provisão 13º', ana_sin: 'A', tipo: 'P', natureza: 'C', ativa: 'S' },
	{ codigo: 202, cod_contabil: '2.2.01', nome: 'Fornecedores', ana_sin: 'A', tipo: 'P', natureza: 'C', ativa: 'S' },
];

/**
 * Banco simulado. `blocos`: resumo_contabil; `contas`: [bloco, conta]; `saldos`: por empresa, conta → saldo gravado
 * (crédito positivo) na base; `movimento`: por empresa, linhas { conta, mes, debitos, creditos }; `situacoes`: por
 * empresa, mes → status; `base`: competência encerrada (aaaamm) por empresa.
 */
function responder({
	blocos = [], contas = [], saldos = {}, movimento = {}, situacoes = {}, base = {}, empresas = { 1: 'Condomínio', 2: 'Publicidade' },
} = {}) {
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const t = espaco(sql);
		const r = opcoes.replacements || {};
		mockEstado.executados.push({ sql: t, replacements: r });
		if (/FROM empresas e WHERE e\.FILIAL > 0/.test(t)) {
			return Object.entries(empresas).filter(([f]) => !mockEstado.liberadas || mockEstado.liberadas.includes(Number(f)))
				.map(([f, nome]) => ({ valor: Number(f), texto: `${f} - ${nome}` }));
		}
		if (/FROM empresas e WHERE e\.FILIAL IN \(:filiais\)/.test(t)) return r.filiais.map((f) => ({ filial: f, nome: empresas[f] }));
		if (/FROM contabil_competencia WHERE FILIAL = :filial AND EXERCICIO = :exercicio/.test(t)) {
			return Object.entries(situacoes[r.filial] || {}).map(([mes, status]) => ({ mes: Number(mes), status }));
		}
		if (/MAX\(EXERCICIO \* 100 \+ COMPETENCIA\) base/.test(t)) return [{ base: base[r.filial] || null }];
		if (/MAX\(EXERCICIO \* 100 \+ COMPETENCIA\) c/.test(t)) return [{ c: null }];
		if (/FROM contabil_saldos/.test(t)) return Object.entries(saldos[r.filial] || {}).map(([conta, saldo]) => ({ conta: Number(conta), saldo }));
		if (/SUM\(x\.valor\) saldo/.test(t)) return [];
		if (/x\.mes, SUM\(x\.debito\)/.test(t)) return (movimento[r.filial] || []).filter((m) => m.mes >= r.mi && m.mes <= r.mf);
		if (/FROM plano_contabil WHERE CODIGO > 0/.test(t)) return PLANO;
		if (/SELECT CODIGO codigo FROM plano_contabil WHERE CODIGO IN/.test(t)) return PLANO.filter((p) => r.contas.includes(p.codigo)).map((p) => ({ codigo: p.codigo }));
		if (/FROM resumo_contabil b/.test(t)) {
			const ordem = [...blocos].sort((a, b) => a.sequencia - b.sequencia || a.id - b.id);
			return ordem.filter((b) => !r.id || b.id === r.id)
				.map((b) => ({ id: b.id, sequencia: b.sequencia, nome: b.nome, operacao: b.operacao, diferenca: b.diferenca || null, ordem: ordem.indexOf(b) + 1 }));
		}
		if (/FROM resumo_contabil_contas c/.test(t)) return contas.filter(([b]) => !r.id || b === r.id).map(([bloco, conta]) => ({ bloco, conta }));
		if (/LOWER\(TRIM\(BLOCO\)\)/.test(t)) return blocos.filter((b) => b.nome.toLowerCase() === r.nome.toLowerCase() && b.id !== r.id).map((b) => ({ id: b.id }));
		if (/COUNT\(\*\) qtd FROM resumo_contabil/.test(t)) return [{ qtd: blocos.length }];
		if (/MAX\(SEQUENCIA\)/.test(t)) return [{ seq: blocos.reduce((m, b) => Math.max(m, b.sequencia), 0) }];
		if (/^INSERT INTO resumo_contabil \(/.test(t)) {
			const id = 50;
			blocos.push({ id, sequencia: r.seq, nome: r.nome, operacao: r.operacao, diferenca: r.diferenca });
			return [id, 1];
		}
		if (/^INSERT INTO resumo_contabil_contas/.test(t)) {
			Object.keys(r).filter((k) => /^c\d+$/.test(k)).forEach((k) => contas.push([r.id, r[k]]));
			return [0, 1];
		}
		if (/^DELETE FROM resumo_contabil_contas/.test(t)) {
			for (let i = contas.length - 1; i >= 0; i--) if (contas[i][0] === r.id) contas.splice(i, 1);
			return [];
		}
		if (/^UPDATE resumo_contabil SET BLOCO/.test(t)) {
			Object.assign(blocos.find((b) => b.id === r.id), { nome: r.nome, operacao: r.operacao, diferenca: r.diferenca });
			return [];
		}
		if (/^UPDATE resumo_contabil SET SEQUENCIA/.test(t)) {
			blocos.find((b) => b.id === r.id).sequencia = r.seq;
			return [];
		}
		if (/^DELETE FROM resumo_contabil/.test(t)) return [];
		throw new Error(`SQL inesperado: ${t}`);
	});
}

// Os seis blocos do ALAC, com a regra que o script preenche
const ALAC = [
	{ id: 1, sequencia: 1, nome: 'Disponível', operacao: '+' },
	{ id: 2, sequencia: 2, nome: 'Depósitos judiciais', operacao: '+' },
	{ id: 3, sequencia: 3, nome: 'Provisões comprometidas', operacao: '-', diferenca: 'Diferença I' },
	{ id: 4, sequencia: 4, nome: 'Contas a pagar', operacao: '-', diferenca: 'Diferença II' },
	{ id: 5, sequencia: 5, nome: 'Fundo de reserva', operacao: 'N' },
	{ id: 6, sequencia: 6, nome: 'Contas a receber', operacao: '+', diferenca: 'Diferença IV' },
];
const CONTAS_ALAC = [[1, 11], [1, 101], [2, 120], [3, 201], [4, 202], [6, 130]];

function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = jest.fn((s) => { res.statusCode = s; return res; });
	res.json = jest.fn((c) => { res.corpo = c; return res; });
	return res;
}

const linhaConta = (dados, conta) => dados.data.find((l) => l.tipo === 'conta' && l.conta === conta);
const linhaDe = (dados, tipo, nome) => dados.data.find((l) => l.tipo === tipo && l.nome === nome);

beforeEach(() => {
	mockEstado.liberadas = null;
	mockEstado.permissoes = new Set(['167.02', '167.03']);
	mockEstado.executados = [];
	principal.query.mockReset();
	auditoria.registrar.mockClear();
});

describe('cálculo', () => {
	test('sinal pela natureza: positivo do lado natural da conta', () => {
		expect(resumo.pelaNatureza(-1000, 'D')).toBe(1000);
		expect(resumo.pelaNatureza(1000, 'D')).toBe(-1000);
		expect(resumo.pelaNatureza(1000, 'C')).toBe(1000);
	});

	test('mensal: uma coluna por empresa e o total; blocos, diferenças e sintética sem contar duas vezes', async () => {
		responder({
			blocos: ALAC.map((b) => ({ ...b })),
			contas: CONTAS_ALAC.map((c) => [...c]),
			base: { 1: 202602, 2: 202602 },
			// Crédito positivo: banco devedor 1.000 e caixa 200 na empresa 1; banco 500 na 2
			saldos: { 1: { 101: -1000, 102: -200, 110: -9999, 120: -300, 201: 400, 202: 250, 130: -150 }, 2: { 101: -500 } },
			movimento: { 1: [{ conta: 101, mes: 3, debitos: 100, creditos: 0 }], 2: [{ conta: 202, mes: 3, debitos: 0, creditos: 80 }] },
			situacoes: { 1: { 3: 'E' }, 2: { 3: 'A' } },
		});
		const d = await resumo.consultarResumo(req, { modo: 'mensal', exercicio: '2026', mes: '3' });
		expect(d.colunas.map((c) => c.rotulo)).toEqual(['Condomínio', 'Publicidade', 'Total']);
		expect(d.colunas.map((c) => c.provisorio)).toEqual([false, true, true]);
		expect(d.provisorio).toBe(true);
		// Sintética 1.1 soma banco e caixa (não os imóveis 1.10.01); banco aparece também sozinho
		expect(linhaConta(d, 11).valores).toEqual([1300, 500, 1800]);
		expect(linhaConta(d, 101).valores).toEqual([1100, 500, 1600]);
		// Total do bloco: banco uma vez só
		expect(linhaDe(d, 'bloco', 'Disponível').valores).toEqual([1300, 500, 1800]);
		// I = 1 + 2 − 3; II = I − 4; o bloco 5 não entra; IV = II + 6
		expect(linhaDe(d, 'diferenca', 'Diferença I').valores).toEqual([1300 + 300 - 400, 500, 1700]);
		expect(linhaDe(d, 'diferenca', 'Diferença II').valores).toEqual([1200 - 250, 500 - 80, 1370]);
		expect(linhaDe(d, 'diferenca', 'Diferença IV').valores).toEqual([950 + 150, 420, 1520]);
		// Ordem: bloco, contas e a diferença depois do bloco
		expect(d.data.slice(0, 3).map((l) => l.tipo)).toEqual(['bloco', 'conta', 'conta']);
		expect(d.data.findIndex((l) => l.nome === 'Diferença I')).toBe(d.data.findIndex((l) => l.nome === 'Provisões comprometidas') + 2);
		// Nada é gravado
		expect(mockEstado.executados.some((e) => /^(INSERT|UPDATE|DELETE)/.test(e.sql))).toBe(false);
	});

	test('conta com saldo do lado contrário à natureza sai negativa', async () => {
		responder({ blocos: [{ id: 1, sequencia: 1, nome: 'Disponível', operacao: '+' }], contas: [[1, 101]], base: { 1: 202602 }, saldos: { 1: { 101: 700 } } });
		mockEstado.liberadas = [1];
		const d = await resumo.consultarResumo(req, { modo: 'mensal', exercicio: '2026', mes: '3' });
		expect(d.colunas.map((c) => c.rotulo)).toEqual(['Condomínio']);
		expect(linhaConta(d, 101).valores).toEqual([-700]);
	});

	test('anual: uma coluna por mês com a soma das empresas e o saldo acumulado', async () => {
		responder({
			blocos: [{ id: 1, sequencia: 1, nome: 'Disponível', operacao: '+', diferenca: 'Resultado' }],
			contas: [[1, 101]],
			saldos: {},
			movimento: { 1: [{ conta: 101, mes: 1, debitos: 100, creditos: 0 }, { conta: 101, mes: 3, debitos: 0, creditos: 30 }], 2: [{ conta: 101, mes: 2, debitos: 50, creditos: 0 }] },
			situacoes: { 1: { 1: 'E', 2: 'E', 3: 'E' }, 2: { 1: 'E', 2: 'E', 3: 'E' } },
		});
		const d = await resumo.consultarResumo(req, { modo: 'anual', exercicio: '2025' });
		expect(d.colunas).toHaveLength(12);
		expect(linhaConta(d, 101).valores.slice(0, 4)).toEqual([100, 150, 120, 120]);
		expect(linhaDe(d, 'diferenca', 'Resultado').valores.slice(0, 3)).toEqual([100, 150, 120]);
		expect(d.colunas.slice(0, 4).map((c) => c.provisorio)).toEqual([false, false, false, true]);
	});

	test('sem blocos: avisa e não calcula', async () => {
		responder();
		const d = await resumo.consultarResumo(req, { modo: 'mensal', exercicio: '2026', mes: '3' });
		expect(d).toMatchObject({ sem_blocos: true, data: [] });
		expect(mockEstado.executados.some((e) => /contabil_lote/.test(e.sql))).toBe(false);
	});

	test('conta que saiu do plano: aviso e fica fora do total', async () => {
		responder({ blocos: [{ id: 1, sequencia: 1, nome: 'Disponível', operacao: '+' }], contas: [[1, 101], [1, 999]], base: { 1: 202602 }, saldos: { 1: { 101: -10 } } });
		mockEstado.liberadas = [1];
		const d = await resumo.consultarResumo(req, { modo: 'mensal', exercicio: '2026', mes: '3' });
		expect(d.avisos[0]).toContain('999');
		expect(d.data.filter((l) => l.tipo === 'conta')).toHaveLength(1);
		expect(linhaDe(d, 'bloco', 'Disponível').valores).toEqual([10]);
	});
});

describe('filtros', () => {
	test('lista todos os problemas de uma vez', async () => {
		responder();
		await expect(resumo.lerFiltros(req, { exercicio: '26', mes: '13', filiais: '9' })).rejects.toMatchObject({
			tipo: 'invalido',
			detalhes: { erros: ['Informe o exercício (ano com 4 dígitos).', 'Informe o mês da competência (1 a 12).', expect.stringContaining('não está(ão) liberada(s)')] },
		});
	});

	test('empresas escolhidas e só as liberadas', async () => {
		responder();
		mockEstado.liberadas = [2];
		const f = await resumo.lerFiltros(req, { modo: 'anual', exercicio: '2026' });
		expect(f.empresas).toEqual([{ filial: 2, nome: 'Publicidade' }]);
		await expect(resumo.lerFiltros(req, { modo: 'anual', exercicio: '2026', filiais: '1' })).rejects.toThrow('não está(ão) liberada(s)');
	});

	test('sem empresa liberada', async () => {
		responder();
		mockEstado.liberadas = [];
		await expect(resumo.lerFiltros(req, { modo: 'anual', exercicio: '2026' })).rejects.toThrow('Nenhuma empresa liberada');
	});
});

describe('blocos', () => {
	test('validação lista todos os problemas', async () => {
		responder({ blocos: [{ id: 1, sequencia: 1, nome: 'Disponível', operacao: '+' }] });
		await expect(resumo.validarBloco({ nome: 'disponível', operacao: 'X', diferenca: 'x'.repeat(81), contas: [101, 999, 'a'] })).rejects.toMatchObject({
			detalhes: {
				erros: [
					expect.stringContaining('como o bloco entra'),
					expect.stringContaining('até 80'),
					'Há conta inválida na lista.',
					'Já existe um bloco com o nome "disponível".',
					expect.stringContaining('999'),
				],
			},
		});
		await expect(resumo.validarBloco({})).rejects.toThrow('Informe o nome do bloco.');
	});

	test('textos cabem nas colunas latin1: traço tipográfico vira "-"', async () => {
		responder();
		const d = await resumo.validarBloco({ nome: '  Contas  a pagar ', operacao: '-', diferenca: 'Diferença II = I \u2212 contas a pagar \u{1F600}', contas: [202] });
		expect(d).toMatchObject({ nome: 'Contas a pagar', diferenca: 'Diferença II = I - contas a pagar' });
	});

	test('inclusão: no fim da ordem, contas sem repetir e auditoria', async () => {
		const blocos = [{ id: 1, sequencia: 4, nome: 'Disponível', operacao: '+' }];
		const contas = [];
		responder({ blocos, contas });
		const res = resposta();
		await controller.incluir({ ...req, body: { nome: 'Contas a pagar', operacao: '-', diferenca: 'Diferença II', contas: [202, 202, 201] } }, res);
		expect(res.statusCode).toBe(201);
		expect(blocos.find((b) => b.id === 50)).toMatchObject({ sequencia: 5, operacao: '-', diferenca: 'Diferença II' });
		expect(res.corpo.ordem).toBe(2);
		expect(contas).toEqual([[50, 202], [50, 201]]);
		expect(res.corpo.contas.map((c) => c.conta)).toEqual([201, 202]);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			tabela: 'resumo_contabil', acao: 'I', registroId: 50, depois: expect.objectContaining({ operacao: 'Subtrai do resultado', contas: '2.1.01 Provisão 13º; 2.2.01 Fornecedores' }),
		}));
	});

	test('alteração troca as contas e registra antes e depois; 404 sem o bloco', async () => {
		const blocos = [{ id: 1, sequencia: 1, nome: 'Disponível', operacao: '+' }];
		const contas = [[1, 101]];
		responder({ blocos, contas });
		let res = resposta();
		await controller.alterar({ ...req, params: { id: '1' }, body: { nome: 'Disponível', operacao: '+', contas: [11] } }, res);
		expect(res.statusCode).toBe(200);
		expect(contas).toEqual([[1, 11]]);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			acao: 'A', antes: expect.objectContaining({ contas: '1.1.01 Banco' }), depois: expect.objectContaining({ contas: '1.1 Disponível' }),
		}));
		res = resposta();
		await controller.alterar({ ...req, params: { id: '7' }, body: { nome: 'X' } }, res);
		expect(res.statusCode).toBe(404);
	});

	test('exclusão apaga contas e saldos do desktop do bloco e registra', async () => {
		responder({ blocos: [{ id: 1, sequencia: 1, nome: 'Disponível', operacao: '+' }], contas: [[1, 101]] });
		const res = resposta();
		await controller.excluir({ ...req, params: { id: '1' } }, res);
		expect(res.statusCode).toBe(200);
		const apagados = mockEstado.executados.filter((e) => /^DELETE/.test(e.sql)).map((e) => e.sql.split(' WHERE')[0]);
		expect(apagados).toEqual(['DELETE FROM resumo_contabil_contas', 'DELETE FROM resumo_contabil_saldos', 'DELETE FROM resumo_contabil']);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ acao: 'E', registroId: 1 }));
	});

	test('ordem: exige todos os blocos e registra só os que mudaram', async () => {
		const blocos = [{ id: 1, sequencia: 1, nome: 'A', operacao: '+' }, { id: 2, sequencia: 2, nome: 'B', operacao: '+' }, { id: 3, sequencia: 3, nome: 'C', operacao: '+' }];
		responder({ blocos });
		let res = resposta();
		await controller.ordenar({ ...req, body: { ids: [2, 1] } }, res);
		expect(res.statusCode).toBe(422);
		res = resposta();
		await controller.ordenar({ ...req, body: { ids: [2, 1, 3] } }, res);
		expect(res.corpo.alterados).toBe(2);
		expect(blocos.map((b) => [b.id, b.sequencia])).toEqual([[1, 2], [2, 1], [3, 3]]);
		expect(auditoria.registrar).toHaveBeenCalledTimes(2);
	});
});

describe('permissões', () => {
	test('resumo exige 167.02', async () => {
		responder();
		mockEstado.permissoes = new Set(['167.01', '167.03']);
		const res = resposta();
		await controller.index({ ...req, query: { modo: 'mensal', exercicio: '2026', mes: '3' } }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo).toMatchObject({ permissao: '167.02', message: expect.stringContaining('Resumo do balancete (167.02)') });
	});

	test('blocos abrem com 167.02 ou 167.03; gravar exige 167.03', async () => {
		responder({ blocos: [{ id: 1, sequencia: 1, nome: 'A', operacao: '+' }] });
		mockEstado.permissoes = new Set(['167.02']);
		let res = resposta();
		await controller.blocos(req, res);
		expect(res.statusCode).toBe(200);
		for (const [acao, extra] of [['incluir', { body: { nome: 'B' } }], ['alterar', { params: { id: '1' }, body: { nome: 'B' } }], ['excluir', { params: { id: '1' } }], ['ordenar', { body: { ids: [1] } }]]) {
			res = resposta();
			await controller[acao]({ ...req, ...extra }, res);
			expect(res.statusCode).toBe(403);
			expect(res.corpo.permissao).toBe('167.03');
		}
		expect(mockEstado.executados.some((e) => /^(INSERT|UPDATE|DELETE)/.test(e.sql))).toBe(false);
		mockEstado.permissoes = new Set();
		res = resposta();
		await controller.blocos(req, res);
		expect(res.statusCode).toBe(403);
	});
});
