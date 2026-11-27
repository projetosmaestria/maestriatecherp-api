/*
 * Testes da Integração Mercos (services/integracao/mercos): regras, cliente HTTP com requisição falsa (tokens nos
 * cabeçalhos, paginação por alterado_apos, limite 429 e erros) e a consulta de produtos com o banco simulado. Nunca chama
 * a Mercos real. Leitura também testada nos bancos reais com um servidor falso alimentado com os códigos do banco.
 * Rodar: npx jest test/integracao/mercos
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn(), transaction: (fn) => fn('TR') }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));

const regras = require('../../services/integracao/mercos/regras');
const { criarCliente } = require('../../services/integracao/mercos/cliente');

const EMPRESA = { filial: 1, url: 'https://falso.mercos.local/api/v1/', application_token: 'APP', company_token: 'COMP' };
const resposta = (status, corpo, cabecalhos = {}) => ({
	status, ok: status >= 200 && status < 300, text: async () => (typeof corpo === 'string' ? corpo : JSON.stringify(corpo)),
	headers: { get: (k) => cabecalhos[k.toLowerCase()] ?? null },
});
const produto = (id, alt) => ({ id, codigo: `P${id}`, nome: `PRODUTO ${id}`, saldo_estoque: id, preco_tabela: id * 1.5, ultima_alteracao: alt, excluido: false, ativo: true });

describe('regras', () => {
	test('URL, produto da Mercos e mensagem de erro', () => {
		expect(regras.juntarUrl('https://a/api/v1/', '/produtos')).toBe('https://a/api/v1/produtos');
		expect(regras.produtoDaMercos(produto(7, '2026-01-01 10:00:00'), 2)).toMatchObject({ empresa: 2, mercos_id: '7', codigo: 'P7', estoque: 7, valor: 10.5, ativo: true });
		expect(regras.mensagemErro(429, '{"tempo_ate_permitir_novamente": 5}')).toMatch(/5 segundo/);
		expect(regras.mensagemErro(401, '')).toMatch(/tokens/);
		expect(regras.mensagemErro(400, '{"erros":[{"mensagem":"campo x"}]}')).toBe('HTTP 400: campo x');
	});
	test('paginação: próxima data, fim e data que não avança', () => {
		const regs = [{ ultima_alteracao: 'A' }, { ultima_alteracao: 'B' }];
		expect(regras.proximaPagina(true, regs, '')).toBe('B');
		expect(regras.proximaPagina(false, regs, '')).toBeNull();
		expect(regras.proximaPagina(true, regs, 'B')).toBeNull();
		expect(regras.semRepetidos([{ id: 1 }, { id: 2 }, { id: 1 }])).toHaveLength(2);
	});
});

describe('cliente', () => {
	test('tokens nos cabeçalhos, todas as páginas, 429 com espera e sem repetidos', async () => {
		const chamadas = [];
		let limite = true;
		const requisitar = jest.fn(async (url, op) => {
			chamadas.push({ url, op });
			if (limite) { limite = false; return resposta(429, { tempo_ate_permitir_novamente: 2 }); }
			if (!url.includes('alterado_apos')) return resposta(200, [produto(1, '2026-01-01 10:00:00'), produto(2, '2026-01-02 10:00:00')], { meuspedidos_limitou_registros: '1' });
			// a segunda página repete o último da primeira (mesma data) e termina
			return resposta(200, [produto(2, '2026-01-02 10:00:00'), produto(3, '2026-01-03 10:00:00')]);
		});
		const esperas = [];
		const api = criarCliente({ requisitar, esperar: async (ms) => { esperas.push(ms); } });
		const r = await api.listar(EMPRESA, '/produtos');
		expect(r.registros.map((p) => p.id)).toEqual([1, 2, 3]);
		expect(r.incompleta).toBe(false);
		expect(chamadas[0].op.headers).toMatchObject({ ApplicationToken: 'APP', CompanyToken: 'COMP' });
		expect(chamadas[0].url).toBe('https://falso.mercos.local/api/v1/produtos');
		expect(chamadas[2].url).toBe('https://falso.mercos.local/api/v1/produtos?alterado_apos=2026-01-02%2010%3A00%3A00');
		expect(esperas).toContain(2000);
	});
	test('sem tokens, erro HTTP e resposta que não é JSON', async () => {
		const api = criarCliente({ requisitar: async () => resposta(500, 'falhou'), esperar: async () => {} });
		await expect(api.get({ ...EMPRESA, company_token: '' }, '/produtos')).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/tokens/) });
		await expect(api.get(EMPRESA, '/produtos')).rejects.toMatchObject({ status: 502, message: expect.stringMatching(/HTTP 500/) });
		const api2 = criarCliente({ requisitar: async () => resposta(200, '<html>'), esperar: async () => {} });
		await expect(api2.get(EMPRESA, '/produtos')).rejects.toMatchObject({ status: 502, message: expect.stringMatching(/não é JSON/) });
		const api3 = criarCliente({ requisitar: async () => resposta(404, '{}'), esperar: async () => {} });
		await expect(api3.get(EMPRESA, '/produtos/9')).rejects.toMatchObject({ status: 404 });
	});
	test('429 que não passa vira erro depois das tentativas', async () => {
		const api = criarCliente({ requisitar: async () => resposta(429, { tempo_ate_permitir_novamente: 1 }), esperar: async () => {} });
		await expect(api.get(EMPRESA, '/produtos')).rejects.toMatchObject({ status: 502, message: expect.stringMatching(/limite de requisições/) });
	});
});

describe('produtos', () => {
	let produtos;
	let b;
	beforeEach(() => {
		jest.resetModules();
		jest.doMock('../../services/integracao/mercos/empresas', () => ({
			ativas: jest.fn(async () => [{ ...EMPRESA }]),
			empresa: jest.fn(async () => ({ ...EMPRESA })),
		}));
		b = require('../../services/financeiro/baixa/banco');
		jest.spyOn(b, 'consultar').mockImplementation(async (sql, p) => {
			if (/FROM publico\.produto_mercos_ids pmi/.test(sql)) return p.l.filter((m) => m !== '3').map((m) => ({ m, codigo: 100 + Number(m), descricao: `SAX ${m}` }));
			if (/SELECT MERCOS_ID m FROM publico\.produto_mercos_ids/.test(sql)) return p.p === 101 ? [{ m: '1' }, { m: '9' }] : [];
			if (/SELECT CODIGO FROM publico\.cad_prod/.test(sql)) return [{ CODIGO: p.c }];
			return [];
		});
		produtos = require('../../services/integracao/mercos/produtos');
	});

	test('todos: separa cadastrados (pelo código Mercos da empresa) e não cadastrados', async () => {
		const api = { listar: async () => ({ registros: [produto(1, 'a'), produto(2, 'b'), produto(3, 'c')], incompleta: true }) };
		const r = await produtos.consultar({}, {}, api);
		expect(r.cadastrados.map((p) => [p.mercos_id, p.produto])).toEqual([['1', 101], ['2', 102]]);
		expect(r.nao_cadastrados.map((p) => p.codigo)).toEqual(['P3']);
		expect(r.avisos[0]).toMatch(/incompleta/);
	});

	test('produto escolhido: só os códigos Mercos dele; código que sumiu da Mercos vira aviso', async () => {
		const api = { get: async (e, caminho) => { if (caminho.endsWith('/9')) throw Object.assign(new Error('x'), { status: 404 }); return produto(1, 'a'); } };
		const r = await produtos.consultar({ produto: 101 }, {}, api);
		expect(r.cadastrados).toHaveLength(1);
		expect(r.avisos[0]).toMatch(/código Mercos 9/);
		const sem = await produtos.consultar({ produto: 555 }, {}, api);
		expect(sem.avisos[0]).toMatch(/não está ligado à Mercos/);
	});
});
