/*
 * Testes de Contábil > Relatório razão (services/contabil/razao.js e controllers/contabil/razao.js), sem banco:
 * competência e natureza do saldo, filtros com a lista completa dos problemas (período, datas, empresa exigida e
 * liberada, conta), período pela competência do lote e/ou pelas datas, saldo anterior (última competência encerrada +
 * lançamentos até antes do período; conta de resultado parte do zero), contrapartidas, ordem e busca, razão de uma conta
 * com o saldo depois de cada lançamento, exportação com limite e a permissão 166.01.
 * Rodar: npx jest test/contabil/razao
 */
const mockEstado = { executados: [], liberadas: null, exigir: 'N', permissoes: new Set(['166.01']) };

jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(),
	escape: (v) => `'${String(v).replace(/'/g, "\\'")}'`,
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
	liberada: jest.fn(async (req, filial) => !mockEstado.liberadas || mockEstado.liberadas.includes(Number(filial))),
}));
jest.mock('../../utils/banco_empresa', () => ({ banco: (nome) => `demo_${nome}`, prefixo: () => 'demo' }));

const principal = require('../../databases/sq_principal');
const razao = require('../../services/contabil/razao');
const controller = require('../../controllers/contabil/razao');

const espaco = (s) => s.replace(/\s+/g, ' ').trim();
const req = { userId: 1 };

// Plano de contas do teste: 9102 banco (ativo), 9104 fornecedores (passivo credor), 17 salários e 9106 receita (resultado)
const PLANO = [
	{ codigo: 9102, cod_contabil: '1.1.01.002', nome: 'Banco conta movimento', tipo: 'A', natureza: 'D', ana_sin: 'A' },
	{ codigo: 9104, cod_contabil: '2.1.01.001', nome: 'Fornecedores', tipo: 'P', natureza: 'C', ana_sin: 'A' },
	{ codigo: 17, cod_contabil: '3.1.01.001', nome: 'Salários', tipo: 'R', natureza: 'D', ana_sin: 'A' },
	{ codigo: 9106, cod_contabil: '3.2.01.001', nome: 'Receita de aluguéis', tipo: 'R', natureza: 'C', ana_sin: 'A' },
];

/**
 * Banco simulado. `movimento`: linhas do agrupamento do período (filial, conta, debitos, creditos, quantidade);
 * `pares`: contas das contrapartidas; `bases`: última competência encerrada por empresa; `saldos`: contabil_saldos
 * (conta → saldo com crédito positivo); `antes`: lançamentos entre a base e o período (conta → saldo); `lancamentos`:
 * linhas do razão.
 */
function responder({ movimento = [], pares = [], bases = [], saldos = {}, antes = {}, lancamentos = [], empresas = { 1: 'Empresa Demo', 2: 'Filial Sul' } } = {}) {
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const t = espaco(sql);
		const r = opcoes.replacements || {};
		mockEstado.executados.push({ sql: t, replacements: r });
		if (/SELECT EXIGIR_EMPRESA e FROM parametros/.test(t)) return [{ e: mockEstado.exigir }];
		if (/FROM empresas e WHERE e\.FILIAL = :filial/.test(t)) return empresas[r.filial] ? [{ filial: r.filial, nome: empresas[r.filial] }] : [];
		if (/FROM empresas e WHERE e\.FILIAL IN \(:lista\)/.test(t)) return r.lista.filter((f) => empresas[f]).map((f) => ({ filial: f, nome: empresas[f] }));
		if (/FROM plano_contabil WHERE CODIGO IN/.test(t)) return PLANO.filter((c) => r.lista.includes(c.codigo));
		if (/FROM plano_financeiro WHERE CODIGO IN/.test(t)) return [];
		if (/SELECT DISTINCT x\.filial, x\.conta/.test(t)) return pares;
		if (/GROUP BY x\.filial, x\.conta/.test(t)) {
			if (r.contas) return movimento.filter((m) => r.contas.includes(m.conta));
			if (r.filial_conta !== undefined) return movimento.filter((m) => m.conta === r.conta && m.filial === r.filial_conta);
			return movimento;
		}
		if (/FROM contabil_competencia WHERE STATUS = 'E' AND FILIAL IN/.test(t)) return bases;
		if (/FROM contabil_saldos/.test(t)) return r.contas.filter((c) => saldos[c] !== undefined).map((c) => ({ conta: c, saldo: saldos[c] }));
		if (/SELECT x\.conta, SUM\(x\.valor\) saldo/.test(t)) return r.contas.filter((c) => antes[c] !== undefined).map((c) => ({ conta: c, saldo: antes[c] }));
		if (/ORDER BY lo\.DATA_LANCAMENTO, m\.ID_MVTO/.test(t)) return lancamentos;
		if (/MAX\(EXERCICIO \* 100 \+ COMPETENCIA\) c FROM contabil_competencia/.test(t)) return [{ c: 202609 }];
		return [];
	});
}
const sqls = (re) => mockEstado.executados.filter((e) => re.test(e.sql));

