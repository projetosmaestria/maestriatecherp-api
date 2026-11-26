/*
 * Gerenciador de Comissão Marketplace: filtros e condições da lista, origem e bloqueio do lançamento, conferência do
 * lançamento manual e do recálculo, catálogo da grid (puras), e a gravação/exclusão/recálculo com banco simulado.
 */
const executados = [];
const ESTADO = { atuais: [] };
jest.mock('../../services/financeiro/baixa/banco', () => {
	class ErroBaixa extends Error { constructor(status, message, detalhes) { super(message); this.status = status; this.detalhes = detalhes; } }
	return {
		ErroBaixa, PRI: () => 'pri', PUB: () => 'pub', FIN: () => 'fin',
		emTransacao: (_, fn) => fn({}),
		executar: async (sql, params) => { executados.push({ sql, params }); },
		inserir: async (sql, params) => { executados.push({ sql, params }); return 500 + executados.length; },
		consultar: async (sql) => {
			if (/FROM pri\.comissao_marketplace WHERE PEDIDO_ID IN/.test(sql)) return ESTADO.atuais;
			if (/FROM pub\.cad_vend WHERE CODIGO/.test(sql)) return [{ n: 1 }];
			return [];
		},
	};
});
jest.mock('../../services/vendas/gestao_comissao_marketplace/consulta', () => {
	const manual = (id, x = {}) => ({ id, pedido: 10, tipo: 'TARIFA', api: 'ANYMARKET', vendedor: 7, vendedor_nome: 'CANAL', comissao: 5, origem: 'manual', bloqueio: '', ...x });
	return {
		estrutura: async () => ({ pedido: new Set(['PRECODE', 'ANYMARKET', 'PLUG4MARKET_ID', 'ID_INTERNA']), fornecedores: true }),
		ler: async (id) => ({ 1: manual(1), 2: manual(2, { origem: 'regra', bloqueio: 'Só os lançamentos manuais...' }), 501: manual(501), 504: manual(504) }[id] || null),
		tipoLancamento: async (id) => ({ 3: { ativo: true, forma: 'MANUAL', tipo_comissao: 'TARIFA' }, 4: { ativo: true, forma: 'AUTOMATICO_REGRA', tipo_comissao: 'PRODUTO' } }[id] || null),
		pedido: async (p) => (p === '10' ? { codigo: 10, vendedor: 7 } : null),
	};
});
const regras = require('../../services/vendas/gestao_comissao_marketplace/regras');
const catalogo = require('../../services/vendas/gestao_comissao_marketplace/catalogo');
const gravacao = require('../../services/vendas/gestao_comissao_marketplace/gravacao');
const recalculo = require('../../services/vendas/gestao_comissao_marketplace/recalculo');

const falha = (fn) => { try { fn(); } catch (e) { return e; } throw new Error('não lançou'); };
beforeEach(() => { executados.length = 0; ESTADO.atuais = []; });

test('filtros: pedido pelo código ou código interno, sem empresa, períodos com hora e SQL parametrizado', () => {
	const f = regras.normalizarFiltros({ pedido: '123"; DROP', empresa: 'sem', tipo: 'FRETE', api: 'XYZ', origem: 'manual', cadastro_de: '2026-01-01', cadastro_ate: '2026-01-31', pagamento_ate: '2026-02-01' });
	const { sql, params } = regras.condicoes(f, { filiais: ' AND co.FILIAL IN (1,3)' });
	expect(sql).toContain('(cm.PEDIDO_ID = :pedido_num OR co.ID_INTERNA = :pedido)');
	expect(params).toMatchObject({ pedido: '123"; DROP', pedido_num: -1, tipo: 'FRETE', origem: 'manual', cadastro_de: '2026-01-01 00:00:00', cadastro_ate: '2026-01-31 23:59:59', pagamento_ate: '2026-02-01 23:59:59' });
	expect(sql).toContain('COALESCE(co.FILIAL, 0) = 0');
	expect(sql).not.toContain('API_INTEGRACAO');
	expect(sql.endsWith(' AND co.FILIAL IN (1,3)')).toBe(true);
	expect(falha(() => regras.normalizarFiltros({ liberacao_de: '2026-02-01', liberacao_ate: '2026-01-01' })).detalhes).toEqual(['Liberação: a data inicial é depois da final.']);
});

