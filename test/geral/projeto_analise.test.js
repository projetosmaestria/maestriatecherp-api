/*
 * Painel do projeto (controllers/geral/projeto_analise.js): GET /projeto/:id/analise e /analise/:secao, e as contas
 * compartilhadas de controllers/geral/projeto_resumo.js (decisões 11, 12, 13 e 15 de docs/projetos/painel_projeto_proposta.md),
 * sem banco. Cobre: 403 sem 1023.01 (nenhuma consulta), 404 projeto inexistente e empresa não liberada, 422 período,
 * cada bloco bloqueado sem a permissão da tela de origem e sem consultar a tabela dele, comissões só com 365.01,
 * empresas liberadas nas consultas, realizado = valor efetivamente pago (pago parcial), vendas separadas por situação
 * com o faturado pelas notas, custo estimado das atividades quando o planejamento está vazio, os mesmos números do
 * mesmo projeto na prévia, no realizado do cadastro, na carteira, no Resumo dos projetos e no painel, as seções
 * (paginação, permissões, sem atividade) e o "meus projetos"/recentes da busca (GET /projeto).
 * Rodar: npx jest test/geral/projeto_analise
 */
const mockBanco = { regras: [], executadas: [] };
const quando = (padrao, resposta) => mockBanco.regras.unshift([padrao, resposta]);
jest.mock('../../databases/sq_publico', () => ({
	query: jest.fn(async (sql, o = {}) => {
		mockBanco.executadas.push(sql);
		const r = mockBanco.regras.find(([p]) => p.test(sql));
		if (!r) return [];
		return typeof r[1] === 'function' ? r[1](o.replacements || {}, sql) : r[1];
	}),
	escape: (v) => `'${String(v).replace(/'/g, "\\'")}'`,
}));
jest.mock('../../models/geral/projeto', () => ({ count: jest.fn(async () => 0), findAll: jest.fn(async () => []), sequelize: { escape: (v) => `'${v}'` } }));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste', porEmpresa: (f) => { const v = f(); return () => v; },
}));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => [1]), condicao: jest.fn(async (req, c) => ` AND ${c} IN (1)`), liberada: jest.fn(async (req, f) => Number(f) === 1),
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/usos', () => ({ emUso: jest.fn(async () => []), referenciaBloqueada: () => null }));
jest.mock('../../services/financeiro/projuris/cliente_http', () => ({ empresasAtivas: jest.fn(async () => []) }));
jest.mock('../../utils/parametros_cliente', () => ({ sistema: jest.fn(async () => ({})) }));
jest.mock('../../utils/fornecedor_colaborador', () => ({ condicao: jest.fn(async () => '') }));
jest.mock('../../utils/visibilidade_producao', () => ({ condicao: jest.fn(async (req, a) => ` AND ${a}.FILIAL IN (1)`) }));
jest.mock('../../utils/projuris_campo', () => ({ permitido: jest.fn(async () => () => true), ler: jest.fn(async () => null), ROTULO: 'ProJuris' }));
jest.mock('../../controllers/financeiro/contas_receber', () => ({
	acessoRecebimentos: jest.fn(async () => ({ permitido: true, todos: false, restritoAoProprio: false })),
	condicaoAcesso: jest.fn(() => ''),
}));
jest.mock('../../controllers/vendas/pedido_venda_parametros', () => ({ visibilidade: jest.fn(async (req, a) => ` AND (${a}.FILIAL = 0 OR ${a}.FILIAL IN (1))`) }));

const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const receber = require('../../controllers/financeiro/contas_receber');
const Projeto = require('../../models/geral/projeto');
const parametros = require('../../utils/parametros_cliente');
const analise = require('../../controllers/geral/projeto_analise');
const cadastro = require('../../controllers/geral/projeto');
const carteira = require('../../controllers/geral/projeto_carteira');
const R = require('../../controllers/geral/projeto_resumo');

function pedir(fn, req) {
	return new Promise((resolve) => {
		const res = {
			statusCode: 200, headersSent: false,
			status(c) { this.statusCode = c; return this; },
			json(d) { this.headersSent = true; resolve({ status: this.statusCode, body: d }); },
			send(d) { this.headersSent = true; resolve({ status: this.statusCode, body: d }); },
		};
		fn({ userId: 9, headers: {}, query: {}, params: {}, body: {}, ...req }, res);
	});
}
const sem = (...codigos) => helper.verificarPermissao.mockImplementation(async (c) => !codigos.includes(c));
const sqls = (padrao) => mockBanco.executadas.filter((s) => padrao.test(s));

// Projeto fictício 7: custo do planejamento vazio (vale o das atividades), faturamento estimado 20.000
const PROJETO = {
	id_projeto: 7, descricao: 'Obra fictícia', lig_id_cliente: 3, data_inicio_estimado: '2026-01-01', data_fim_estimado: '2027-06-30',
	data_inicio_real: '2026-01-05', data_fim_real: null, data_cadastro: '2025-12-01', data_aprovacao: null, ativo: 'S', id_centrocusto: 0,
	lig_id_responsavel: 9, lig_id_status: 2, fornecedor_id: null, identificador: 0, esforco_estimado: '100.00', esforco_real: '40.00',
	custo_estimado: null, custo_real: '999.00', receita_estimada: '15', receita_real: null, qtde_clientes_estimado: 0, faturamento_estimado: '20000.00',
	grupo_cliente_id: 0, grupo_produto_id: 0, simulador_id: 0, obs_descricao: null, justificativa: null, premissas: null, restricoes: null,
	nome_status: 'Em execução', nome_cliente: 'Cliente Fictício Ltda', nome_responsavel: 'Colaborador Nove', qtd_lancamentos: 5,
};
// Linhas agregadas do projeto 7 (o que o banco devolveria para as consultas de projeto_resumo.js)
// Recebimentos: um título de 1.000 pago parcialmente com 600 (dividido: o pago fica com 600) e o restante de 400 em aberto
const RECEBER = { titulos: 3, total: '1600', pago: '1150.5', valor_pagos: '1100', titulos_pagos: 2, descontos: '0', acrescimos: '50.5', aberto: '500', vencido: '100', titulos_abertos: 1, titulos_vencidos: 1, pago_p: '600', titulos_pagos_p: 1, vence_p: '0' };
const PAGAR = { titulos: 2, total: '900', pago: '880', valor_pagos: '900', titulos_pagos: 2, descontos: '20', acrescimos: '0', aberto: '0', vencido: '0', titulos_abertos: 0, titulos_vencidos: 0, pago_p: '300', titulos_pagos_p: 1, vence_p: '0' };
const VENDAS = {
	quantidade: 5, valor_total: '5000', pedidos: 3, valor_vendido: '4200', faturados: 2, valor_faturados: '3000', em_aberto: 1, valor_em_aberto: '500',
	reprovados: 1, valor_reprovados: '300', aprovados: 1, valor_aprovados: '1200', baixa_manual: 0, valor_baixa_manual: '0', cancelados: 1,
	notas: 2, valor_faturado_nf: '2800', valor_faturado_nf_p: '1000', lancados_p: 1, valor_lancados_p: '500',
};
const ATIVIDADES = { total: 4, concluidas: 1, em_andamento: 2, nao_iniciadas: 1, vencidas: 1, custo_estimado: '1500', receita_estimada: '0', concluidas_p: 1 };