async function erroDe(promessa) {
	try {
		await promessa;
	} catch (e) {
		return e;
	}
	throw new Error('esperava erro');
}

function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
}

beforeEach(() => {
	mockEstado.executados = [];
	mockEstado.liberadas = null;
	mockEstado.exigir = 'N';
	mockEstado.permissoes = new Set(['166.01']);
	principal.query.mockReset();
	responder();
});

describe('competência e natureza do saldo', () => {
	test('lê a competência em AAAA-MM e MM/AAAA', () => {
		expect(razao.lerCompetencia('2026-03')).toBe(202603);
		expect(razao.lerCompetencia('3/2026')).toBe(202603);
		expect(razao.lerCompetencia('03-2026')).toBe(202603);
		expect(razao.lerCompetencia('')).toBe(0);
		expect(razao.lerCompetencia('13/2026')).toBeNaN();
		expect(razao.lerCompetencia('março')).toBeNaN();
	});

	test('saldo com crédito positivo vira valor com D ou C; zero fica com a natureza da conta', () => {
		expect(razao.comNatureza(12550, 'D')).toEqual({ valor: 125.5, dc: 'C' });
		expect(razao.comNatureza(-12550, 'C')).toEqual({ valor: 125.5, dc: 'D' });
		expect(razao.comNatureza(0, 'C')).toEqual({ valor: 0, dc: 'C' });
		expect(razao.comNatureza(0, 'D')).toEqual({ valor: 0, dc: 'D' });
	});
});

