/*
 * Open Finance: o extrato é lido até o fim, sem limite de páginas. Até 29/12/2026 a leitura parava em 100 páginas de 50, a
 * data da última leitura não avançava e as transações mais antigas nunca chegavam (conta com mais de 5.000 créditos).
 * Sem banco e sem rede (dependências e fetch simulados). Rodar: npx jest test/financeiro/open_finance_paginas
 * Só leitura do provedor pela rotina automática: não há rota nem gravação nova (sem teste de permissão).
 */

const resposta = (status, corpo) => ({ ok: status >= 200 && status < 300, status, statusText: '', headers: { get: () => null }, text: async () => JSON.stringify(corpo) });
const NENHUMA = { code: 404, message: 'Not Found', errors: [{ message: 'Nenhuma transação foi encontrada' }] };

describe('open_finance_service: leitura do extrato sem limite de páginas', () => {
	jest.resetModules();
	const config = { OPEN_FINANCE_URL: 'https://tec', OPEN_FINANCE_CNPJSH: '11222333000181', OPEN_FINANCE_TOKENSH: 'tk' };
	jest.doMock('../../utils/banco_empresa', () => ({
		config: jest.fn((k) => config[k] || ''), porEmpresa: (f) => { const v = f(); return () => v; }, multiEmpresa: () => false, banco: () => 'x_xlog',
	}));
	const banco = { PUB: () => 'x_publico', consultar: jest.fn(), executar: jest.fn(async () => 1) };
	jest.doMock('../../services/financeiro/baixa/banco', () => banco);
	jest.doMock('../../utils/notificacao', () => ({}));
	jest.doMock('../../services/financeiro/conciliacao/extrato', () => ({}));
	jest.doMock('../../services/financeiro/conciliacao/sugestao', () => ({}));
	jest.doMock('../../services/financeiro/conciliacao/saldos', () => ({}));
	jest.doMock('../../services/financeiro/open_finance_empresas', () => ({ listar: () => [], marcarEmpresaAtual: jest.fn() }));
	const aguardarVez = jest.fn(async () => {});
	jest.doMock('../../services/financeiro/open_finance_limites', () => ({
		situacaoSincronizacao: jest.fn(), aguardarVez, INTERVALO_PAGINA_MS: 2000, ESPERA_LIMITE_MS: 61000, ehLimiteProtocolo: () => false, ehLimitePorMinuto: () => false,
	}));
	jest.doMock('../../databases/fachada', () => ({ aoAbrirEmpresa: jest.fn() }));
	const openFinance = require('../../services/financeiro/open_finance_service');
	const { lerTransacoes, transacoesPorProtocolo } = openFinance._interno;

	const gerar = (n, letra) => Array.from({ length: n }, (_, i) => ({ transactionId: `${letra}${i}`, date: '2026-12-28', amount: 1 }));
	const fatia = (lista, pagina) => lista.slice((pagina - 1) * 50, pagina * 50);
	const ler = () => lerTransacoes('hash1', '11222333000181', '2026-10-01', '2026-12-29');
	const unicos = (r) => new Set(r.transacoes.map((x) => x.raw.transactionId)).size;
	let consultas;

	/** TecnoSpeed simulada: crédito e débito paginados em separado; cursor = "p<página>". */
	function tecnospeed({ creditos, debitos, comCursor = true, falharNa = 0 }) {
		let falhou = false;
		global.fetch = jest.fn(async (url) => {
			const q = new URL(url).searchParams;
			consultas.push(q);
			if (q.get('page') && q.get('cursor')) return resposta(422, { message: 'cursor e page juntos' });
			const pagina = q.get('cursor') ? Number(q.get('cursor').slice(1)) : Number(q.get('page'));
			if (pagina === falharNa && !falhou) { falhou = true; return resposta(503, { message: 'indisponível' }); }
			const total = Math.ceil(Math.max(creditos.length, debitos.length) / 50);
			if (pagina > total) return resposta(404, NENHUMA);
			const meta = q.get('cursor') ? {} : { credit: { totalPages: Math.ceil(creditos.length / 50) }, debit: { totalPages: Math.ceil(debitos.length / 50) } };
			if (comCursor) meta.nextCursor = pagina < total ? `p${pagina + 1}` : null;
			return resposta(200, { data: { credit: fatia(creditos, pagina), debit: fatia(debitos, pagina) }, meta });
		});
	}

	beforeEach(() => {
		consultas = [];
		aguardarVez.mockClear();
		jest.spyOn(console, 'warn').mockImplementation(() => {});
		jest.spyOn(console, 'error').mockImplementation(() => {});
	});
	afterEach(() => { jest.restoreAllMocks(); });

	test('mais de 100 páginas pelo cursor: vem tudo, uma chamada por página', async () => {
		tecnospeed({ creditos: gerar(12340, 'c'), debitos: gerar(310, 'd') });
		const r = await ler();
		expect(unicos(r)).toBe(12650);
		expect(r.truncado).toBeUndefined();
		expect(consultas).toHaveLength(247);
		expect(aguardarVez).toHaveBeenCalledTimes(247);
		expect(aguardarVez).toHaveBeenCalledWith('transacoes', 2000);
		expect(consultas[0].get('page')).toBe('1');
		expect(consultas[1].get('page')).toBeNull();
		expect(consultas[1].get('cursor')).toBe('p2');
		expect(new Set(consultas.map((q) => `${q.get('dateStart')}|${q.get('dateEnd')}|${q.get('pageLimit')}`)).size).toBe(1);
	});

	test('resposta sem cursor: segue por número de página até o total', async () => {
		tecnospeed({ creditos: gerar(6000, 'c'), debitos: [], comCursor: false });
		const r = await ler();
		expect(unicos(r)).toBe(6000);
		expect(consultas).toHaveLength(120);
	});

	test('período sem lançamentos: vazio, sem erro', async () => {
		tecnospeed({ creditos: [], debitos: [] });
		expect(await ler()).toEqual({ transacoes: [], consentimento: null, vazio: true });
	});

	test('TecnoSpeed repetindo o cursor: para e marca a leitura como incompleta', async () => {
		global.fetch = jest.fn(async () => resposta(200, { data: { credit: gerar(50, 'c'), debit: [] }, meta: { nextCursor: 'p2' } }));
		const r = await ler();
		expect(r.truncado).toBe(true);
		expect(global.fetch.mock.calls.length).toBeLessThanOrEqual(3);
	});

	test('falha passageira no meio: tenta a mesma página de novo e termina', async () => {
		jest.spyOn(global, 'setTimeout').mockImplementation((f) => { f(); return 0; });
		tecnospeed({ creditos: gerar(500, 'c'), debitos: [], falharNa: 5 });
		const r = await ler();
		expect(unicos(r)).toBe(500);
		expect(consultas).toHaveLength(11);
	});

	test('HTTP 429 no meio: espera 1 minuto e continua da mesma página', async () => {
		const esperas = [];
		jest.spyOn(global, 'setTimeout').mockImplementation((f, ms) => { esperas.push(ms); f(); return 0; });
		global.fetch = jest.fn()
			.mockResolvedValueOnce(resposta(200, { data: { credit: gerar(50, 'c'), debit: [] }, meta: { nextCursor: 'p2' } }))
			.mockResolvedValueOnce(resposta(429, { message: 'Too Many Requests' }))
			.mockResolvedValueOnce(resposta(200, { data: { credit: gerar(10, 'x'), debit: [] }, meta: { nextCursor: null } }));
		const r = await ler();
		expect(unicos(r)).toBe(60);
		expect(esperas).toEqual([61000]);
		expect(global.fetch.mock.calls[2][0]).toBe(global.fetch.mock.calls[1][0]);
	});

	test('recusa da TecnoSpeed no meio (4xx): lança o erro, sem dar o período como lido', async () => {
		global.fetch = jest.fn()
			.mockResolvedValueOnce(resposta(200, { data: { credit: gerar(50, 'c'), debit: [] }, meta: { nextCursor: 'p2' } }))
			.mockResolvedValueOnce(resposta(401, { message: 'credencial' }));
		await expect(ler()).rejects.toMatchObject({ statusHttp: 401 });
		expect(global.fetch).toHaveBeenCalledTimes(2);
	});

	test('protocolo: mais de 100 páginas também vêm inteiras; recusa no meio fica incompleta', async () => {
		const creditos = gerar(5500, 'c');
		global.fetch = jest.fn(async (url) => {
			const pagina = Number(new URL(url).searchParams.get('page'));
			return resposta(200, { statement: { status: 'SUCCESS', totalPages: 110 }, data: { credit: fatia(creditos, pagina), debit: [] } });
		});
		const r = await transacoesPorProtocolo('u1', '11222333000181');
		expect(unicos(r)).toBe(5500);
		expect(r.truncado).toBeUndefined();

		global.fetch = jest.fn()
			.mockResolvedValueOnce(resposta(200, { status: 'SUCCESS', data: { credit: fatia(creditos, 1), debit: [] } }))
			.mockResolvedValueOnce(resposta(401, { message: 'credencial' }));
		expect(await transacoesPorProtocolo('u1', '11222333000181')).toMatchObject({ truncado: true });
	});

	test('pendentes que saíram do banco: exclui só as que não vieram, sem mandar as chaves lidas na consulta', async () => {
		banco.consultar.mockResolvedValueOnce([{ codigo: 1, chave: 'OF:a' }, { codigo: 2, chave: 'OF:b' }]);
		await openFinance.retirarPendentesSumidas('t', 9, '2026-12-01', '2026-12-29', ['OF:a']);
		expect(banco.consultar.mock.calls[0][0]).not.toMatch(/NOT IN/);
		expect(banco.executar.mock.calls.every((c) => JSON.stringify(c[1]) === '{"ids":[2]}')).toBe(true);
		expect(banco.executar).toHaveBeenCalledTimes(2);
	});
});