function bancoPadrao() {
	quando(/FROM teste_publico\.projeto projeto WHERE projeto\.ID_PROJETO = :codigo/, (r) => (Number(r.codigo) === 7 ? [{ ...PROJETO }] : []));
	quando(/ct_receb x WHERE x\.ID_PROJETO = 7 AND IFNULL\(x\.AGRUP_DESTINO, 0\) = 0[\s\S]*GROUP BY x\.ID_PROJETO/, [RECEBER]);
	quando(/ct_pagar x WHERE x\.ID_PROJETO = 7 AND IFNULL\(x\.AGRUP_DESTINO, 0\) = 0[\s\S]*GROUP BY x\.ID_PROJETO/, [PAGAR]);
	quando(/SELECT v\.\*, COALESCE\(n\.notas, 0\)[\s\S]*c\.ID_PROJETO = 7 OR/, [VENDAS]);
	quando(/FROM teste_publico\.projeto_atividades a\s+WHERE a\.LIG_ID_PROJETO = 7 GROUP BY/, [ATIVIDADES]);
	quando(/JOIN teste_producao\.producoes p ON p\.CODIGO = op\.PRODUCAO WHERE 1 = 1[\s\S]*GROUP BY op\.projeto/, [{ total: 3, abertas: 2, encerradas: 1, atrasadas: 1 }]);
	quando(/SELECT CASE WHEN[\s\S]*FROM teste_publico\.projeto projeto/, [{ papel: 'responsavel', status_cor: 255, cliente_fantasia: 'Fictícia', cliente_cidade: 'Maringá', cliente_uf: 'PR' }]);
	quando(/custo_pedidos/, [{ custo_pedidos: '2500', custo_faturado: '1900' }]);
	quando(/comis_gerorca g[\s\S]*WHERE/, [{ vendedores: 2, pedidos: 3, documentos: 3, base: '4200', comissao: '210' }]);
	quando(/JOIN teste_principal\.comis_ger g ON g\.COD_NF = z\.NF/, [{ vendedores: 1, notas: 2, documentos: 2, base: '2800', comissao: '56' }]);
	quando(/JOIN teste_principal\.comis_pgto p ON p\.COD_NF = z\.NF/, [{ gerada: '56', paga: '20', liberada: '40', liberada_a_pagar: '20' }]);
	quando(/SELECT COUNT\(\*\) notas, COALESCE\(SUM\(nf\.TOTAL_NF\), 0\) valor[\s\S]*c2\.ID_PROJETO/, [{ notas: 1, valor: '1000' }]);
	quando(/DATE_FORMAT\(IF\(x\.VALOR_PAGO > 0, x\.DATA_PGTO, x\.VENCIMENTO\), '%Y-%m'\) mes[\s\S]*ct_receb/, [{ mes: '2026-01', realizado: '600', previsto: '0' }, { mes: '2026-03', realizado: '550.5', previsto: '500' }]);
	quando(/DATE_FORMAT\(IF\(x\.VALOR_PAGO > 0, x\.DATA_PGTO, x\.VENCIMENTO\), '%Y-%m'\) mes[\s\S]*ct_pagar/, [{ mes: '2026-02', realizado: '880', previsto: '0' }]);
}

beforeEach(() => {
	mockBanco.regras = [];
	mockBanco.executadas.length = 0;
	jest.clearAllMocks();
	helper.verificarPermissao.mockImplementation(async () => true);
	filiais.liberada.mockImplementation(async (req, f) => Number(f) === 1);
	filiais.condicao.mockImplementation(async (req, c) => ` AND ${c} IN (1)`);
	receber.acessoRecebimentos.mockImplementation(async () => ({ permitido: true, todos: false, restritoAoProprio: false }));
	// Comissão sobre o pedido (COMIS_ORC = S) por padrão; os testes do modo sobre o faturamento trocam
	parametros.sistema.mockImplementation(async () => ({ COMIS_ORC: 'S' }));
	bancoPadrao();
});

describe('permissão, projeto, empresa e período', () => {
	test.each([['analise', {}], ['secao', { secao: 'recebimentos' }]])('%s sem 1023.01: 403 com o caminho e nenhuma consulta', async (acao, params) => {
		sem('1023.01');
		const r = await pedir(analise[acao], { params: { id: '7', ...params } });
		expect(r.status).toBe(403);
		expect(r.body.message).toMatch('1023 - Projetos (obras)');
		expect(mockBanco.executadas).toHaveLength(0);
	});
	test('projeto inexistente: 404', async () => {
		const r = await pedir(analise.analise, { params: { id: '99' } });
		expect(r.status).toBe(404);
	});
	test('empresa não liberada: 404 sem consultar o projeto; empresa liberada filtra o movimento', async () => {
		let r = await pedir(analise.analise, { params: { id: '7' }, query: { empresa: '2' } });
		expect(r.status).toBe(404);
		expect(mockBanco.executadas).toHaveLength(0);
		r = await pedir(analise.analise, { params: { id: '7' }, query: { empresa: '1' } });
		expect(r.status).toBe(200);
		expect(sqls(/ct_receb x WHERE x\.ID_PROJETO = 7/)[0]).toMatch('AND x.FILIAL = 1');
		expect(sqls(/SELECT v\.\*/)[0]).toMatch('AND c.FILIAL = 1');
	});
	test('período inválido, incompleto ou invertido: 422', async () => {
		for (const query of [{ inicio: '2026-02-30', fim: '2026-03-01' }, { inicio: '2026-03-01' }, { inicio: '2026-05-01', fim: '2026-04-01' }]) {
			const r = await pedir(analise.analise, { params: { id: '7' }, query });
			expect(r.status).toBe(422);
		}
	});
	test('sem filtro de empresa, só as liberadas entram em títulos, pedidos e OPs', async () => {
		await pedir(analise.analise, { params: { id: '7' } });
		expect(sqls(/FROM teste_financeiro\.ct_(receb|pagar) x/).every((s) => s.includes('x.FILIAL IN (1)'))).toBe(true);
		expect(sqls(/teste_principal\.cad_orca c/).every((s) => s.includes('c.FILIAL IN (1)'))).toBe(true);
		expect(sqls(/producoes p/).every((s) => s.includes('p.FILIAL IN (1)'))).toBe(true);
	});
});