describe('filtros', () => {
	test('lista todos os problemas de uma vez', async () => {
		mockEstado.exigir = 'S';
		const erro = await erroDe(razao.lerFiltros(req, { competencia: '13/2026', data_inicial: '2026-03-20', data_final: '2026-03-10', conta: '99999' }));
		expect(erro.tipo).toBe('invalido');
		expect(erro.detalhes.erros).toEqual([
			'Selecione a empresa (o parâmetro "Exigir a empresa nos cadastros" está ligado).',
			'Informe a competência no formato mês/ano (ex.: 03/2026).',
			'A data inicial não pode ser maior que a data final.',
			'A conta 99999 não existe no plano de contas.',
		]);
	});

	test('exige a competência ou o período completo', async () => {
		expect((await erroDe(razao.lerFiltros(req, { filial: '1' }))).detalhes.erros).toEqual(['Informe a competência ou o período (data inicial e final).']);
		expect((await erroDe(razao.lerFiltros(req, { filial: '1', data_inicial: '2026-03-01' }))).detalhes.erros).toEqual(['Informe a data final.']);
	});

	test('empresa inexistente ou não liberada ao usuário', async () => {
		expect((await erroDe(razao.lerFiltros(req, { filial: '7', competencia: '2026-03' }))).detalhes.erros).toEqual(['A empresa 7 não existe.']);
		mockEstado.liberadas = [2];
		expect((await erroDe(razao.lerFiltros(req, { filial: '1', competencia: '2026-03' }))).detalhes.erros)
			.toEqual(['A empresa 1 não está liberada para você (Colaboradores > Liberação de filial).']);
	});

	test('sem "Exigir a empresa", vazio vale todas as liberadas; ordem inválida vira código contábil', async () => {
		const f = await razao.lerFiltros(req, { competencia: '2026-03', ordem: 'xyz', contrapartidas: 'S' });
		expect(f.filial).toBe(0);
		expect(f.ordem).toBe('contabil');
		expect(f.contrapartidas).toBe(false); // só vale com a conta
		expect(f.periodo).toBe(202603);
	});

	test('período pela competência do lote, pelas datas ou pelos dois', () => {
		const comp = { porCompetencia: true, porData: false, competencia: 202603, periodo: 202603 };
		const datas = { porCompetencia: false, porData: true, dataInicial: '2026-03-10', dataFinal: '2026-03-31', periodo: 202603 };
		const ambos = { ...comp, porData: true, dataInicial: '2026-03-10', dataFinal: '2026-03-31' };
		expect(razao.condicaoPeriodo(comp)).toEqual({ sql: 'lo.EXERCICIO = :per_ano AND lo.COMPETENCIA = :per_mes', repl: { per_ano: 2026, per_mes: 3 } });
		expect(razao.condicaoPeriodo(datas).sql).toBe('lo.DATA_LANCAMENTO BETWEEN :per_ini AND :per_fim');
		expect(razao.condicaoPeriodo(ambos).sql).toBe('lo.EXERCICIO = :per_ano AND lo.COMPETENCIA = :per_mes AND lo.DATA_LANCAMENTO BETWEEN :per_ini AND :per_fim');
		// Antes do período: competências anteriores; pelas datas, a data; com os dois, também o começo do mês
		expect(razao.condicaoAntes(comp)).toEqual({ sql: '(lo.EXERCICIO * 100 + lo.COMPETENCIA) < :ant_periodo', repl: { ant_periodo: 202603 } });
		expect(razao.condicaoAntes(datas)).toEqual({ sql: 'lo.DATA_LANCAMENTO < :ant_ini', repl: { ant_ini: '2026-03-10' } });
		expect(razao.condicaoAntes(ambos).sql).toBe('((lo.EXERCICIO * 100 + lo.COMPETENCIA) < :ant_periodo OR ((lo.EXERCICIO * 100 + lo.COMPETENCIA) = :ant_periodo AND lo.DATA_LANCAMENTO < :ant_ini))');
		expect(razao.textoPeriodo({ ...ambos })).toBe('Competência 03/2026, lançamentos de 10/03/2026 a 31/03/2026');
	});
});

