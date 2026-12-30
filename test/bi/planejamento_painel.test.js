/*
 * BI > Planejamento estratégico: painel (GET /bi/planejamento/painel) e foto diária.
 * Sem banco: principal.query é simulado (uma "tabela" de fotos em memória) e o cálculo dos indicadores também.
 * Rodar: npx jest test/bi/planejamento_painel
 */
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `demo_${n}`, prefixo: () => 'demo', chave: () => 'demo', config: () => undefined, multiEmpresa: () => false, porEmpresa: (criar) => { const v = criar(); return () => v; }, paraCadaEmpresa: async (rotina) => [await rotina(null)] }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), transaction: jest.fn() }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(), registrarLote: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn() }));
jest.mock('../../services/parametro/empresa', () => ({ liberada: jest.fn() }));
jest.mock('../../services/parametro/perfil_negocio', () => ({ daEmpresa: jest.fn(), existe: jest.fn(), PERFIS: { INDUSTRIA: 'Indústria', VAREJO: 'Varejo e loja virtual' } }));
jest.mock('../../services/bi/planejamento/calcular', () => ({ calcular: jest.fn() }));

const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const empresa = require('../../services/parametro/empresa');
const perfis = require('../../services/parametro/perfil_negocio');
const { calcular } = require('../../services/bi/planejamento/calcular');
const catalogo = require('../../services/bi/planejamento/catalogo');
const comum = require('../../services/bi/planejamento/comum');
const foto = require('../../services/bi/planejamento/foto');
const servico = require('../../services/bi/planejamento/painel');
const controller = require('../../controllers/bi/planejamento');