describe('análise: números', () => {
	test('andamento, resultado, séries e previsto × realizado', async () => {
		const r = await pedir(analise.analise, { params: { id: '7' } });
		expect(r.status).toBe(200);
		const b = r.body;
		expect(b.projeto).toMatchObject({ codigo: 7, papel: 'responsavel', status: { codigo: 2, cor: 255 }, cliente: { codigo: 3, fantasia: 'Fictícia', uf: 'PR' } });
		// % simples: 1 de 4 atividades concluídas (decisão 5)
		expect(b.andamento.atividades).toMatchObject({ total: 4, concluidas: 1, percentual_concluido: 25 });
		expect(b.andamento.avanco.fisico).toBe(25);
		expect(b.andamento.esforco).toMatchObject({ estimado: 100, real: 40, diferenca: -60, percentual: 40 });
		expect(b.andamento.ops).toEqual({ total: 3, abertas: 2, encerradas: 1, atrasadas: 1 });
		expect(b.andamento.a_faturar).toMatchObject({ quantidade: 1, valor: 1200, orcamentos_em_aberto: 1 });
		// Decisão 13: custo do planejamento vazio → soma das atividades; receita = faturamento estimado
		expect(b.resultado.custo.estimado).toEqual({ valor: 1500, origem: 'atividades' });
		expect(b.resultado.receita.estimada).toEqual({ valor: 20000, origem: 'faturamento_estimado' });
		expect(b.resultado.custo).toMatchObject({ pago: 880, informado: 999, a_pagar: 0, estouro: 0, percentual_consumido: 58.7 });
		expect(b.resultado.receita).toMatchObject({ vendida: 4200, faturada: 2800, recebida: 1150.5, a_receber: 500 });
		expect(b.resultado.margem.prevista).toEqual({ valor: 18500, percentual: 92.5 });
		expect(b.resultado.margem.realizada.valor).toBe(270.5);
		expect(b.resultado.margem.projetada.valor).toBe(770.5);
		expect(b.resultado.saldo).toBe(270.5);
		expect(b.resultado.vendas).toMatchObject({ custo_pedidos: 2500, custo_faturado: 1900, margem_bruta_faturada: 900 });
		expect(b.resultado.comissoes).toEqual({
			modo: 'pedido', vendedores: 2, documentos: 3, pedidos: 3, base: 4200, valor: 210,
			pagamento: { gerada: 56, paga: 20, liberada: 40, liberada_a_pagar: 20 }, notas_compartilhadas: 1,
		});
		expect(b.resultado.vendas).toMatchObject({ notas_compartilhadas: 1, valor_notas_compartilhadas: 1000 });
		expect(b.series.agrupamento).toBe('mes');
		const jan = b.series.meses.find((m) => m.periodo === '2026-01');
		const mar = b.series.meses.find((m) => m.periodo === '2026-03');
		expect(jan).toMatchObject({ recebido: 600, pago: 0, saldo_acumulado: 600 });
		expect(b.series.meses.find((m) => m.periodo === '2026-02')).toMatchObject({ pago: 880, saldo_acumulado: -280 });
		expect(mar).toMatchObject({ recebido: 550.5, a_receber: 500, saldo_acumulado: 270.5, saldo_previsto: 770.5 });
		expect(b.previsto_realizado).toEqual({ receita: { estimada: 20000, vendida: 4200, faturada: 2800, recebida: 1150.5 }, custo: { estimado: 1500, pago: 880, a_pagar: 0 } });
		expect(b.no_periodo).toBeNull();
		expect(b.bloqueios).toEqual({});
	});

	test('período: números "no período" (recebido/pago pela data do pagamento, faturado pela emissão da nota)', async () => {
		const r = await pedir(analise.analise, { params: { id: '7' }, query: { inicio: '2026-03-01', fim: '2026-03-31' } });
		expect(r.body.no_periodo).toMatchObject({ inicio: '2026-03-01', recebido: 600, pago: 300, saldo: 300, faturado_nf: 1000, lancados: 1, atividades_concluidas: 1 });
		expect(sqls(/ct_receb x WHERE x\.ID_PROJETO = 7/)[0]).toMatch("x.DATA_PGTO BETWEEN '2026-03-01' AND '2026-03-31'");
		expect(sqls(/SELECT v\.\*/)[0]).toMatch("DATE(nf.DATA_EMISSAO) BETWEEN '2026-03-01' AND '2026-03-31'");
	});

	test.each([
		// (a quantidade de lançamentos do cadastro, só contagem, continua lida como na prévia)
		['pagar', ['115.01'], /ct_pagar x WHERE x\.ID_PROJETO = 7 AND IFNULL/],
		['receber', ['102.01'], /ct_receb x WHERE x\.ID_PROJETO = 7 AND IFNULL/],
		['vendas', ['017.03', '019.03'], /cad_orca c/],
		['ops', ['424.01'], /producoes p/],
	])('bloco %s sem %j: bloqueado com o caminho e a tabela nem é consultada', async (bloco, codigos, tabela) => {
		sem(...codigos);
		if (bloco === 'receber') receber.acessoRecebimentos.mockImplementation(async () => ({ permitido: false }));
		const r = await pedir(analise.analise, { params: { id: '7' } });
		expect(r.status).toBe(200);
		expect(r.body.bloqueios[bloco]).toMatchObject({ bloqueado: true });
		expect(r.body.bloqueios[bloco].mensagem).toMatch('Solicite a um supervisor');
		expect(r.body.permissoes[bloco]).toBe(false);
		expect(sqls(tabela)).toHaveLength(0);
		if (bloco === 'pagar' || bloco === 'receber') {
			expect(r.body.resultado.saldo).toBeNull();
			expect(r.body.resultado.margem.realizada).toMatchObject({ valor: null, motivo: expect.stringMatching('115.01') });
			expect(r.body.series.meses.every((m) => m.saldo_acumulado === null)).toBe(true);
		}
		if (bloco === 'vendas') {
			expect(r.body.resultado.vendas).toMatchObject({ bloqueado: true });
			expect(r.body.resultado.comissoes).toMatchObject({ bloqueado: true });
			expect(r.body.andamento.a_faturar).toMatchObject({ bloqueado: true });
			expect(sqls(/comis_gerorca/)).toHaveLength(0);
		}
	});

	test('atividades sem 1033.01: bloqueadas (o custo estimado delas continua valendo como estimativa)', async () => {
		sem('1033.01');
		const r = await pedir(analise.analise, { params: { id: '7' } });
		expect(r.body.andamento.atividades).toMatchObject({ bloqueado: true, permissao: '1033.01' });
		expect(r.body.andamento.avanco.fisico).toBeNull();
		expect(r.body.resultado.custo.estimado.origem).toBe('atividades');
	});

	test('comissões sem 365.01 (Relatório de comissões): bloqueadas com o caminho e comis_gerorca não é lida', async () => {
		sem('365.01');
		const r = await pedir(analise.analise, { params: { id: '7' } });
		expect(r.body.resultado.comissoes).toMatchObject({ bloqueado: true, permissao: '365.01' });
		expect(r.body.resultado.comissoes.mensagem).toMatch('365 - Relatório de comissões');
		expect(r.body.bloqueios.comissoes).toMatchObject({ permissao: '365.01' });
		expect(r.body.permissoes.comissoes).toBe(false);
		expect(sqls(/comis_(gerorca|ger g|pgto)/)).toHaveLength(0);
		// 017.35/017.23 não decidem (resposta 4 do usuário)
		sem('017.35', '017.23');
		const r2 = await pedir(analise.analise, { params: { id: '7' } });
		expect(r2.body.resultado.comissoes).toMatchObject({ valor: 210 });
	});

	test('COMIS_ORC = N (sobre o faturamento): comis_ger pelas notas de venda dos pedidos do projeto, sem comis_gerorca', async () => {
		for (const valor of ['N', '', undefined]) {
			parametros.sistema.mockImplementation(async () => ({ COMIS_ORC: valor }));
			mockBanco.executadas.length = 0;
			const r = await pedir(analise.analise, { params: { id: '7' } });
			expect(r.body.resultado.comissoes).toEqual({
				modo: 'faturamento', vendedores: 1, documentos: 2, notas: 2, base: 2800, valor: 56,
				pagamento: { gerada: 56, paga: 20, liberada: 40, liberada_a_pagar: 20 }, notas_compartilhadas: 1,
			});
			expect(sqls(/comis_gerorca/)).toHaveLength(0);
			const sql = sqls(/comis_ger g ON g\.COD_NF = z\.NF/)[0];
			// O mesmo vínculo nota → pedido do faturado pelas notas: pedidos_nf de venda, nota de venda não cancelada, filiais
			expect(sql).toMatch("pn.COMP_VEND = 'V'");
			expect(sql).toMatch("tv.GERAR_BI = 'S'");
			expect(sql).toMatch('SELECT DISTINCT pn.NF');
			expect(sql).toMatch('c.FILIAL IN (1)');
		}
	});
});