describe('resumo por conta', () => {
	const movimento = [
		{ filial: 1, conta: 9102, debitos: 1000, creditos: 250.5, quantidade: 3 },
		{ filial: 1, conta: 17, debitos: 250.5, creditos: 0, quantidade: 1 },
		{ filial: 1, conta: 9106, debitos: 0, creditos: 1000, quantidade: 1 },
	];

	test('saldo anterior: saldo da última competência encerrada + lançamentos depois dela; resultado parte do zero', async () => {
		responder({
			movimento,
			bases: [{ filial: 1, base: 202601 }],
			saldos: { 9102: -5000, 17: -300, 9106: 800 }, // 17 e 9106 são de resultado: o saldo gravado não conta
			antes: { 9102: -1200.25, 9106: 150 },
		});
		const r = await razao.resumo(req, { filial: '1', competencia: '2026-03' });
		const banco = r.data.find((c) => c.conta === 9102);
		// 5.000,00 D gravado em 01/2026 + 1.200,25 D de fev = 6.200,25 D; + 1.000 D − 250,50 C = 6.949,75 D
		expect(banco).toMatchObject({ saldo_anterior: 6200.25, saldo_anterior_dc: 'D', base: '01/2026', debitos: 1000, creditos: 250.5, saldo_final: 6949.75, saldo_final_dc: 'D', quantidade: 3 });
		expect(r.data.find((c) => c.conta === 17)).toMatchObject({ saldo_anterior: 0, saldo_anterior_dc: 'D', saldo_final: 250.5, saldo_final_dc: 'D' });
		expect(r.data.find((c) => c.conta === 9106)).toMatchObject({ saldo_anterior: 150, saldo_anterior_dc: 'C', saldo_final: 1150, saldo_final_dc: 'C' });
		// O texto da origem do saldo anterior diz que a conta de resultado não usa o saldo encerrado
		expect(banco.base_texto).toBe('saldo de 01/2026 + lançamentos até o início do período');
		expect(r.data.find((c) => c.conta === 9106).base_texto).toBe('conta de resultado: lançamentos depois de 01/2026 até o início do período');
		expect(r).toMatchObject({ total: 3, quantidade: 5, debitos: 1250.5, creditos: 1250.5, periodo_texto: 'Competência 03/2026' });

		// Saldo gravado lido na competência da base; lançamentos depois dela e antes do período
		const [gravado] = sqls(/FROM contabil_saldos/);
		expect(gravado.replacements).toMatchObject({ filial: 1, ano: 2026, mes: 1 });
		const [entre] = sqls(/SELECT x\.conta, SUM\(x\.valor\) saldo/);
		expect(entre.sql).toContain('(lo.EXERCICIO * 100 + lo.COMPETENCIA) > :base AND (lo.EXERCICIO * 100 + lo.COMPETENCIA) < :ant_periodo');
		expect(entre.replacements).toMatchObject({ base: 202601, ant_periodo: 202603, filial: 1 });
		const [base] = sqls(/FROM contabil_competencia WHERE STATUS = 'E'/);
		expect(base.replacements).toMatchObject({ periodo: 202603, lista: [1] });
	});

	test('sem competência encerrada soma todos os lançamentos anteriores', async () => {
		responder({ movimento: [movimento[0]], antes: { 9102: 300 } });
		const r = await razao.resumo(req, { filial: '1', competencia: '2026-03' });
		expect(r.data[0]).toMatchObject({ saldo_anterior: 300, saldo_anterior_dc: 'C', base: null, base_texto: 'lançamentos até o início do período' });
		expect(sqls(/FROM contabil_saldos/)).toHaveLength(0);
		expect(sqls(/SUM\(x\.valor\) saldo/)[0].replacements.base).toBe(0);
	});

	test('ordem por código contábil, reduzido ou nome; empresa antes da conta; busca por código ou nome', async () => {
		responder({ movimento: [...movimento, { filial: 2, conta: 9104, debitos: 10, creditos: 0, quantidade: 1 }] });
		const ordem = async (o, extra = {}) => (await razao.resumo(req, { competencia: '2026-03', ordem: o, ...extra })).data.map((c) => `${c.filial}:${c.conta}`);
		expect(await ordem('contabil')).toEqual(['1:9102', '1:17', '1:9106', '2:9104']);
		expect(await ordem('reduzido')).toEqual(['1:17', '1:9102', '1:9106', '2:9104']);
		expect(await ordem('nome')).toEqual(['1:9102', '1:9106', '1:17', '2:9104']);
		expect(await ordem('nome', { texto: 'receita de alugueis' })).toEqual(['1:9106']);
		expect(await ordem('nome', { texto: '9104' })).toEqual(['2:9104']);
		expect(await ordem('nome', { texto: '3.1' })).toEqual(['1:17']);
	});

	test('todas as empresas: só as liberadas ao usuário', async () => {
		mockEstado.liberadas = [1, 3];
		responder({ movimento });
		await razao.resumo(req, { competencia: '2026-03' });
		const [mov] = sqls(/GROUP BY x\.filial, x\.conta/);
		expect(mov.sql).toContain('lo.FILIAL IN (1,3)');
		expect(mov.sql).not.toContain(':emp_filial');
	});

	test('só a conta pedida: a débito e a crédito', async () => {
		responder({ movimento: [movimento[0]] });
		await razao.resumo(req, { filial: '1', competencia: '2026-03', conta: '9102' });
		const [mov] = sqls(/GROUP BY x\.filial, x\.conta/);
		expect(mov.sql).toContain('m.LIG_ID_DEBITO = :conta');
		expect(mov.sql).toContain('m.LIG_ID_CREDITO = :conta');
		expect(mov.replacements).toMatchObject({ conta: 9102, emp_filial: 1 });
	});

	test('com as contrapartidas: as contas dos lançamentos da conta, cada uma com todo o movimento do período', async () => {
		responder({
			pares: [{ filial: 1, conta: 9102 }, { filial: 1, conta: 17 }],
			movimento: [...movimento, { filial: 2, conta: 17, debitos: 5, creditos: 0, quantidade: 1 }],
		});
		const r = await razao.resumo(req, { filial: '1', competencia: '2026-03', conta: '9102', contrapartidas: 'S' });
		expect(r.data.map((c) => `${c.filial}:${c.conta}`)).toEqual(['1:9102', '1:17']);
		const [pares] = sqls(/SELECT DISTINCT x\.filial, x\.conta/);
		expect(pares.sql).toContain('(m.LIG_ID_DEBITO = :conta OR m.LIG_ID_CREDITO = :conta)');
		const [mov] = sqls(/GROUP BY x\.filial, x\.conta/);
		expect(mov.replacements.contas).toEqual([9102, 17]);
	});
});