test('origem e bloqueio: só o manual ainda não conciliado pode ser alterado/excluído', () => {
	expect(regras.origem({ tipo_lancamento: 0 })).toBe('regra');
	expect(regras.origem({ tipo_lancamento: 3, forma_lancamento: 'MANUAL' })).toBe('manual');
	expect(regras.origem({ tipo_lancamento: 1, forma_lancamento: 'AUTOMATICO_CONCILIACAO' })).toBe('conciliacao');
	expect(regras.bloqueio({ tipo_lancamento: 3, forma_lancamento: 'MANUAL' })).toBe('');
	expect(regras.bloqueio({ tipo_lancamento: 0 })).toMatch(/Só os lançamentos manuais/);
	expect(regras.bloqueio({ tipo_lancamento: 3, forma_lancamento: 'MANUAL', conciliacao: 9001 })).toMatch(/conciliação financeira/);
});

test('lançamento manual: obrigatórios do desktop e o tipo de lançamento precisa ser manual e ativo', () => {
	const e = falha(() => regras.normalizarManual({ parcela: 0, valor: '0', api: 'X' }, null));
	expect(e.detalhes).toEqual(['Informe o pedido.', 'Escolha o tipo de lançamento.', 'Informe a parcela (de 1 a 999).', 'Informe o valor.', 'Informe a data do lançamento.', 'Escolha a API de integração.']);
	const base = { pedido: 10, tipo_lancamento: 4, parcela: 1, valor: '10', data: '2026-11-24', api: 'ANYMARKET' };
	expect(falha(() => regras.normalizarManual(base, { ativo: true, forma: 'AUTOMATICO_REGRA', tipo_comissao: 'PRODUTO' })).detalhes).toEqual(['O tipo de lançamento precisa ser manual e estar ativo.']);
	expect(regras.normalizarManual({ ...base, tipo_lancamento: 3, valor: '-1.234,56' }, { ativo: true, forma: 'MANUAL', tipo_comissao: 'TARIFA' }))
		.toEqual({ PEDIDO_ID: 10, TIPO_LANCAMENTO_ID: 3, TIPO: 'TARIFA', API_INTEGRACAO: 'ANYMARKET', PARCELA: 1, VALOR_BASE_CALCULO: -1234.56, VALOR_COMISSAO: -1234.56, data: '2026-11-24' });
});

test('recálculo: período obrigatório e limitado', () => {
	expect(falha(() => regras.normalizarRecalculo({})).detalhes).toEqual(['Informe o período de cadastro dos pedidos.']);
	expect(falha(() => regras.normalizarRecalculo({ de: '2024-01-01', ate: '2026-01-01' })).detalhes[0]).toMatch(/até 400 dias/);
	expect(regras.normalizarRecalculo({ de: '2026-01-01', ate: '2026-01-31', empresa: '2' })).toMatchObject({ empresa: 2 });
});

test('grid: pedido fixo e as colunas do desktop como padrão', () => {
	const c = catalogo.colunas();
	expect(c.pedido).toMatchObject({ padrao: true, fixa: true });
	expect(Object.keys(c).filter((k) => c[k].padrao)).toEqual(['cadastro', 'pedido', 'tipo', 'vendedor', 'api', 'base', 'comissao', 'percentual', 'origem']);
});

const MANUAL = { pedido: 10, tipo_lancamento: 3, parcela: 2, valor: '12,50', data: '2026-11-24', api: 'ANYMARKET' };