describe('séries mensais', () => {
	test('acima de 36 meses agrupa por trimestre; o eixo vai do início do projeto ao fim estimado', () => {
		const { series } = analise._interno;
		const p = { data_inicio_estimado: '2024-01-10', data_fim_estimado: '2027-12-31' };
		const s = series(p, [{ mes: '2024-02', realizado: '100', previsto: '0' }, { mes: '2024-04', realizado: '50', previsto: '0' }], [{ mes: '2024-03', realizado: '30', previsto: '0' }]);
		expect(s.agrupamento).toBe('trimestre');
		expect(s.meses[0]).toEqual({ periodo: '2024-T1', recebido: 100, pago: 30, a_receber: 0, a_pagar: 0, saldo_acumulado: 70, saldo_previsto: 70 });
		expect(s.meses[1]).toMatchObject({ periodo: '2024-T2', recebido: 50, saldo_acumulado: 120 });
		expect(s.meses[s.meses.length - 1].periodo).toBe('2027-T4');
		expect(series({ data_inicio_estimado: '2026-01-01', data_fim_estimado: '2026-03-31' }, [], null)).toMatchObject({ agrupamento: 'mes', meses: [{ periodo: '2026-01', pago: null, saldo_acumulado: null }, {}, {}] });
	});
});

describe('contas compartilhadas (decisões 11, 12 e 13)', () => {
	test('realizado = valor efetivamente pago (VALOR_PAGO), não o valor do título; juros e descontos à parte', async () => {
		const ctx = await R.contexto({ userId: 9 }, { produtosResumo: false });
		for (const sql of [R.sqlReceber(ctx.receber, { codigo: 7 }), R.sqlPagar(ctx.pagar)]) {
			expect(sql).toMatch('SUM(IF(x.VALOR_PAGO > 0, x.VALOR_PAGO, 0)), 0) pago');
			expect(sql).toMatch('SUM(IF(x.VALOR_PAGO > 0, x.VALOR, 0)), 0) valor_pagos');
			expect(sql).toMatch('IFNULL(x.DESCONTO, 0)');
		}
		expect(R.sqlReceber(ctx.receber)).toMatch('IFNULL(x.ACRESCIMO, 0)');
		expect(R.sqlPagar(ctx.pagar)).not.toMatch('ACRESCIMO');
		const per = { atual: { ini: '2026-03-01', fim: '2026-03-31' }, anterior: { ini: '2026-02-01', fim: '2026-02-28' } };
		expect(R.sqlReceber(ctx.receber, { periodos: per })).toMatch("SUM(IF(x.VALOR_PAGO > 0 AND x.DATA_PGTO BETWEEN '2026-03-01' AND '2026-03-31', x.VALOR_PAGO, 0)), 0) pago_p");
		// Pago parcial: o pago conta pelo valor pago (600 do título de 1.000); o restante (título novo) segue em aberto
		const n = R.numerosTitulo({ titulos: 2, total: '1000', pago: '600', valor_pagos: '600', titulos_pagos: 1, aberto: '400' });
		expect(n).toMatchObject({ pago: 600, aberto: 400, valor_pagos: 600, titulos_pagos: 1 });
	});

	test('vendas separadas: em aberto, reprovados, a faturar (não faturados), faturados, baixa manual e cancelados', () => {
		const v = R.numerosVendas(VENDAS);
		expect(v).toMatchObject({
			quantidade: 5, pedidos: 3, valor_vendido: 4200, faturados: 2, nao_faturados: 1, valor_nao_faturados: 1200,
			em_aberto: 1, reprovados: 1, valor_reprovados: 300, baixa_manual: 0, cancelados: 1, valor_faturado_nf: 2800, notas: 2,
		});
		const sql = R.sqlVendas({ cond: '' });
		expect(sql).toMatch("SUM(c.SITUACAO IN ('AI', 'AP', 'FI', 'FP', 'BM')) pedidos");
		expect(sql).toMatch("SUM(c.SITUACAO = 'EA') em_aberto");
		expect(sql).toMatch("SUM(c.SITUACAO = 'RE') reprovados");
		// Notas de venda: não canceladas, de transação com "Gerar BI", cada nota uma vez por projeto
		expect(sql).toMatch("IFNULL(nf.CANCELADA, 'N') <> 'S'");
		expect(sql).toMatch("tv.GERAR_BI = 'S'");
		expect(sql).toMatch('SELECT DISTINCT vp.projeto, pn.NF');
	});

	test('custo estimado: planejamento ou soma das atividades; receita em R$: faturamento estimado ou atividades', () => {
		expect(R.estimados({ custo_estimado: 800, faturamento_estimado: 0, receita_estimada: 12 }, { custo_estimado: 1500, receita_estimada: 3000 }))
			.toEqual({ custo: { valor: 800, origem: 'planejamento' }, receita: { valor: 3000, origem: 'atividades' }, receita_percentual: 12 });
		expect(R.estimados({ custo_estimado: null, faturamento_estimado: 0 }, {})).toMatchObject({ custo: { valor: null, origem: null }, receita: { valor: null } });
		expect(R.CUSTO_ESTIMADO_SQL()).toMatch('IF(projeto.CUST_ESTIMADO > 0, projeto.CUST_ESTIMADO');
		expect(R.CUSTO_ESTIMADO_SQL()).toMatch('SUM(ae.CUSTO_ESTIMADO)');
	});
});