describe('razão de uma conta', () => {
	const lancamentos = [
		{ numero: 10, filial: 1, lote: 5, debito: 9102, credito: 9106, valor: 1000, complemento: 'Aluguel recebido', historico_padrao: 'Recebimento', historico_lote: 'Lote de março', data_lancamento: '2026-03-05', exercicio: 2026, mes: 3, situacao: 'A' },
		{ numero: 11, filial: 1, lote: 6, debito: 17, credito: 9102, valor: 250.5, complemento: '', historico_padrao: 'Folha de pagamento', historico_lote: 'Lote da folha', data_lancamento: '2026-03-30', exercicio: 2026, mes: 3, situacao: 'E' },
		{ numero: 12, filial: 1, lote: 7, debito: 17, credito: 9102, valor: 0.5, complemento: '', historico_padrao: '', historico_lote: 'Tarifa', data_lancamento: '2026-03-31', exercicio: 2026, mes: 3, situacao: 'A' },
	];

	test('saldo depois de cada lançamento, contrapartida e histórico', async () => {
		responder({ movimento: [{ filial: 1, conta: 9102, debitos: 1000, creditos: 251, quantidade: 3 }], antes: { 9102: 100 }, lancamentos });
		const r = await razao.razaoDaConta(req, '9102', { filial: '1', filial_conta: '1', competencia: '2026-03' });
		expect(r).toMatchObject({ conta: 9102, saldo_anterior: 100, saldo_anterior_dc: 'C', saldo_final: 649, saldo_final_dc: 'D', quantidade: 3 });
		expect(r.lancamentos.map((l) => [l.numero, l.debito, l.credito, l.saldo, l.saldo_dc, l.contrapartida.cod_contabil, l.historico])).toEqual([
			[10, 1000, 0, 900, 'D', '3.2.01.001', 'Aluguel recebido'],
			[11, 0, 250.5, 649.5, 'D', '3.1.01.001', 'Folha de pagamento'], // sem complemento: o histórico padrão
			[12, 0, 0.5, 649, 'D', '3.1.01.001', 'Tarifa'], // sem os dois: o histórico do lote
		]);
		expect(r.lancamentos[1]).toMatchObject({ lote: 6, competencia: '03/2026', situacao: 'E', data_lancamento: '2026-03-30' });
	});

	test('404 para empresa não liberada, empresa diferente do filtro ou conta sem lançamentos', async () => {
		responder({ movimento: [{ filial: 1, conta: 9102, debitos: 1, creditos: 0, quantidade: 1 }] });
		mockEstado.liberadas = [2];
		expect((await erroDe(razao.razaoDaConta(req, '9102', { filial_conta: '1', competencia: '2026-03' }))).tipo).toBe('nao_encontrado');
		mockEstado.liberadas = null;
		expect((await erroDe(razao.razaoDaConta(req, '9102', { filial: '2', filial_conta: '1', competencia: '2026-03' }))).tipo).toBe('nao_encontrado');
		expect((await erroDe(razao.razaoDaConta(req, '9104', { filial_conta: '1', competencia: '2026-03' }))).message).toBe('Conta sem lançamentos no período.');
	});

	test('acima do limite da tela pede um período menor', async () => {
		responder({ movimento: [{ filial: 1, conta: 9102, debitos: 1, creditos: 0, quantidade: razao.MAX_LANCAMENTOS_CONTA + 1 }] });
		const erro = await erroDe(razao.razaoDaConta(req, '9102', { filial_conta: '1', competencia: '2026-03' }));
		expect(erro.tipo).toBe('invalido');
		expect(erro.message).toMatch(/Escolha um período menor ou exporte o razão/);
	});
});

