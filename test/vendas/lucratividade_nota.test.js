/*
 * Prévia da nota na Lucratividade de pedidos (GET /lucratividade_vendas/nota/:codigo,
 * controllers/vendas/lucratividade_vendas.js), sem banco: o cálculo usa a mesma consulta da linha da visão "notas" da
 * listagem (mesmos números), os itens a da visão "itens", 404 fora do escopo/período e a devolução com o sinal trocado.
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({ ehSupervisor: (s) => s === 'S', verificarPermissao: jest.fn(async () => true) }));
const db = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const lv = require('../../controllers/vendas/lucratividade_vendas');

const semEspacos = (s) => String(s).replace(/\s+/g, ' ').trim();
const hoje = new Date().toISOString().slice(0, 10);

function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
}

// Linha da visão "notas" de uma nota de marketplace (valores do pedido 115 do demo, rateados)
const LINHA_NOTA = {
	chave: 9001, data: hoje, numero_nf: 1501, filial: 1, cliente: 'Cliente', cliente_id: 7, vendedor_id: 3, vendedor: 'Vendedor',
	devolucao: 0, pedido: 115, canal: 'Mercado Livre', notas: 1, itens: 2, quantidade: '3.0000', bruto: '310.00', desconto: '10.00',
	liquido: '300.00', custo: '150.004', lucro: '149.996', frete: '12.5', devolvido: 0, devolvido_quantidade: 0,
	comissoes: '-36.004', frete_mktp: '-20', outros_mktp: '0', marketplace: '-56.004', resultado_mktp: '93.992', margem: '49.9987', margem_mktp: '31.33',
};
const ITENS = [
	{ nota_id: 9001, item: 1, produto: 10, descricao: 'Produto A', quantidade: '1', unitario: '200', custo_medio: '100', bruto: '200', desconto: '10', liquido: '190', custo: '100', lucro: '90', margem: '47.368', devolucao: 0 },
	{ nota_id: 9001, item: 2, produto: 11, descricao: 'Produto B', quantidade: '2', unitario: '55', custo_medio: '25.002', bruto: '110', desconto: '0', liquido: '110', custo: '50.004', lucro: '59.996', margem: '54.54', devolucao: 0 },
];

function mockBanco({ cab = {}, nota = [LINHA_NOTA], itens = ITENS } = {}) {
	db.query.mockImplementation(async (sql) => {
		const s = semEspacos(sql);
		if (s.includes('information_schema.TABLES')) return [];
		if (s.includes('DEPARTAMENTO_ID, 0) AS dep')) return [{ dep: 0 }];
		if (s.includes('usuario_filial')) return [{ f: 1 }];
		if (s.includes('AS transacao_nome')) {
			return [{ codigo: 9001, numero_nf: 1501, serie: '1 ', data: hoje, filial: 1, empresa: 'Exemplo', transacao: 5, transacao_nome: 'Venda', devolucao: 0,
				cliente_id: 7, cliente: 'Cliente', cliente_razao: 'Cliente Ltda', cliente_cidade: 'Maringá - PR', pedido: 115, eh_marketplace: 1, intermediador_id: 1735, canal: 'Mercado Livre', ...cab }];
		}
		if (s.includes('GROUP BY nf.CODIGO')) return nota;
		if (s.includes('ORDER BY x.item')) return itens;
		if (s.includes('FROM teste_principal.vend_nf vn LEFT JOIN')) return [{ codigo: 3, nome: 'Vendedor' }];
		if (s.includes('FROM teste_principal.cad_orca o')) {
			return [{ codigo: 115, marketplace: 'S', total_produtos: 600, desc_prod: 0, total_ipi: 0, valor_frete: 0, valor_frete_api: 0, cliente: 'Cliente', intermediador: 'Mercado Livre' }];
		}
		if (s.includes('pro_orca')) return [{ custo: 300, itens: 2 }];
		return [];
	});
}

beforeEach(() => {
	db.query.mockReset();
	helper.verificarPermissao.mockReset();
	helper.verificarPermissao.mockImplementation(async () => true);
});

describe('GET /lucratividade_vendas/nota/:codigo', () => {
	test('o cálculo vem da mesma consulta da linha da visão "notas" da listagem (mesmos números)', async () => {
		mockBanco();
		const res = resposta();
		await lv.nota({ params: { codigo: '9001' }, query: {}, userId: 1, supervisor: 'S' }, res);
		expect(res.statusCode).toBe(200);
		const sqlNota = db.query.mock.calls.map((c) => semEspacos(c[0])).find((s) => s.includes('GROUP BY nf.CODIGO'));
		const repNota = db.query.mock.calls.find((c) => semEspacos(c[0]) === sqlNota)[1].replacements;

		// A listagem na visão "notas" filtrada pela nota, no mesmo dia, gera a mesma subconsulta
		db.query.mockReset();
		mockBanco();
		db.query.mockImplementation(async (sql) => (semEspacos(sql).includes('COUNT(*) AS total') ? [{ total: 1 }] : []));
		await lv.listar({ query: { visao: 'notas', nota: '9001', data_inicial: hoje, data_final: hoje }, userId: 1, supervisor: 'S' }, resposta());
		const sqlLista = db.query.mock.calls.map((c) => semEspacos(c[0])).find((s) => s.includes('ORDER BY'));
		const interna = (s) => s.slice(s.indexOf('FROM (') + 6, s.indexOf('GROUP BY nf.CODIGO'));
		expect(interna(sqlNota)).toBe(interna(sqlLista));
		expect(sqlNota).toContain('AS margem_mktp');
		expect(repNota).toMatchObject({ nota: 9001, ini: hoje, fim: hoje });

		// Números: os da linha (linha() da listagem) e os itens como na visão "itens"
		const c = res.corpo;
		expect(c.calculo).toMatchObject({ bruto: 310, desconto: 10, liquido: 300, custo: 150, lucro: 150, frete: 12.5, comissoes: -36, frete_mktp: -20, outros_mktp: 0, marketplace: -56, resultado_mktp: 93.99, margem: 50, margem_mktp: 31.33 });
		const esperado = lv.interno.linha(LINHA_NOTA);
		delete esperado.chave;
		expect(c.calculo).toEqual(esperado);
		expect(c.itens.map((i) => i.liquido)).toEqual([190, 110]);
		expect(c.itens[1]).toMatchObject({ custo_medio: 25.002, custo: 50, margem: 54.54 });
		expect(c.nota).toMatchObject({ numero_nf: 1501, serie: '1', pedido: 115, eh_marketplace: 1, canal: 'Mercado Livre', vendedores: [{ codigo: 3, nome: 'Vendedor' }] });
		// Resumo do demonstrativo do pedido (sem as tabelas de comissão: só venda e custo)
		expect(c.marketplace).toMatchObject({ pedido: 115, pode_demonstrativo: true, pedido_resumo: { venda: 600, custo: -300, resultado: 300 } });
	});

	test('fora do escopo do usuário (nenhuma linha na base com vendedor/filial): 404', async () => {
		mockBanco({ nota: [], itens: [] });
		const res = resposta();
		await lv.nota({ params: { codigo: '9001' }, query: { escopo: 'minhas' }, userId: 2, supervisor: 'N' }, res);
		expect(res.statusCode).toBe(404);
		const sqlNota = semEspacos(db.query.mock.calls.map((c) => c[0]).find((s) => semEspacos(s).includes('GROUP BY nf.CODIGO')));
		expect(sqlNota).toContain('vn.VENDEDOR = :usuario');
		expect(sqlNota).toContain('nf.FILIAL IN (:filiais)');
	});

	test('nota inexistente e nota fora do mês atual sem 394.05: 404', async () => {
		mockBanco({ cab: { data: null } });
		let res = resposta();
		await lv.nota({ params: { codigo: '9001' }, query: {}, userId: 1, supervisor: 'S' }, res);
		expect(res.statusCode).toBe(404);

		mockBanco({ cab: { data: '2020-01-15' } });
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '394.05');
		res = resposta();
		await lv.nota({ params: { codigo: '9001' }, query: {}, userId: 2, supervisor: 'N' }, res);
		expect(res.statusCode).toBe(404);
		expect(db.query.mock.calls.some((c) => semEspacos(c[0]).includes('GROUP BY nf.CODIGO'))).toBe(false);
	});

	test('sem 394.04 (valores financeiros): 403 com o caminho, como a listagem', async () => {
		mockBanco();
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '394.04');
		const res = resposta();
		await lv.nota({ params: { codigo: '9001' }, query: {}, userId: 2, supervisor: 'N' }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/394\.04/);
	});

	test('devolução de venda: valores negativos (sinal da transação) e sem resumo do marketplace', async () => {
		const linhaDev = { ...LINHA_NOTA, devolucao: 1, notas: 0, itens: 0, quantidade: '-1', bruto: '-200', desconto: '-10', liquido: '-190', custo: '-100', lucro: '-90',
			frete: '0', comissoes: '0', frete_mktp: '0', outros_mktp: '0', marketplace: '0', resultado_mktp: '-90', margem: '47.37', margem_mktp: '47.37' };
		mockBanco({ cab: { devolucao: 1, transacao_nome: 'Devolução de venda' }, nota: [linhaDev], itens: [{ ...ITENS[0], quantidade: '-1', liquido: '-190', custo: '-100', lucro: '-90', devolucao: 1 }] });
		const res = resposta();
		await lv.nota({ params: { codigo: '9001' }, query: {}, userId: 1, supervisor: 'S' }, res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.nota.devolucao).toBe(1);
		expect(res.corpo.calculo).toMatchObject({ liquido: -190, custo: -100, lucro: -90, quantidade: -1 });
		expect(res.corpo.itens[0]).toMatchObject({ quantidade: -1, liquido: -190 });
		expect(res.corpo.marketplace).toBeNull();
		const sqlNota = db.query.mock.calls.map((c) => c[0]).find((s) => semEspacos(s).includes('GROUP BY nf.CODIGO'));
		expect(semEspacos(sqlNota)).toContain("(IF((t.TIPO = 'D' AND t.ENT_SAI = 'E'), -1, 1) * (mp.TOTAL - mp.VALOR_DESCONTO))");
	});

	test('pedido de marketplace sem 696.01: resumo aparece e pode_demonstrativo = false', async () => {
		mockBanco();
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '696.01');
		const res = resposta();
		await lv.nota({ params: { codigo: '9001' }, query: {}, userId: 2, supervisor: 'N' }, res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.marketplace).toMatchObject({ pedido: 115, pode_demonstrativo: false });
	});
});