describe('o mesmo projeto, os mesmos números (decisão 15)', () => {
	test('prévia, realizado do cadastro, carteira, Resumo dos projetos e painel do projeto', async () => {
		// 1. Prévia (GET /projeto/:id/resumo) e 2. realizado do cadastro (GET /projeto/:id)
		const previa = (await pedir(cadastro.resumo, { params: { id: '7' } })).body;
		const lido = (await pedir(cadastro.read, { params: { id: '7' } })).body;
		// 5. Painel do projeto
		const painel = (await pedir(analise.analise, { params: { id: '7' } })).body;
		// 3. Carteira e 4. Resumo: o banco calcula a partir das MESMAS tabelas derivadas (sem o alvo) — confere o SQL e lê as linhas
		mockBanco.executadas.length = 0;
		quando(/ORDER BY projeto\.ID_PROJETO DESC/, [{
			codigo: 7, descricao: 'Obra fictícia', ativo: 'S', recebido: RECEBER.pago, a_receber: RECEBER.aberto, receber_vencido: RECEBER.vencido,
			pago: PAGAR.pago, a_pagar: PAGAR.aberto, saldo: Number(RECEBER.pago) - Number(PAGAR.pago), pedidos_total: VENDAS.pedidos, pedidos_faturados: VENDAS.faturados,
			pedidos_nao_faturados: VENDAS.aprovados, vendas_total: VENDAS.valor_vendido, vendas_faturadas: VENDAS.valor_faturados, faturado_nf: VENDAS.valor_faturado_nf,
			atividades_vencidas: ATIVIDADES.vencidas, custo_estimado: 1500,
		}]);
		quando(/SELECT COUNT\(\*\) total, SUM/, [{ total: 1 }]);
		const resumo = (await pedir(carteira.resumoProjetos, { query: { texto: '7,' } })).body.data[0];
		const sqlResumo = sqls(/ORDER BY projeto\.ID_PROJETO DESC/)[0];
		const ctx = await R.contexto({ userId: 9 }, { produtosResumo: false });
		for (const sub of [R.sqlReceber(ctx.receber), R.sqlPagar(ctx.pagar), R.sqlVendas(ctx.vendas), R.sqlAtividades()]) expect(sqlResumo).toMatch(sub);
		quando(/COUNT\(\*\) projetos, SUM\(\(d\.pago_p > 0 OR d\.aberto > 0\)\) com_movimento[\s\S]*ct_receb x/, [{ projetos: 1, com_movimento: 1, ...RECEBER }]);
		quando(/SELECT projeto\.ID_PROJETO codigo[\s\S]*d\.\*[\s\S]*ct_receb x[\s\S]*ORDER BY d\.pago_p DESC/, [{ codigo: 7, descricao: 'Obra fictícia', ...RECEBER }]);
		quando(/SELECT projeto\.ID_PROJETO codigo[\s\S]*d\.\*[\s\S]*ct_pagar x[\s\S]*ORDER BY d\.pago_p DESC/, [{ codigo: 7, descricao: 'Obra fictícia', ...PAGAR }]);
		quando(/SELECT projeto\.ID_PROJETO codigo[\s\S]*d\.\*[\s\S]*SELECT v\.\*[\s\S]*ORDER BY d\.valor_lancados_p DESC/, [{ codigo: 7, descricao: 'Obra fictícia', ...VENDAS }]);
		const cart = (await pedir(carteira.painel, {})).body.carteira;
		const rec = cart.recebimentos.itens[0];
		const pag = cart.pagamentos.itens[0];
		const ven = cart.vendas.itens[0].vendas;

		const recebido = [previa.financeiro.receber.pago, lido.realizado.receber.pago, rec.realizado, resumo.recebido, painel.resultado.receita.recebida];
		const pago = [previa.financeiro.pagar.pago, lido.realizado.pagar.pago, pag.realizado, resumo.pago, painel.resultado.custo.pago];
		const aReceber = [previa.financeiro.receber.aberto, lido.realizado.receber.aberto, rec.aberto, resumo.a_receber, painel.resultado.receber.aberto];
		const saldo = [previa.financeiro.saldo, lido.realizado.saldo, resumo.saldo, painel.resultado.saldo];
		const vendido = [previa.vendas.valor_vendido, ven.valor_vendido, resumo.vendas_total, painel.resultado.receita.vendida];
		const aFaturar = [previa.vendas.nao_faturados, ven.nao_faturados, resumo.pedidos_nao_faturados, painel.andamento.a_faturar.quantidade];
		const faturadoNf = [previa.vendas.valor_faturado_nf, ven.valor_faturado_nf, resumo.faturado_nf, painel.resultado.receita.faturada];
		const custoEst = [previa.estimado.custo.valor, resumo.custo_estimado, painel.resultado.custo.estimado.valor];
		for (const [nome, lista, esperado] of [['recebido', recebido, 1150.5], ['pago', pago, 880], ['a receber', aReceber, 500], ['saldo', saldo, 270.5],
			['vendido', vendido, 4200], ['a faturar', aFaturar, 1], ['faturado pelas notas', faturadoNf, 2800], ['custo estimado', custoEst, 1500]]) {
			expect([nome, lista]).toEqual([nome, lista.map(() => esperado)]);
		}
	});
});