describe('exportação (completo)', () => {
	test('cada lançamento entra nas duas contas do relatório', async () => {
		responder({
			movimento: [{ filial: 1, conta: 9102, debitos: 1000, creditos: 0, quantidade: 1 }, { filial: 1, conta: 9106, debitos: 0, creditos: 1000, quantidade: 1 }],
			lancamentos: [{ numero: 10, filial: 1, lote: 5, debito: 9102, credito: 9106, valor: 1000, complemento: 'Aluguel', data_lancamento: '2026-03-05', exercicio: 2026, mes: 3, situacao: 'A' }],
		});
		const r = await razao.completo(req, { filial: '1', competencia: '2026-03' });
		expect(r.data.map((c) => [c.conta, c.lancamentos.length, c.lancamentos[0].debito, c.lancamentos[0].credito, c.lancamentos[0].contrapartida.codigo])).toEqual([
			[9102, 1, 1000, 0, 9106],
			[9106, 1, 0, 1000, 9102],
		]);
	});

	test('acima do limite responde 422 sem ler os lançamentos', async () => {
		responder({ movimento: [{ filial: 1, conta: 9102, debitos: 1, creditos: 0, quantidade: 30 }] });
		const erro = await erroDe(razao.completo(req, { filial: '1', competencia: '2026-03', limite: '10' }));
		expect(erro.message).toMatch(/tem 30 lançamentos; este formato sai com até 10 por vez/);
		expect(sqls(/ORDER BY lo\.DATA_LANCAMENTO/)).toHaveLength(0);
	});
});

describe('controller e permissão', () => {
	test('sem a 166.01 responde 403 com o caminho', async () => {
		mockEstado.permissoes = new Set();
		const res = resposta();
		await controller.index({ ...req, query: { filial: '1', competencia: '2026-03' } }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('166 - Relatório Razão &gt; Marcar Visualizar (166.01)');
		expect(sqls(/GROUP BY/)).toHaveLength(0);
	});

	test('filtros inválidos respondem 422 com a lista; opções com a competência seguinte à última encerrada', async () => {
		const res = resposta();
		await controller.index({ ...req, query: { filial: '1' } }, res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(['Informe a competência ou o período (data inicial e final).']);

		mockEstado.exigir = 'S';
		const ok = resposta();
		await controller.opcoes({ ...req, query: {} }, ok);
		expect(ok.statusCode).toBe(200);
		expect(ok.corpo.ordens.map((o) => o.valor)).toEqual(['contabil', 'reduzido', 'nome']);
	});
});
