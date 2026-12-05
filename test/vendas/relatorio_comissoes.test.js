/*
 * Testes do Relatório de comissões (services/vendas/relatorio_comissoes), sem banco: filtros e opções conferidos com as
 * permissões, as condições do SQL, os grupos por vendedor com a base sem dobrar e o texto dos filtros. A leitura foi
 * conferida nos bancos de teste (eletran2015, dp, rolmar2015 e kine2016), só com SELECT.
 * Rodar: npx jest test/vendas/relatorio_comissoes
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../databases/sq_financeiro', () => ({ query: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));

const regras = require('../../services/vendas/relatorio_comissoes/regras');
const { condicoes, formatar } = require('../../services/vendas/relatorio_comissoes/consulta');

const falha = (fn) => { try { fn(); } catch (e) { return e; } throw new Error('não lançou'); };

describe('filtros', () => {
	test('períodos combinados, listas conhecidas e o resto ignorado', () => {
		const f = regras.filtros({ empresa: '2', vendedor: 'x', liberado: 's', pago: 'Z', atacado_varejo: 'a', cadastro_de: '2026-10-01', cadastro_ate: '2026-10-31', vencimento_de: '2026-11-01', titulo_ate: 'ontem' });
		expect(f).toMatchObject({ empresa: 2, vendedor: 0, liberado: 'S', pago: '', atacado_varejo: 'A' });
		expect(f.periodos).toEqual({ cadastro: { de: '2026-10-01', ate: '2026-10-31' }, vencimento: { de: '2026-11-01', ate: '' } });
	});

	test('sem período, período invertido ou longo demais: 422', () => {
		expect(falha(() => regras.filtros({})).status).toBe(422);
		expect(falha(() => regras.filtros({ pagamento_de: '2026-10-10', pagamento_ate: '2026-10-01' })).message).toMatch(/Pagamento da comissão.*invertido/);
		expect(falha(() => regras.filtros({ cadastro_de: '2020-01-01', cadastro_ate: '2026-01-01' })).message).toMatch(/1\.100 dias/);
	});
});

describe('opções', () => {
	test('base efetiva só com 072.05 e itens só com 072.06; parcela ligada por padrão', () => {
		expect(regras.opcoes({ base: 'efetiva', itens: 'S' }, {})).toMatchObject({ base: 'venda', itens: false, parcela: true, ordem: 'nome', cliente: 'nome' });
		expect(regras.opcoes({ base: 'efetiva', itens: 'S', ordem: 'codigo', cliente: 'fantasia', parcela: 'N', pagina_vendedor: '1', pedido: 'S' }, { baseEfetiva: true, itens: true }))
			.toEqual({ ordem: 'codigo', base: 'efetiva', cliente: 'fantasia', itens: true, parcela: false, pagina_vendedor: true, pedido: true });
	});
});

describe('condições', () => {
	const f = (q) => regras.filtros({ cadastro_de: '2026-10-01', cadastro_ate: '2026-10-31', ...q });

	test('como o relatório s/Faturamento do desktop: com vendedor e com valor; data final inclusiva', () => {
		const c = condicoes(f({}), { filiais: ' AND COALESCE(N.FILIAL, R.FILIAL) IN (1,2)' });
		expect(c.where).toMatch(/^CP\.VEND <> 0 AND CP\.COMISSAO <> 0 AND COALESCE\(N\.FILIAL, R\.FILIAL\) IN \(1,2\)/);
		expect(c.where).toMatch(/CP\.DATA_CADASTRO < DATE_ADD\(:cadastro_ate, INTERVAL 1 DAY\)/);
		expect(c.repl).toMatchObject({ cadastro_de: '2026-10-01', cadastro_ate: '2026-10-31' });
	});

	test('sem 072.02 o vendedor é o do usuário, qualquer que seja o pedido', () => {
		const c = condicoes(f({ vendedor: '9' }), { vendedorTravado: 13 });
		expect(c.repl.vendedor).toBe(13);
	});

	test('empresa não liberada: 403', () => {
		expect(falha(() => condicoes(f({ empresa: '3' }), { empresasLiberadas: [1, 2] })).status).toBe(403);
		expect(() => condicoes(f({ empresa: '2' }), { empresasLiberadas: [1, 2] })).not.toThrow();
	});
});

describe('grupos e totais', () => {
	const linhas = [
		{ vendedor: 9, vendedor_nome: 'ANA', nota: 1, titulo_receber: 0, base: 1000, comissao: 30, comissao_paga: 0 },
		{ vendedor: 9, vendedor_nome: 'ANA', nota: 2, titulo_receber: 0, base: 500, comissao: 10, comissao_paga: 10 },
		{ vendedor: 4, vendedor_nome: 'BIA', nota: 1, titulo_receber: 0, base: 1000, comissao: 20, comissao_paga: 0 },
	];

	test('subtotal com base e % por vendedor, na ordem das linhas', () => {
		const r = regras.agrupar(linhas, 'venda');
		expect(r.grupos.map((g) => g.vendedor)).toEqual([9, 4]);
		expect(r.grupos[0].totais).toEqual({ quantidade: 2, base: 1500, comissao: 40, paga: 10, percentual: 2.67 });
	});

	test('venda/parcela: a mesma venda com dois vendedores entra uma vez na base geral; efetiva soma todas', () => {
		expect(regras.agrupar(linhas, 'venda').geral.base).toBe(1500);
		expect(regras.agrupar(linhas, 'efetiva').geral.base).toBe(2500);
	});
});

describe('linha e texto', () => {
	test('faturamento, cliente pelo nome ou fantasia, parcela n/total e pedidos da nota', () => {
		const l = { codigo: 5, vendedor: 9, nota: 7, titulo_receber: 3, serie: 'NE', numero_nf: 34, cliente: 12, cliente_nome: 'COMERCIAL MODELO LTDA', cliente_fantasia: 'MODELO',
			base: 200, comissao: 10, parcela: 1, pedido_nota: 0, ent_sai: 'S', liberado: 'S' };
		const o = regras.opcoes({ cliente: 'fantasia', pedido: 'S' }, {});
		const r = formatar(l, o, { parcelas: new Map([[7, 3]]), pedidos: new Map([[7, [20508]]]) });
		expect(r).toMatchObject({ faturamento: 'NE-000000034', cliente: '12 - MODELO', parcela: '1/3', pedidos: [20508], percentual: 5, liberado: true });
	});

	test('texto dos filtros', () => {
		const f = regras.filtros({ cadastro_de: '2026-10-01', cadastro_ate: '2026-10-31', pago: 'N' });
		expect(regras.descrever(f, regras.opcoes({}, {}), { vendedor: '9 - ANA' }))
			.toBe('Empresa: todas · Vendedor/indicação: 9 - ANA · Cadastro da comissão: 01/10/2026 até 31/10/2026 · Pagas: não · Base: venda/parcela · Ordem: nome do vendedor');
	});
});