describe('seções', () => {
	test('seção desconhecida: 404', async () => {
		const r = await pedir(analise.secao, { params: { id: '7', secao: 'outra' } });
		expect(r.status).toBe(404);
	});

	test('recebimentos: paginação, nomes por JOIN numa consulta, abertos primeiro, histórico em texto', async () => {
		quando(/SELECT COUNT\(\*\) total, COALESCE\(SUM\(x\.VALOR\), 0\) valor[\s\S]*ct_receb/, [{ total: 42, valor: '1600', pago: '1150.5', aberto: '500', vencido: '100' }]);
		quando(/SELECT x\.CODIGO codigo[\s\S]*ct_receb/, [{ codigo: 1, empresa: 1, documento: 'D1', historico: Buffer.from('Medição', 'latin1'), pessoa_codigo: 3, pessoa_nome: 'Cliente Fictício', valor: '400', valor_pago: '0', situacao: 'vencido' }]);
		const r = await pedir(analise.secao, { params: { id: '7', secao: 'recebimentos' }, query: { limit: '10', offset: '20' } });
		expect(r.status).toBe(200);
		expect(r.body).toMatchObject({ secao: 'recebimentos', total: 42, limit: 10, offset: 20, totais: { pago: 1150.5, vencido: 100 } });
		expect(r.body.itens[0]).toMatchObject({ historico: 'Medição', pessoa: { codigo: 3, nome: 'Cliente Fictício' }, situacao: 'vencido', valor: 400 });
		const sql = sqls(/SELECT x\.CODIGO codigo[\s\S]*ct_receb/)[0];
		expect(sql).toMatch('LEFT JOIN teste_publico.cad_clie pe ON pe.CODIGO = x.CLIENTE');
		expect(sql).toMatch('LIMIT 10 OFFSET 20');
		expect(sql).toMatch('x.FILIAL IN (1)');
		expect(sql).toMatch('ORDER BY (x.VALOR_PAGO > 0) ASC');
	});

	test.each([
		['recebimentos', ['102.01']], ['pagamentos', ['115.01']], ['orcamentos_pedidos', ['017.03', '019.03']],
		['ops', ['424.01']], ['atividades', ['1033.01']], ['vendas_vendedor', ['017.03', '019.03']],
	])('%s sem %j: 403 com o caminho', async (secao, codigos) => {
		sem(...codigos);
		if (secao === 'recebimentos') receber.acessoRecebimentos.mockImplementation(async () => ({ permitido: false }));
		const r = await pedir(analise.secao, { params: { id: '7', secao } });
		expect(r.status).toBe(403);
		expect(r.body).toMatchObject({ bloqueado: true });
		expect(r.body.message).toMatch('Solicite a um supervisor');
	});

	test('vendas por vendedor: comissão só com 365.01, sobre o pedido ou o faturamento conforme COMIS_ORC', async () => {
		quando(/SELECT c\.VENDEDOR codigo/, [{ codigo: 4, nome: 'Vendedora Fictícia', pedidos: 2, valor_vendido: '3000', faturados: 1, valor_faturados: '1000', valor_a_faturar: '2000' }]);
		quando(/SELECT g\.VEND codigo[\s\S]*comis_gerorca/, [{ codigo: 4, base: '3000', comissao: '150' }, { codigo: 6, base: '3000', comissao: '30' }]);
		quando(/SELECT g\.VEND codigo[\s\S]*comis_ger g ON/, [{ codigo: 4, base: '1000', comissao: '20' }]);
		quando(/SELECT p\.VEND codigo/, [{ codigo: 4, gerada: '150', paga: '50', liberada: '100' }]);
		quando(/FROM teste_publico\.cad_vend v WHERE v\.CODIGO IN/, [{ codigo: 4, nome: 'Vendedora Fictícia' }, { codigo: 6, nome: 'Indicação' }]);
		let r = await pedir(analise.secao, { params: { id: '7', secao: 'vendas_vendedor' } });
		expect(r.body.comissoes).toEqual({ liberado: true, modo: 'pedido' });
		expect(r.body.itens).toHaveLength(2);
		expect(r.body.itens[0]).toMatchObject({ vendedor: { codigo: 4 }, valor_vendido: 3000, comissao: 150, comissao_paga: 50, comissao_liberada: 100 });
		expect(r.body.itens[1]).toMatchObject({ vendedor: { codigo: 6, nome: 'Indicação' }, comissao: 30 });
		expect(r.body.totais).toMatchObject({ comissao: 180, valor_vendido: 3000, comissao_paga: 50 });
		parametros.sistema.mockImplementation(async () => ({ COMIS_ORC: 'N' }));
		mockBanco.executadas.length = 0;
		r = await pedir(analise.secao, { params: { id: '7', secao: 'vendas_vendedor' }, query: { inicio: '2026-03-01', fim: '2026-03-31' } });
		expect(r.body.comissoes).toEqual({ liberado: true, modo: 'faturamento' });
		expect(r.body.itens).toHaveLength(1);
		expect(r.body.itens[0]).toMatchObject({ comissao: 20, base_comissao: 1000, comissao_paga: 50 });
		expect(sqls(/comis_gerorca/)).toHaveLength(0);
		// Período: notas pela emissão
		expect(sqls(/comis_ger g ON/)[0]).toMatch("DATE(nf.DATA_EMISSAO) BETWEEN '2026-03-01' AND '2026-03-31'");
		parametros.sistema.mockImplementation(async () => ({ COMIS_ORC: 'S' }));
		sem('365.01');
		mockBanco.executadas.length = 0;
		r = await pedir(analise.secao, { params: { id: '7', secao: 'vendas_vendedor' } });
		expect(r.body.comissoes).toMatchObject({ bloqueado: true, permissao: '365.01' });
		expect(r.body.itens[0].comissao).toBeUndefined();
		expect(sqls(/comis_(gerorca|ger g|pgto)/)).toHaveLength(0);
	});

	test('atividades sem 102.01: entrada nula (sem ler contas a receber) e o bloqueio informado', async () => {
		sem('102.01');
		receber.acessoRecebimentos.mockImplementation(async () => ({ permitido: false }));
		quando(/SELECT a\.ID_ATIVIDADE codigo/, [{ codigo: 1, descricao: 'Fundação', vencida: 'S', dias_atraso: 3, custo_estimado: 1000, saida: '500', a_pagar: '0' }]);
		const r = await pedir(analise.secao, { params: { id: '7', secao: 'atividades' } });
		expect(r.body.itens[0]).toMatchObject({ entrada: null, saida: 500, saldo: null, vencida: true, previsto: { custo: 1000 } });
		expect(r.body.bloqueios.receber).toMatchObject({ bloqueado: true });
		expect(sqls(/ct_receb x WHERE x\.ID_PROJETO = 7 AND/)).toHaveLength(0);
	});

	test('sem atividade: só títulos sem ID_ATIVIDADE; orçamentos/pedidos sem os cancelados por padrão; OPs pelo pedido de origem', async () => {
		await pedir(analise.secao, { params: { id: '7', secao: 'sem_atividade' } });
		expect(sqls(/SELECT x\.CODIGO codigo/).every((s) => s.includes('IFNULL(x.ID_ATIVIDADE, 0) = 0'))).toBe(true);
		expect(sqls(/SELECT x\.CODIGO codigo/)).toHaveLength(2);
		await pedir(analise.secao, { params: { id: '7', secao: 'orcamentos_pedidos' } });
		expect(sqls(/SELECT c\.CODIGO numero/)[0]).toMatch("c.SITUACAO <> 'CA'");
		await pedir(analise.secao, { params: { id: '7', secao: 'orcamentos_pedidos' }, query: { situacao: 'a_faturar' } });
		expect(sqls(/SELECT c\.CODIGO numero/)[1]).toMatch("c.SITUACAO IN ('AI', 'AP')");
		await pedir(analise.secao, { params: { id: '7', secao: 'ops' } });
		expect(sqls(/SELECT p\.CODIGO op/)[0]).toMatch('ped_prod pp JOIN');
	});

	test('equipe: responsável, interessados, clientes vinculados e cidades do cadastro', async () => {
		quando(/FROM \(SELECT DISTINCT LIG_ID_COLABORADOR FROM teste_publico\.projeto_interessado/, [{ codigo: 4, nome: 'Interessado Fictício', email: 'a@exemplo.com.br', existe: 'S', ativo: 'S' }]);
		const r = await pedir(analise.secao, { params: { id: '7', secao: 'equipe' } });
		expect(r.body).toMatchObject({ secao: 'equipe', papel: 'responsavel', responsavel: { codigo: 9 }, interessados: [{ codigo: 4 }] });
	});
});

describe('busca de projetos (GET /projeto)', () => {
	test('meus=1: responsável ou interessado; codigos: os recentes na ordem pedida; papel e atraso no cartão', async () => {
		await pedir(cadastro.index, { query: { meus: '1', codigos: '12,5,x' } });
		const { Op } = require('sequelize');
		const where = JSON.stringify(Projeto.count.mock.calls[0][0].where[Op.and], (k, v) => (v && v.val ? v.val : v));
		expect(where).toMatch('COALESCE(projeto.LIG_ID_RESPONSAVEL, 0) = 9 OR EXISTS');
		expect(where).toMatch('ip.LIG_ID_COLABORADOR = 9');
		const opcoes = Projeto.findAll.mock.calls[0][0];
		expect(opcoes.order[0][0].val).toBe('FIELD(projeto.ID_PROJETO, 12,5)');
		const nomes = opcoes.attributes.include.map((a) => a[1]);
		expect(nomes).toEqual(expect.arrayContaining(['papel', 'atrasado', 'dias_atraso', 'cor_status', 'nome_cliente', 'nome_status', 'nome_responsavel']));
	});
	test('sem meus nem codigos, a busca continua como antes (código decrescente)', async () => {
		await pedir(cadastro.index, { query: { texto: 'obra' } });
		expect(Projeto.findAll.mock.calls[0][0].order[0]).toEqual(['id_projeto', 'DESC']);
	});
});

describe('nome do tipo em orçamentos e pedidos', () => {
	test('orçamento aprovado, faturado ou baixado aparece como Pedido; os demais mantêm o tipo', () => {
		const { tipoVenda } = require('../../controllers/geral/projeto_analise')._interno;
		expect(tipoVenda(1, 'EA')).toBe('Orçamento');
		expect(tipoVenda(1, 'RE')).toBe('Orçamento');
		expect(tipoVenda(1, 'AI')).toBe('Pedido');
		expect(tipoVenda(1, 'FI')).toBe('Pedido');
		expect(tipoVenda(2, 'AP')).toBe('Pedido (gerado fora do sistema)');
		expect(tipoVenda(3, 'AI')).toBe('Ordem de serviço');
		expect(tipoVenda(9, 'AI')).toBeNull();
	});
});

// Etapa 6 da gestão de projetos: saúde, avanço físico das tarefas, atrasos, próximo marco, linha de base, financeiro,
// burndown e horas por tarefa principal (utils/projeto_saude.js)
describe('painel ampliado (etapa 6)', () => {
	const saude = require('../../utils/projeto_saude');
	const COMPONENTES = {
		sd_fim_real: null, sd_fim_estimado: '2099-06-30', sd_tarefas: 6, sd_tarefas_vencidas: 1, sd_tarefa_vencida_desde: '2020-01-01',
		sd_marcos_vencidos: 0, sd_fisico: '50.6', sd_fisico_base: 'tarefas', sd_tempo: '40.0', sd_horas_previstas: '136', sd_minutos: 6600,
		sd_custo_planejado: '185000', sd_mao_prevista: '10740', sd_pago: '4897.65', sd_mao_realizada: '8562.5', sd_custo_estimado: '195740',
		sd_custo_realizado: '13460.15', sd_financeiro: '6.9', sd_proximo_marco_data: '2099-12-28', sd_proximo_marco_id: 9,
		sd_proximo_marco_titulo: 'Inauguração das lojas', sd_tarefa_vencida_titulo: 'Treinamento', sd_desvio_base: 3, sd_base_numero: 1, sd_saude: 'atencao',
	};
	const preparar = (verTarefas) => {
		saude._interno.esquecerTabelas();
		quando(/information_schema\.TABLES/, [{ qtd: 5 }]);
		jest.spyOn(saude, 'condicaoVerTarefas').mockResolvedValue(verTarefas ? '1 = 1' : '1 = 0');
		quando(/sd_saude[\s\S]*WHERE projeto\.ID_PROJETO = 7$/, [{ ...COMPONENTES, ver_tarefas: verTarefas ? 1 : 0, ...(verTarefas ? {} : { sd_proximo_marco_id: null, sd_proximo_marco_titulo: null, sd_tarefa_vencida_titulo: null }) }]);
		quando(/FROM teste_publico\.projeto_tarefa t LEFT JOIN teste_publico\.cad_vend v/, [{ id: 7, titulo: 'Treinamento', tipo: 'T', situacao: 'E', fim_previsto: '2020-01-01', dias: 9, responsavel_codigo: 4, responsavel_nome: 'Juliana' }]);
		quando(/FROM teste_publico\.projeto_linha_base b WHERE b\.PROJETO_ID = 7/, [{ id: 1, numero: 1, descricao: 'Aprovada', data: '2026-12-08' }]);
		quando(/FROM teste_publico\.projeto_linha_base_tarefa x JOIN/, [{ id: 9, titulo: 'Inauguração das lojas', base: '2099-12-25', previsto: '2099-12-28', desvio_dias: 3 }]);
	};

	test('quem vê as tarefas: saúde com o nome, físico das tarefas, lista de atrasos, marco, linha de base e financeiro', async () => {
		preparar(true);
		const r = await pedir(analise.analise, { params: { id: '7' } });
		const a = r.body.andamento;
		expect(a.saude).toEqual({ situacao: 'atencao', motivo: 'Tarefa "Treinamento" vencida há ' + saude._interno.diasEntre('2020-01-01', require('../../controllers/geral/projeto_resumo').hoje()) + ' dias', motivos: [expect.any(String)] });
		expect(a.avanco).toMatchObject({ fisico: 50.6, base: 'tarefas', financeiro: 6.9 });
		expect(a.atrasos.lista[0]).toMatchObject({ id: 7, titulo: 'Treinamento', responsavel: { codigo: 4, nome: 'Juliana' } });
		expect(a.proximo_marco).toMatchObject({ id: 9, titulo: 'Inauguração das lojas', data: '2099-12-28' });
		expect(a.linha_base).toMatchObject({ numero: 1, desvio_fim_dias: 3, marcos: [{ id: 9, titulo: 'Inauguração das lojas', desvio_dias: 3 }] });
		expect(a.financeiro).toMatchObject({ percentual: 6.9, custo_estimado: 195740, custo_realizado: 13460.15, mao_obra_prevista: 10740, mao_obra_realizada: 8562.5 });
		expect(a.tarefas_visiveis).toBe(true);
		// O pago das derivadas usa as empresas liberadas
		expect(sqls(/sd_saude/)[0]).toMatch(/ct_pagar x WHERE x\.ID_PROJETO = 7 AND IFNULL\(x\.AGRUP_DESTINO, 0\) = 0 AND x\.FILIAL IN \(1\)/);
	});

	test('sem ver as tarefas: sem nomes nem lista; sem 1046.04 e 115.01: valores em R$ da mão de obra e do realizado null', async () => {
		preparar(false);
		sem('1046.04', '115.01');
		const r = await pedir(analise.analise, { params: { id: '7' } });
		const a = r.body.andamento;
		expect(a.saude.motivo).toMatch(/^1 tarefa vencida há \d+ dias$/);
		expect(a.atrasos).toMatchObject({ tarefas_vencidas: 1, lista: null });
		expect(a.proximo_marco).toMatchObject({ id: null, titulo: null, data: '2099-12-28' });
		expect(a.linha_base.marcos[0]).toMatchObject({ id: null, titulo: null, desvio_dias: 3 });
		expect(a.financeiro).toMatchObject({ percentual: 6.9, custo_estimado: null, custo_realizado: null, pago: null, mao_obra_prevista: null, mao_obra_realizada: null });
		expect(sqls(/LEFT JOIN teste_publico\.cad_vend v ON v\.CODIGO = t\.RESPONSAVEL_ID/)).toHaveLength(0);
	});

	test('base sem as tabelas: o painel segue com o físico das atividades e os blocos novos null', async () => {
		saude._interno.esquecerTabelas();
		quando(/information_schema\.TABLES/, [{ qtd: 2 }]);
		const r = await pedir(analise.analise, { params: { id: '7' } });
		expect(r.status).toBe(200);
		expect(r.body.andamento).toMatchObject({ saude: null, atrasos: null, financeiro: null, avanco: { fisico: 25, base: 'atividades' } });
	});

	test('burndown: horas previstas × apontadas por dia; sem horas, tarefas por conclusão', async () => {
		saude._interno.esquecerTabelas();
		quando(/information_schema\.TABLES/, [{ qtd: 5 }]);
		quando(/horas,\s+COALESCE\(SUM\(t\.TIPO = 'T'/, [{ horas: '20', tarefas: 2, ini: '2026-01-01', fim: '2026-01-10' }]);
		quando(/SUM\(a\.MINUTOS\) \/ 60 valor/, [{ data: '2026-01-02', valor: '5' }]);
		let r = await pedir(analise.secao, { params: { id: '7', secao: 'burndown' } });
		expect(r.status).toBe(200);
		expect(r.body).toMatchObject({ secao: 'burndown', modo: 'horas', total: 20, inicio: '2026-01-01', fim: '2027-06-30' });
		// Projeto de 18 meses: por semana (o ponto de 08/01 já desconta as 5 horas de 02/01)
		expect(r.body.agrupamento).toBe('semana');
		expect(r.body.pontos[1]).toMatchObject({ data: '2026-01-08', restante: 15 });
		quando(/horas,\s+COALESCE\(SUM\(t\.TIPO = 'T'/, [{ horas: '0', tarefas: 3, ini: null, fim: null }]);
		quando(/COUNT\(\*\) valor FROM teste_publico\.projeto_tarefa t/, [{ data: '2026-01-03', valor: 1 }]);
		r = await pedir(analise.secao, { params: { id: '7', secao: 'burndown' } });
		expect(r.body).toMatchObject({ modo: 'tarefas', total: 3 });
		// O início recua para a primeira conclusão (03/01, antes do início real de 05/01)
		expect(r.body.pontos[0]).toMatchObject({ data: '2026-01-03', restante: 2, ideal: 3 });
	});

	test('horas: por tarefa principal (subtarefas somadas na raiz), custo só com 1046.04, título só para quem vê as tarefas', async () => {
		saude._interno.esquecerTabelas();
		quando(/information_schema\.TABLES/, [{ qtd: 5 }]);
		jest.spyOn(saude, 'condicaoVerTarefas').mockResolvedValue('1 = 0');
		quando(/SELECT IF\(1 = 0, 1, 0\) ok/, [{ ok: 0 }]);
		quando(/t\.PAI_ID IS NULL AND t\.TIPO = 'T' ORDER BY/, [{ id: 1, titulo: 'Elétrica', situacao: 'E', horas_previstas: '10', percentual: '50' }, { id: 2, titulo: 'Cancelada', situacao: 'X', horas_previstas: null, percentual: 0 }]);
		quando(/COALESCE\(t3\.ID, t2\.ID, t1\.ID\) raiz/, [{ raiz: 1, minutos: 720, custo: '840', sem_custo: 0 }]);
		sem('1046.04');
		const r = await pedir(analise.secao, { params: { id: '7', secao: 'horas' } });
		expect(r.body.por_tarefa).toEqual([{
			tarefa_id: 1, titulo: null, situacao: 'E', fim_previsto: null, percentual: 50, horas_previstas: 10, horas_apontadas: 12,
			percentual_horas: 120, acima_do_previsto: true,
		}]);
		expect(r.body.tarefas_visiveis).toBe(false);
	});
});

describe('retrabalhos dos pedidos do projeto (1048.01)', () => {
	const LINHAS = [
		{ codigo: 1, situacao: 'R', pedido: 50, material: '100.456', horas: '2.5', custo_hora: '78.5', despesas: '50', despesas_pendentes: 0 },
		{ codigo: 2, situacao: 'A', pedido: 50, material: '0', horas: '1', custo_hora: '0', despesas: '30', despesas_pendentes: 1 },
	];
	const comRetrabalhos = () => {
		quando(/FROM teste_principal\.retrabalho r WHERE/, LINHAS);
		quando(/JOIN teste_financeiro\.ct_pagar x ON x\.CODIGO = d\.TITULO/, [{ valor: '20' }]);
	};

	test('indicador: quantidade, custos, % do vendido e margem à parte, sem mudar o pago nem a margem realizada', async () => {
		comRetrabalhos();
		const r = (await pedir(analise.analise, { params: { id: '7' }, query: { empresa: '1' } })).body.resultado;
		expect(r.retrabalhos).toMatchObject({
			quantidade: 2, pedidos: 1, abertos: 1, em_producao: 0, enviados: 0, resolvidos: 1, despesas_pendentes: 1, despesas_no_pago: 20,
			custo: { material: 100.46, horas: 3.5, mao_obra: 196.25, despesas: 80, total: 376.71, horas_sem_custo: 1 },
			percentual_vendido: 9,
		});
		expect(r.custo.pago).toBe(880);
		expect(r.margem.realizada.valor).toBe(270.5);
		// 1150,50 - 880 - (376,71 - 20 já no pago)
		expect(r.retrabalhos.margem_com_retrabalho.valor).toBe(-86.21);
		const sql = sqls(/FROM teste_principal\.retrabalho r WHERE/)[0];
		expect(sql).toMatch('ID_PROJETO = 7');
		expect(sql).toMatch('PROJETO_SERVICO_ID = 7');
		expect(sql).toMatch('r.FILIAL IN (1) AND r.FILIAL = 1');
	});

	test('sem 1048.01: indicador e seção bloqueados com o caminho, sem consultar os retrabalhos', async () => {
		comRetrabalhos();
		sem('1048.01');
		const r = await pedir(analise.analise, { params: { id: '7' } });
		expect(r.body.resultado.retrabalhos).toMatchObject({ bloqueado: true, permissao: '1048.01' });
		expect(r.body.bloqueios.retrabalhos.mensagem).toMatch('1048 - Retrabalhos');
		expect(r.body.permissoes.retrabalhos).toBe(false);
		const s = await pedir(analise.secao, { params: { id: '7', secao: 'retrabalhos' } });
		expect(s.status).toBe(403);
		expect(s.body.message).toMatch('1048.01');
		expect(sqls(/retrabalho/)).toHaveLength(0);
	});

	test('sem contas a pagar (115.01): mostra o custo, a margem fica sem valor e ct_pagar não é lida', async () => {
		comRetrabalhos();
		sem('115.01');
		const r = (await pedir(analise.analise, { params: { id: '7' } })).body.resultado.retrabalhos;
		expect(r.custo.total).toBe(376.71);
		expect(r.margem_com_retrabalho).toMatchObject({ valor: null, motivo: expect.stringMatching('115.01') });
		expect(sqls(/d\.TITULO AND x\.ID_PROJETO/)).toHaveLength(0);
	});

	test('base sem a tabela dos retrabalhos: o painel abre sem o indicador; outro erro não é escondido', async () => {
		const log = jest.spyOn(console, 'error').mockImplementation(() => {});
		const falhar = (code) => quando(/FROM teste_principal\.retrabalho r WHERE/, () => { throw Object.assign(new Error(code), { original: { code } }); });
		falhar('ER_NO_SUCH_TABLE');
		const r = await pedir(analise.analise, { params: { id: '7' } });
		expect(r.status).toBe(200);
		expect(r.body.resultado.retrabalhos).toBeNull();
		falhar('ER_LOCK_DEADLOCK');
		expect((await pedir(analise.analise, { params: { id: '7' } })).status).toBe(500);
		log.mockRestore();
	});

	test('seção: lista com custos, lançamentos que somam o custo, totais de todos, situação e período', async () => {
		comRetrabalhos();
		quando(/LEFT JOIN teste_principal\.retrabalho_classificacao k/, [{ codigo: 1, empresa: 1, data: '2026-03-05', pedido: 50, pedido_numero: 'PV-50', op_retrabalho: 9, situacao: 'R', descricao: ' Risco ', despesas_pendentes: 0 }]);
		quando(/JOIN teste_producao\.ajuste_empenho ae/, [{ retrabalho: 1, produto: 5, descricao: 'Chapa', custo: '50.228', quantidade: '2', base: 'utilizado' }]);
		quando(/retrabalho_despesa d LEFT JOIN/, [{ retrabalho: 1, id: 3, data: '2026-03-06', descricao: 'Frete', valor: '50', situacao: 'A', titulo: 88, fornecedor: 'Transportes Fictícios' }]);
		const r = await pedir(analise.secao, { params: { id: '7', secao: 'retrabalhos' }, query: { limit: '1', situacao: 'resolvidos', inicio: '2026-03-01', fim: '2026-03-31' } });
		expect(r.body).toMatchObject({ secao: 'retrabalhos', total: 2, limit: 1, totais: { total: 376.71 } });
		expect(r.body.itens[0]).toMatchObject({ codigo: 1, descricao: 'Risco', situacao_nome: 'Resolvido', custos: { total: 346.71 } });
		expect(r.body.custos.map((c) => [c.tipo, c.valor])).toEqual([['material', 100.46], ['mao_obra', 196.25], ['despesa', 50]]);
		expect(r.body.custos.reduce((s, c) => s + c.valor, 0)).toBeCloseTo(346.71, 2);
		const sql = sqls(/LEFT JOIN teste_principal\.retrabalho_classificacao k/)[0];
		expect(sql).toMatch("r.SITUACAO = 'R'");
		expect(sql).toMatch("BETWEEN '2026-03-01' AND '2026-03-31'");
		expect(sql).toMatch('LIMIT 1 OFFSET 0');
		// Despesa recusada não é custo
		expect(sqls(/retrabalho_despesa d LEFT JOIN/)[0]).toMatch("d.SITUACAO <> 'R'");
	});
});