// O relógio fica fixo em 15/12/2026: o teste não depende do dia em que roda
const HOJE = '2026-12-15';
beforeAll(() => jest.useFakeTimers({ now: new Date(`${HOJE}T12:00:00`), doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask'] }));
afterAll(() => jest.useRealTimers());
// Os erros simulados dos cálculos vão para o console: fora da saída do teste
beforeAll(() => jest.spyOn(console, 'error').mockImplementation(() => {}));
afterAll(() => console.error.mockRestore());

const req = { userId: 7 };
let banco;

/** Banco simulado: empresas, o que a empresa configurou e a tabela das fotos. */
function simularBanco() {
	banco = { fotos: [], indicadores: [], metas: [], pesos: [], empresas: [{ filial: 1, perfil: 'INDUSTRIA' }], gravacoes: 0 };
	principal.query.mockImplementation(async (sql, { replacements: r = {} } = {}) => {
		if (/INSERT INTO demo_principal\.pe_valor_diario/.test(sql)) {
			banco.gravacoes++;
			for (let i = 0; r[`c${i}`] !== undefined; i++) {
				banco.fotos = banco.fotos.filter((f) => !(f.filial === r.filial && f.chave === r[`c${i}`] && f.data === r.data));
				banco.fotos.push({ filial: r.filial, chave: r[`c${i}`], data: r.data, valor: r[`v${i}`] });
			}
			return [];
		}
		if (/FROM demo_principal\.pe_valor_diario v/.test(sql)) {
			const ultimas = new Map();
			for (const f of banco.fotos.filter((x) => x.filial === r.filial && x.data >= r.de && x.data <= r.ate)) {
				const marca = `${f.chave}|${f.data.slice(0, 7)}`;
				if (!ultimas.has(marca) || ultimas.get(marca).data < f.data) ultimas.set(marca, f);
			}
			return [...ultimas.values()].map((f) => ({ chave: f.chave, competencia: f.data.slice(0, 7), valor: f.valor === null ? null : String(f.valor) }));
		}
		if (/FROM demo_principal\.pe_indicador/.test(sql)) return banco.indicadores;
		if (/FROM demo_principal\.pe_meta/.test(sql)) return banco.metas;
		if (/FROM demo_principal\.pe_influencia/.test(sql)) return banco.pesos;
		if (/PERFIL_NEGOCIO IN/.test(sql)) return banco.empresas.filter((e) => r.perfis.includes(e.perfil));
		if (/FROM demo_principal\.empresas/.test(sql)) return banco.empresas.filter((e) => e.filial === r.filial).map((e) => ({ FILIAL: e.filial }));
		throw new Error(`consulta não prevista no teste: ${sql}`);
	});
}

/** Cálculo simulado: receita_liquida vale o dia final do período × 1000; os demais, 10. */
function simularCalculo({ falha = [] } = {}) {
	calcular.mockImplementation(async ({ fim, chaves }) => chaves.map((chave) => (falha.includes(chave)
		? { chave, valor: null, erro: 'falha simulada' }
		: { chave, valor: chave === 'receita_liquida' ? Number(fim.slice(8)) * 1000 : 10 })));
}

beforeEach(() => {
	jest.clearAllMocks();
	simularBanco();
	simularCalculo();
	empresa.liberada.mockResolvedValue(true);
	perfis.daEmpresa.mockResolvedValue('INDUSTRIA');
	perfis.existe.mockResolvedValue(true);
	helper.verificarPermissao.mockResolvedValue(true);
});

const resposta = () => { const res = { status: jest.fn(() => res), json: jest.fn(() => res) }; return res; };

describe('atingimento e situação', () => {
	const maior = { calculo: () => 1, sentido: 'MAIOR' };
	const menor = { calculo: () => 1, sentido: 'MENOR' };

	test('maior é melhor: valor ÷ meta', () => {
		expect(comum.atingimento(120, 100, 'MAIOR')).toBe(120);
		expect(comum.atingimento(95, 100, 'MAIOR')).toBe(95);
		expect(comum.atingimento(1, 3, 'MAIOR')).toBe(33.33);
		expect(comum.situacao(maior, 100, 100)).toBe('NA_META');
		expect(comum.situacao(maior, 90, 100)).toBe('ATENCAO');
		expect(comum.situacao(maior, 89.99, 100)).toBe('FORA_DA_META');
	});

	test('menor é melhor: meta ÷ valor', () => {
		expect(comum.atingimento(4, 5, 'MENOR')).toBe(125);
		expect(comum.atingimento(10, 5, 'MENOR')).toBe(50);
		expect(comum.situacao(menor, 5, 5)).toBe('NA_META');
		expect(comum.situacao(menor, 5.5, 5)).toBe('ATENCAO'); // 90,91%
		expect(comum.situacao(menor, 6, 5)).toBe('FORA_DA_META'); // 83,33%
	});

	test('sem base para a divisão vale a comparação direta', () => {
		expect(comum.atingimento(0, 5, 'MENOR')).toBe(100); // nenhuma peça perdida, meta de até 5
		expect(comum.atingimento(3, 0, 'MENOR')).toBe(0); // meta zero e houve perda
		expect(comum.atingimento(0, 0, 'MENOR')).toBe(100);
		expect(comum.atingimento(10, 0, 'MAIOR')).toBe(100);
		expect(comum.atingimento(-50, -100, 'MAIOR')).toBe(100); // prejuízo menor que o previsto
		expect(comum.atingimento(-50, 100, 'MAIOR')).toBe(-50);
	});

	test('pendente, sem dados e sem meta vêm antes da conta', () => {
		expect(comum.situacao({ calculo: null, sentido: 'MAIOR' }, 10, 10)).toBe('PENDENTE');
		expect(comum.situacao(maior, null, 10)).toBe('SEM_DADOS');
		expect(comum.situacao(maior, 10, null)).toBe('SEM_META');
		expect(comum.atingimento(null, 10, 'MAIOR')).toBeNull();
		expect(comum.atingimento(10, null, 'MENOR')).toBeNull();
		expect(comum.situacao(maior, 0, 10)).toBe('FORA_DA_META'); // zero é valor, não falta de dados
	});
});

describe('painel', () => {
	test('empresa sem tipo de sistema: responde sem indicadores e sem calcular nada', async () => {
		perfis.daEmpresa.mockResolvedValue('');
		const r = await servico.painel(req, { filial: '1' });
		expect(r).toMatchObject({ filial: 1, competencia: '2026-12', inicio: '2026-12-01', fim: HOJE, perfil: null, perfil_disponivel: false, indicadores: [] });
		expect(r.niveis.map((n) => n.chave)).toEqual(['DIRETORIA', 'GERENCIA', 'SUPERVISAO', 'OPERACAO']);
		expect(r.perspectivas).toHaveLength(4);
		expect(r.resumo).toHaveLength(4);
		expect(r.resumo[0]).toEqual({ nivel: 'DIRETORIA', total: 0, na_meta: 0, atencao: 0, fora_da_meta: 0, sem_meta: 0, sem_dados: 0, pendentes: 0 });
		expect(calcular).not.toHaveBeenCalled();
	});

	test('tipo de sistema ainda sem modelo: perfil preenchido e perfil_disponivel falso', async () => {
		perfis.daEmpresa.mockResolvedValue('VAREJO');
		const r = await servico.painel(req, { filial: 1 });
		expect(r.perfil).toEqual({ chave: 'VAREJO', nome: 'Varejo e loja virtual' });
		expect(r.perfil_disponivel).toBe(false);
		expect(r.indicadores).toEqual([]);
		expect(calcular).not.toHaveBeenCalled();
	});

	test('mês atual calculado na hora; meses fechados pela foto, calculados uma vez só quando faltam', async () => {
		banco.metas = [{ chave: 'receita_liquida', competencia: '2026-12', valor: '20000.0000' }];
		banco.fotos.push({ filial: 1, chave: 'receita_liquida', data: '2026-11-20', valor: 111 }, { filial: 1, chave: 'receita_liquida', data: '2026-11-30', valor: 222 });
		const r = await servico.painel(req, { filial: 1 });

		const receita = r.indicadores.find((i) => i.chave === 'receita_liquida');
		expect(receita).toMatchObject({ nivel: 'DIRETORIA', sentido: 'MAIOR', valor: 15000, meta: 20000, atingimento: 75, situacao: 'FORA_DA_META', pendente: null, responsavel: null });
		expect(receita.historico).toHaveLength(12);
		expect(receita.historico[0]).toEqual({ competencia: '2026-01', valor: 31000 }); // calculado com o mês cheio
		expect(receita.historico[10]).toEqual({ competencia: '2026-11', valor: 222 }); // a última foto do mês, sem recalcular
		expect(receita.historico[11]).toEqual({ competencia: '2026-12', valor: 15000 });

		// 1 cálculo do mês atual (dia 1 até hoje) + 11 meses fechados
		expect(calcular).toHaveBeenCalledTimes(12);
		const periodos = calcular.mock.calls.map(([p]) => `${p.inicio}|${p.fim}`);
		expect(periodos).toContain('2026-12-01|2026-12-15');
		expect(periodos).toContain('2026-02-01|2026-02-28');
		// Em novembro a receita já tinha foto: só os outros indicadores foram calculados
		const novembro = calcular.mock.calls.find(([p]) => p.fim === '2026-11-30')[0];
		expect(novembro.chaves).not.toContain('receita_liquida');
		// O que foi calculado ficou gravado como foto do último dia do mês
		expect(banco.fotos.some((f) => f.chave === 'receita_liquida' && f.data === '2026-01-31' && f.valor === 31000)).toBe(true);
		expect(banco.fotos.some((f) => f.data.startsWith('2026-12'))).toBe(false); // o mês atual não vira foto pelo painel

		// Segunda abertura: só o mês atual é calculado
		calcular.mockClear();
		const gravacoes = banco.gravacoes;
		const de_novo = await servico.painel(req, { filial: 1 });
		expect(calcular).toHaveBeenCalledTimes(1);
		expect(calcular.mock.calls[0][0]).toMatchObject({ perfil: 'INDUSTRIA', filial: 1, inicio: '2026-12-01', fim: HOJE });
		expect(banco.gravacoes).toBe(gravacoes);
		expect(de_novo.indicadores.find((i) => i.chave === 'receita_liquida').historico).toEqual(receita.historico);
	});

	test('pendente não é calculado; inativo sai do painel e das ligações de influência', async () => {
		banco.indicadores = [
			{ id: 1, chave: 'receita_liquida', ativo: 'N', responsavel_id: null },
			{ id: 2, chave: 'entrada_pedidos', ativo: 'S', responsavel_id: 2, nome: 'Carla Menezes Duarte', apelido: 'Carla' },
		];
		banco.pesos = [{ origem: 'margem_contribuicao', destino: 'margem_ebitda', peso: '45.00' }];
		const r = await servico.painel(req, { filial: 1 });
		const chaves = r.indicadores.map((i) => i.chave);
		expect(chaves).not.toContain('receita_liquida');
		expect(r.indicadores).toHaveLength(catalogo.doPerfil('INDUSTRIA').length - 1);

		const pedidos = r.indicadores.find((i) => i.chave === 'entrada_pedidos');
		expect(pedidos.responsavel).toEqual({ id: 2, nome: 'Carla Menezes Duarte' });
		expect(pedidos.influencia).toEqual([]); // só influenciava a receita líquida, que a empresa não acompanha
		expect(pedidos.situacao).toBe('SEM_META');
		expect(r.indicadores.find((i) => i.chave === 'margem_contribuicao').influencia).toEqual([{ destino: 'margem_ebitda', peso: 45, padrao: false }]);
		expect(r.indicadores.find((i) => i.chave === 'cobertura_estoque').influencia).toEqual([{ destino: 'ciclo_financeiro', peso: 50, padrao: true }, { destino: 'geracao_caixa_operacional', peso: 30, padrao: true }]);

		const ebitda = r.indicadores.find((i) => i.chave === 'margem_ebitda');
		expect(ebitda).toMatchObject({ valor: null, situacao: 'PENDENTE', atingimento: null });
		expect(typeof ebitda.pendente).toBe('string');
		expect(ebitda.historico.every((h) => h.valor === null)).toBe(true);
		for (const [p] of calcular.mock.calls) {
			expect(p.chaves).not.toContain('margem_ebitda');
			expect(p.chaves).not.toContain('receita_liquida');
		}

		const diretoria = r.resumo.find((n) => n.nivel === 'DIRETORIA');
		expect(diretoria.total).toBe(r.indicadores.filter((i) => i.nivel === 'DIRETORIA').length);
		expect(diretoria.pendentes).toBeGreaterThan(0);
		expect(r.resumo.reduce((s, n) => s + n.total, 0)).toBe(r.indicadores.length);
		for (const n of r.resumo) expect(n.na_meta + n.atencao + n.fora_da_meta + n.sem_meta + n.sem_dados + n.pendentes).toBe(n.total);
	});

	test('cálculo com erro fica sem dados, não é gravado e não é tentado de novo logo em seguida', async () => {
		simularCalculo({ falha: ['entrada_pedidos'] });
		const r = await servico.painel(req, { filial: 1, competencia: '2026-11' });
		expect(r.fim).toBe('2026-11-30');
		const pedidos = r.indicadores.find((i) => i.chave === 'entrada_pedidos');
		expect(pedidos).toMatchObject({ valor: null, situacao: 'SEM_DADOS' });
		expect(banco.fotos.some((f) => f.chave === 'entrada_pedidos')).toBe(false);
		calcular.mockClear();
		await servico.painel(req, { filial: 1, competencia: '2026-11' });
		expect(calcular).not.toHaveBeenCalled(); // competência fechada: nada do mês atual, e a falha espera para tentar de novo
	});

	test('competência futura não tem valor nem dispara cálculo do que ainda não aconteceu', async () => {
		const r = await servico.painel(req, { filial: 1, competencia: '2027-02' });
		const receita = r.indicadores.find((i) => i.chave === 'receita_liquida');
		expect(receita).toMatchObject({ valor: null, situacao: 'SEM_DADOS' });
		expect(receita.historico[11]).toEqual({ competencia: '2027-02', valor: null });
		expect(receita.historico[10]).toEqual({ competencia: '2027-01', valor: null });
		expect(receita.historico[9]).toEqual({ competencia: '2026-12', valor: 15000 });
		expect(calcular.mock.calls.every(([p]) => p.fim <= HOJE)).toBe(true);
	});

	test('validação e acesso: 422 para empresa ou competência inválida, 404 para empresa não liberada ou inexistente', async () => {
		await expect(servico.painel(req, {})).rejects.toMatchObject({ status: 422 });
		await expect(servico.painel(req, { filial: 'abc' })).rejects.toMatchObject({ status: 422 });
		await expect(servico.painel(req, { filial: 1, competencia: '2026-13' })).rejects.toMatchObject({ status: 422 });
		await expect(servico.painel(req, { filial: 1, competencia: '12/2026' })).rejects.toMatchObject({ status: 422 });
		empresa.liberada.mockResolvedValue(false);
		await expect(servico.painel(req, { filial: 1 })).rejects.toMatchObject({ status: 404 });
		empresa.liberada.mockResolvedValue(true);
		await expect(servico.painel(req, { filial: 99 })).rejects.toMatchObject({ status: 404 });
		expect(calcular).not.toHaveBeenCalled();
	});
});

describe('rota do painel', () => {
	test('sem a permissão 1078.01: 403 com o caminho da permissão, sem consultar nada', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const res = resposta();
		await controller.painel({ userId: 7, query: { filial: '1' } }, res);
		expect(helper.verificarPermissao).toHaveBeenCalledWith('1078.01', 7);
		expect(res.status).toHaveBeenCalledWith(403);
		expect(res.json.mock.calls[0][0].message).toMatch(/Aba CRM e BI &gt; Cadastro &gt; 1078 - Planejamento estratégico &gt; Marcar Consultar \(1078\.01\)/);
		expect(principal.query).not.toHaveBeenCalled();
		expect(calcular).not.toHaveBeenCalled();
	});

	test('com a permissão: 200 com o painel; empresa não liberada: 404; competência inválida: 422 com a lista', async () => {
		let res = resposta();
		await controller.painel({ userId: 7, query: { filial: '1', competencia: '2026-12' } }, res);
		expect(res.status).not.toHaveBeenCalled();
		expect(res.json.mock.calls[0][0]).toMatchObject({ filial: 1, competencia: '2026-12', perfil: { chave: 'INDUSTRIA', nome: 'Indústria' }, perfil_disponivel: true });

		res = resposta();
		await controller.painel({ userId: 7, query: { filial: '1', competencia: 'dezembro' } }, res);
		expect(res.status).toHaveBeenCalledWith(422);
		expect(res.json.mock.calls[0][0].erros).toEqual(['Competência inválida: use o formato AAAA-MM.']);

		empresa.liberada.mockResolvedValue(false);
		res = resposta();
		await controller.painel({ userId: 7, query: { filial: '1' } }, res);
		expect(res.status).toHaveBeenCalledWith(404);
	});
});

describe('foto diária', () => {
	test('gravar: acumulado do mês até o dia, só os indicadores com cálculo, e o que deu erro fica de fora', async () => {
		simularCalculo({ falha: ['entrada_pedidos'] });
		const r = await foto.gravar({ filial: 1, data: '2026-12-14' });
		expect(calcular).toHaveBeenCalledTimes(1);
		const pedido = calcular.mock.calls[0][0];
		expect(pedido).toMatchObject({ perfil: 'INDUSTRIA', filial: 1, inicio: '2026-12-01', fim: '2026-12-14' });
		expect(pedido.chaves).toEqual(foto.calculaveis('INDUSTRIA'));
		expect(pedido.chaves).not.toContain('margem_ebitda');
		expect(r.gravados).toBe(pedido.chaves.length - 1);
		expect(r.erros).toEqual([{ chave: 'entrada_pedidos', erro: 'falha simulada' }]);
		expect(banco.fotos.find((f) => f.chave === 'receita_liquida')).toEqual({ filial: 1, chave: 'receita_liquida', data: '2026-12-14', valor: 14000 });
		// Valores por parâmetro, nunca escritos no SQL
		const [sql, opcoes] = principal.query.mock.calls.find(([s]) => /INSERT INTO demo_principal\.pe_valor_diario/.test(s));
		expect(sql).toMatch(/ON DUPLICATE KEY UPDATE/);
		expect(sql).not.toMatch(/2026-12-14|receita_liquida/);
		expect(opcoes.replacements).toMatchObject({ filial: 1, data: '2026-12-14' });

		// Regravar o mesmo dia troca o valor, sem repetir a linha
		simularCalculo();
		await foto.gravar({ filial: 1, data: '2026-12-14' });
		expect(banco.fotos.filter((f) => f.chave === 'receita_liquida' && f.data === '2026-12-14')).toHaveLength(1);
		expect(banco.fotos.some((f) => f.chave === 'entrada_pedidos')).toBe(true);
	});

	test('gravar: empresa sem perfil ou com perfil sem modelo não calcula nem grava', async () => {
		perfis.daEmpresa.mockResolvedValue('');
		expect(await foto.gravar({ filial: 1, data: '2026-12-14' })).toMatchObject({ perfil: null, gravados: 0 });
		perfis.daEmpresa.mockResolvedValue('VAREJO');
		expect(await foto.gravar({ filial: 1, data: '2026-12-14' })).toMatchObject({ perfil: 'VAREJO', gravados: 0 });
		await expect(foto.gravar({ filial: 1, data: '14/12/2026' })).rejects.toMatchObject({ status: 422 });
		expect(calcular).not.toHaveBeenCalled();
		expect(banco.gravacoes).toBe(0);
	});

	test('gravarTodas: o dia de ontem, só nas empresas ativas com perfil que tem modelo; o erro de uma não para as outras', async () => {
		banco.empresas = [{ filial: 1, perfil: 'INDUSTRIA' }, { filial: 2, perfil: 'VAREJO' }, { filial: 3, perfil: 'ASSINATURA' }, { filial: 4, perfil: 'DISTRIBUICAO' }];
		calcular.mockImplementation(async ({ filial, chaves }) => {
			if (filial === 3) throw new Error('banco fora do ar');
			return chaves.map((chave) => ({ chave, valor: 1 }));
		});
		const r = await foto.gravarTodas();
		expect(r.map((x) => x.filial)).toEqual([1, 3, 4]);
		expect(r.every((x) => x.data === '2026-12-14')).toBe(true);
		expect(r.find((x) => x.filial === 3)).toMatchObject({ gravados: 0, erros: 1 });
		expect(r.find((x) => x.filial === 4).gravados).toBe(foto.calculaveis('DISTRIBUICAO').length);
		const [sql, opcoes] = principal.query.mock.calls.find(([s]) => /PERFIL_NEGOCIO IN/.test(s));
		expect(sql).toMatch(/SITUACAO/);
		expect(opcoes.replacements.perfis).toEqual(catalogo.PERFIS_DISPONIVEIS);

		// Base sem a coluna do perfil: nada a fazer
		perfis.existe.mockResolvedValue(false);
		expect(await foto.gravarTodas()).toEqual([]);
	});

	test('rotina agendada: uma vez por dia, de madrugada, e nunca com SAX_SEM_CRON', () => {
		jest.isolateModules(() => {
			const agendar = jest.fn(() => ({ stop() {} }));
			jest.doMock('node-cron', () => ({ schedule: agendar }));
			const antes = process.env.SAX_SEM_CRON;
			try {
				process.env.SAX_SEM_CRON = '1';
				expect(require('../../services/bi/planejamento/cron').iniciarCron()).toBeNull();
				expect(agendar).not.toHaveBeenCalled();
				delete process.env.SAX_SEM_CRON;
				const cron = require('../../services/bi/planejamento/cron');
				cron.iniciarCron();
				cron.iniciarCron();
				expect(agendar).toHaveBeenCalledTimes(1);
				expect(agendar.mock.calls[0][0]).toBe('20 2 * * *');
				expect(agendar.mock.calls[0][2]).toMatchObject({ timezone: 'America/Sao_Paulo' });
			} finally {
				if (antes === undefined) delete process.env.SAX_SEM_CRON; else process.env.SAX_SEM_CRON = antes;
			}
		});
	});
});