test('manual novo: grava o tipo de lançamento e o tipo de comissão dele, com o vendedor do pedido', async () => {
	const r = await gravacao.gravar(0, MANUAL);
	expect(executados[0].sql).toMatch(/^INSERT INTO pri\.comissao_marketplace/);
	expect(executados[0].params).toMatchObject({ PEDIDO_ID: 10, TIPO_LANCAMENTO_ID: 3, TIPO: 'TARIFA', VENDEDOR_MARKETPLACE_ID: 7, PARCELA: 2, VALOR_COMISSAO: 12.5, DATA_CADASTRO: '2026-11-24 00:00:00' });
	expect(r.id).toBe(501);
	await expect(gravacao.gravar(0, { ...MANUAL, pedido: 99 })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/Pedido 99 não encontrado/) });
});

test('alteração mantém o pedido e grava o tipo escolhido; calculado pela regra é recusado', async () => {
	await gravacao.gravar(1, { ...MANUAL, pedido: 99 });
	expect(executados[0].sql).toMatch(/^UPDATE pri\.comissao_marketplace SET TIPO = :TIPO, TIPO_LANCAMENTO_ID = :TIPO_LANCAMENTO_ID/);
	expect(executados[0].params).toMatchObject({ id: 1, TIPO_LANCAMENTO_ID: 3 });
	executados.length = 0;
	await expect(gravacao.gravar(2, MANUAL)).rejects.toMatchObject({ status: 409 });
	await expect(gravacao.excluir(2)).rejects.toMatchObject({ status: 409 });
	expect(executados).toEqual([]);
	await expect(gravacao.excluir(1)).resolves.toMatchObject({ id: 1 });
	expect(executados[0].sql).toBe('DELETE FROM pri.comissao_marketplace WHERE ID = :id AND TIPO_LANCAMENTO_ID > 0');
});

test('recálculo grava o lançamento e os itens; só apaga as comissões da regra e pula o pedido conciliado', async () => {
	const lanc = [{ tipo: 'PRODUTO', api: 'ANYMARKET', vendedor: 7, base: 200, comissao: 20, itens: [{ regra: 1, produto: 100, item: 1, base: 200, comissao: 20 }] },
		{ tipo: 'FRETE', api: 'ANYMARKET', vendedor: 7, base: 50, comissao: 9, itens: [{ regra: 2, produto: 0, item: 0, base: 50, comissao: 9 }] }];
	await recalculo.gravarLancamentos(10, lanc, {});
	expect(executados.map((x) => x.sql.match(/INTO pri\.(\w+)/)[1])).toEqual(['comissao_marketplace', 'item_comissao_produto_marketplace', 'comissao_marketplace', 'item_comissao_frete_marketplace']);
	expect(executados[0].params).toMatchObject({ pedido: 10, tipo: 'PRODUTO', api: 'ANYMARKET', base: 200, comissao: 20 });
	ESTADO.atuais = [{ id: 1, pedido: 10, tipo: 'PRODUTO', tl: 0, base: 1, comissao: 1, conc: 0, ident: 'N' }, { id: 2, pedido: 10, tipo: 'TARIFA', tl: 3, base: 5, comissao: 5, conc: 0, ident: 'N' },
		{ id: 3, pedido: 11, tipo: 'PRODUTO', tl: 0, base: 1, comissao: 1, conc: 9001, ident: 'S' }];
	const m = await recalculo.comissoesAtuais([10, 11]);
	expect(m.get(10)).toEqual({ regra: [{ id: 1, tipo: 'PRODUTO', base: 1, comissao: 1 }], outros: 1, conciliada: false });
	expect(m.get(11).conciliada).toBe(true);
	expect(recalculo.assinatura([{ tipo: 'PRODUTO', base: 200, comissao: 20 }])).toBe(recalculo.assinatura([{ tipo: 'PRODUTO', base: 200.001, comissao: 20 }]));
});
