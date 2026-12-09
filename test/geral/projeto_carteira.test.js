/*
 * Carteira de projetos (controllers/geral/projeto_carteira.js): tela inicial do módulo Projetos (GET /projeto/painel)
 * e Resumo dos projetos (GET /projeto/resumo_projetos), sem banco. Cobre: 403 sem 1023.01 (nenhuma consulta), cada
 * bloco bloqueado sem a permissão da tela de origem (115.01, 102.01, 017.03/019.03, 424.01, 1033.01) e sem consulta à
 * tabela dele, empresa não liberada → 404 e omissão das não liberadas (condição de filiais nas consultas), números
 * iguais aos da prévia do projeto (mesmas consultas de projeto_resumo.js), títulos agrupados contados uma vez,
 * cancelados fora, "meus projetos" (responsável ou interessado) e o papel do usuário, períodos com o anterior,
 * filtro avançado (422) e catálogos com as permissões. Projeto é cadastro compartilhado (sem empresa): o "404 de
 * filial" vale para a empresa pedida no filtro.
 * Rodar: npx jest test/geral/projeto_carteira
 */
const mockBanco = { regras: [], executadas: [] };
const quando = (padrao, resposta) => mockBanco.regras.unshift([padrao, resposta]);
jest.mock('../../databases/sq_publico', () => ({
	query: jest.fn(async (sql) => {
		mockBanco.executadas.push(sql);
		const r = mockBanco.regras.find(([p]) => p.test(sql));
		if (!r) return [];
		return typeof r[1] === 'function' ? r[1](sql) : r[1];
	}),
	escape: (v) => `'${String(v).replace(/'/g, "\\'")}'`,
}));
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
jest.mock('../../utils/parametros_cliente', () => ({ sistema: jest.fn(async () => ({})) }));
jest.mock('../../utils/fornecedor_colaborador', () => ({ condicao: jest.fn(async () => '') }));
jest.mock('../../utils/visibilidade_producao', () => ({ condicao: jest.fn(async (req, a) => ` AND ${a}.FILIAL IN (1)`) }));
jest.mock('../../utils/projuris_campo', () => ({ permitido: jest.fn(async () => () => true), ROTULO: 'ProJuris' }));
jest.mock('../../controllers/financeiro/contas_receber', () => ({
	acessoRecebimentos: jest.fn(async () => ({ permitido: true, todos: false, restritoAoProprio: false })),
	condicaoAcesso: jest.fn(() => ''),
}));
jest.mock('../../controllers/vendas/pedido_venda_parametros', () => ({ visibilidade: jest.fn(async (req, a) => ` AND (${a}.FILIAL = 0 OR ${a}.FILIAL IN (1))`) }));

const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const receber = require('../../controllers/financeiro/contas_receber');
const carteira = require('../../controllers/geral/projeto_carteira');
const resumo = require('../../controllers/geral/projeto_resumo');
const cat = require('../../controllers/geral/projeto_carteira_filtros');

function pedir(fn, req) {
	return new Promise((resolve) => {
		const res = {
			statusCode: 200,
			status(c) { this.statusCode = c; return this; },
			json(d) { resolve({ status: this.statusCode, body: d }); },
			send(d) { resolve({ status: this.statusCode, body: d }); },
		};
		fn({ userId: 9, headers: {}, query: {}, params: {}, body: {}, ...req }, res);
	});
}
const sem = (...codigos) => helper.verificarPermissao.mockImplementation(async (c) => !codigos.includes(c));
const sqls = (padrao) => mockBanco.executadas.filter((s) => padrao.test(s));

beforeEach(() => {
	mockBanco.regras = [];
	mockBanco.executadas.length = 0;
	jest.clearAllMocks();
	helper.verificarPermissao.mockImplementation(async () => true);
	filiais.liberada.mockImplementation(async (req, f) => Number(f) === 1);
	filiais.condicao.mockImplementation(async (req, c) => ` AND ${c} IN (1)`);
	receber.acessoRecebimentos.mockImplementation(async () => ({ permitido: true, todos: false, restritoAoProprio: false }));
});

describe('permissão da tela (1023.01)', () => {
	test.each([['painel'], ['resumoProjetos']])('%s sem 1023.01: 403 com o caminho e nenhuma consulta', async (acao) => {
		sem('1023.01');
		const r = await pedir(carteira[acao], {});
		expect(r.status).toBe(403);
		expect(r.body.message).toMatch('1023 - Projetos (obras)');
		expect(r.body.message).toMatch('1023.01');
		expect(mockBanco.executadas).toHaveLength(0);
	});
});

describe('painel: blocos e permissões das telas de origem', () => {
	test('com todas as permissões, todos os blocos vêm com números', async () => {
		quando(/SELECT COUNT\(\*\) total, SUM\(\(projeto\.DATA_FIM_ESTIMADO/, [{ total: 3, atrasados: 1, iniciados_p: 2, iniciados_a: 1 }]);
		quando(/COUNT\(\*\) projetos, SUM\(\(d\.pago_p > 0 OR d\.aberto > 0\)\) com_movimento[\s\S]*ct_receb x/, [{ projetos: 2, com_movimento: 2, titulos: 4, pago: '300.10', aberto: '50', pago_p: '120', pago_a: '60' }]);
		quando(/COUNT\(\*\) projetos, SUM\(\(d\.pago_p > 0 OR d\.aberto > 0\)\) com_movimento[\s\S]*ct_pagar x/, [{ projetos: 1, com_movimento: 1, titulos: 1, pago: '100', custo_estourado: 1 }]);
		const r = await pedir(carteira.painel, {});
		expect(r.status).toBe(200);
		expect(r.body.permissoes).toEqual({ pagar: true, receber: true, vendas: true, ops: true, atividades: true });
		expect(r.body.hoje.receber).toMatchObject({ projetos: 2, titulos: 4, pago: 300.1, aberto: 50 });
		expect(r.body.hoje.pagar).toMatchObject({ pago: 100, custo_estourado: 1 });
		expect(r.body.hoje.saldo).toBe(200.1);
		expect(r.body.no_periodo.receber.recebido).toEqual({ valor: 120, anterior: 60, variacao: 100 });
		expect(r.body.no_periodo.projetos.iniciados).toEqual({ valor: 2, anterior: 1, variacao: 100 });
		expect(r.body.hoje.projetos).toMatchObject({ total: 3, atrasados: 1 });
		for (const b of ['receber', 'pagar', 'vendas', 'ops', 'atividades']) expect(r.body.hoje[b].bloqueado).toBeUndefined();
	});

	test.each([
		['pagar', ['115.01'], /ct_pagar x/],
		['receber', ['102.01'], /ct_receb x/],
		['vendas', ['017.03', '019.03'], /cad_orca c/],
		['ops', ['424.01'], /producoes p/],
		// O custo estimado da carteira (CUSTO_ESTIMADO_SQL, apelido ae) usa o das atividades quando o planejamento está vazio
		['atividades', ['1033.01'], /projeto_atividades a\b/],
	])('bloco %s sem %j: bloqueado com o caminho e a tabela nem é consultada', async (bloco, codigos, tabela) => {
		sem(...codigos);
		if (bloco === 'receber') receber.acessoRecebimentos.mockImplementation(async () => ({ permitido: false }));
		const r = await pedir(carteira.painel, {});
		expect(r.status).toBe(200);
		expect(r.body.permissoes[bloco]).toBe(false);
		expect(r.body.hoje[bloco]).toMatchObject({ bloqueado: true });
		expect(r.body.hoje[bloco].mensagem).toMatch('Solicite a um supervisor');
		expect(r.body.no_periodo[bloco]).toMatchObject({ bloqueado: true });
		expect(sqls(tabela)).toHaveLength(0);
		if (bloco === 'pagar' || bloco === 'receber') expect(r.body.hoje.saldo).toBeNull();
		if (bloco === 'pagar') expect(r.body.acompanhar.custo_estourado).toMatchObject({ bloqueado: true, permissao: '115.01' });
		if (bloco === 'receber') expect(r.body.carteira.recebimentos).toMatchObject({ bloqueado: true });
		if (bloco === 'vendas') expect(r.body.carteira.vendas.mensagem).toMatch('017.03');
	});

	test('só 017.03 (sem 019.03): orçamentos/pedidos visíveis, só os em aberto', async () => {
		sem('019.03');
		await pedir(carteira.painel, {});
		const sql = sqls(/JOIN teste_principal\.cad_orca c ON c\.CODIGO = vp\.orc/)[0];
		expect(sql).toMatch("c.SITUACAO IN ('EA', 'RE')");
	});
});

describe('empresas (filiais)', () => {
	test('empresa pedida que não está liberada: 404 sem consultar o movimento', async () => {
		const r = await pedir(carteira.painel, { query: { empresa: '2' } });
		expect(r.status).toBe(404);
		expect(mockBanco.executadas).toHaveLength(0);
		const r2 = await pedir(carteira.resumoProjetos, { query: { empresa: '2' } });
		expect(r2.status).toBe(404);
	});

	test('sem filtro, só as empresas liberadas entram em títulos, pedidos e OPs; com a empresa liberada, só ela', async () => {
		await pedir(carteira.painel, {});
		expect(sqls(/FROM teste_financeiro\.ct_receb x/).every((s) => s.includes('AND x.FILIAL IN (1)'))).toBe(true);
		expect(sqls(/FROM teste_financeiro\.ct_pagar x/).every((s) => s.includes('AND x.FILIAL IN (1)'))).toBe(true);
		expect(sqls(/cad_orca c ON/).every((s) => s.includes('c.FILIAL IN (1)'))).toBe(true);
		expect(sqls(/producoes p/).every((s) => s.includes('p.FILIAL IN (1)'))).toBe(true);
		mockBanco.executadas.length = 0;
		await pedir(carteira.painel, { query: { empresa: '1' } });
		expect(sqls(/FROM teste_financeiro\.ct_receb x/)[0]).toMatch('AND x.FILIAL = 1');
		expect(sqls(/cad_orca c ON/)[0]).toMatch('AND c.FILIAL = 1');
		expect(sqls(/producoes p/)[0]).toMatch('AND p.FILIAL = 1');
	});
});

describe('mesmas regras da prévia do projeto', () => {
	test('consultas por projeto iguais às da prévia (só muda o alvo): agrupados uma vez, cancelados fora', async () => {
		const ctx = await resumo.contexto({ userId: 9 }, { produtosResumo: false });
		const semAlvo = (s) => s.replace(/x\.ID_PROJETO (= 7|> 0)/, 'ALVO');
		expect(semAlvo(resumo.sqlReceber(ctx.receber, { codigo: 7 }))).toBe(semAlvo(resumo.sqlReceber(ctx.receber)));
		expect(semAlvo(resumo.sqlPagar(ctx.pagar, { codigo: 7 }))).toBe(semAlvo(resumo.sqlPagar(ctx.pagar)));
		expect(resumo.sqlReceber(ctx.receber)).toMatch('IFNULL(x.AGRUP_DESTINO, 0) = 0');
		expect(resumo.sqlPagar(ctx.pagar)).toMatch('IFNULL(x.AGRUP_DESTINO, 0) = 0');
		// Vendas: as mesmas somas e condições (a prévia consulta direto; a carteira, pelo vínculo pedido → projeto)
		const corpo = (s) => s.slice(s.indexOf('SUM('), s.indexOf(' FROM '));
		expect(corpo(resumo.sqlVendas(ctx.vendas, { codigo: 7 }))).toBe(corpo(resumo.sqlVendas(ctx.vendas)));
		expect(resumo.sqlVendas(ctx.vendas)).toMatch("SUM(c.SITUACAO <> 'CA') quantidade");
		expect(resumo.sqlVendas(ctx.vendas)).toMatch('UNION SELECT CODIGO orc, PROJETO_SERVICO_ID projeto');
		expect(resumo.sqlVendas(ctx.vendas)).toMatch(`${ctx.vendas.cond} GROUP BY vp.projeto) v LEFT JOIN (`);
		// Notas de venda dos pedidos do projeto, com a mesma visibilidade de Vendas
		expect(resumo.sqlVendas(ctx.vendas)).toMatch(`pn.COMP_VEND = 'V' WHERE c.SITUACAO <> 'CA'${ctx.vendas.cond}) z`);
		expect(resumo.sqlVendas(ctx.vendas, { codigo: 7 })).toMatch(ctx.vendas.cond);
	});

	test('o mesmo projeto tem os mesmos números na prévia e no Resumo dos projetos', async () => {
		const RECEBER = { titulos: 3, total: '1000', pago: '400.5', aberto: '599.5', vencido: '100', titulos_abertos: 2, titulos_vencidos: 1 };
		const PAGAR = { titulos: 1, total: '250', pago: '250', aberto: '0', vencido: '0', titulos_abertos: 0, titulos_vencidos: 0 };
		const VENDAS = { quantidade: 3, pedidos: 2, valor_vendido: '700', faturados: 1, valor_total: '900', valor_faturados: '300', aprovados: 1, valor_aprovados: '400', em_aberto: 1, valor_em_aberto: '200', cancelados: 1, valor_faturado_nf: '310' };
		quando(/ct_receb x WHERE x\.ID_PROJETO = 7/, [RECEBER]);
		quando(/ct_pagar x WHERE x\.ID_PROJETO = 7/, [PAGAR]);
		quando(/FROM teste_principal\.cad_orca c\s+WHERE \(c\.ID_PROJETO = 7 OR/, [VENDAS]);
		const req = { userId: 9 };
		const ctx = await resumo.contexto(req, { blocos: ['pagar', 'receber', 'vendas'], produtosResumo: false });
		const fin = await resumo.financeiro(req, 7, ctx);
		const vend = await resumo.vendas(req, 7, false, ctx);
		// Resumo dos projetos: a linha calculada pelo banco a partir das mesmas tabelas derivadas
		quando(/ORDER BY projeto\.ID_PROJETO DESC/, [{
			codigo: 7, descricao: 'Obra fictícia', ativo: 'S', papel: 'ambos', atrasado: 'N', dias_atraso: 0,
			a_receber: RECEBER.aberto, recebido: RECEBER.pago, receber_vencido: RECEBER.vencido, a_pagar: PAGAR.aberto, pago: PAGAR.pago,
			saldo: Number(RECEBER.pago) - Number(PAGAR.pago), pedidos_total: VENDAS.pedidos, pedidos_faturados: VENDAS.faturados,
			pedidos_nao_faturados: VENDAS.aprovados, vendas_total: VENDAS.valor_vendido, vendas_faturadas: VENDAS.valor_faturados, faturado_nf: VENDAS.valor_faturado_nf,
			orcamentos_abertos: VENDAS.em_aberto, valor_orcamentos_abertos: VENDAS.valor_em_aberto,
		}]);
		quando(/SELECT COUNT\(\*\) total, SUM/, [{ total: 1 }]);
		const r = await pedir(carteira.resumoProjetos, { query: { texto: '7,' } });
		const l = r.body.data[0];
		expect(l).toMatchObject({ recebido: fin.receber.pago, a_receber: fin.receber.aberto, receber_vencido: fin.receber.vencido, pago: fin.pagar.pago, a_pagar: fin.pagar.aberto, saldo: fin.saldo });
		expect(l).toMatchObject({ pedidos_total: vend.pedidos, pedidos_faturados: vend.faturados, pedidos_nao_faturados: vend.nao_faturados, vendas_total: vend.valor_vendido, vendas_faturadas: vend.valor_faturados, faturado_nf: vend.valor_faturado_nf, orcamentos_abertos: vend.em_aberto, valor_orcamentos_abertos: vend.valor_em_aberto });
		// Decisão 12: "não faturados" são só os pedidos aprovados (o orçamento em aberto fica à parte)
		expect(vend).toMatchObject({ nao_faturados: 1, valor_nao_faturados: 400, em_aberto: 1, pedidos: 2, valor_vendido: 700 });
		expect(vend.cancelados).toBe(1);
		// As tabelas derivadas do resumo são as mesmas consultas da prévia, sem o alvo
		const sql = sqls(/ORDER BY projeto\.ID_PROJETO DESC/)[0];
		expect(sql).toMatch(resumo.sqlReceber(ctx.receber));
		expect(sql).toMatch(resumo.sqlPagar(ctx.pagar));
		expect(sql).toMatch('projeto.ID_PROJETO = 7');
	});
});

describe('meus projetos e papel do usuário', () => {
	test('meus=1: responsável OU interessado; o papel vem em cada projeto', async () => {
		quando(/AND \(COALESCE\(projeto\.LIG_ID_RESPONSAVEL, 0\) = 9 OR EXISTS[\s\S]*ORDER BY projeto\.DATA_FIM_ESTIMADO/, [
			{ codigo: 1, descricao: 'A', papel: 'responsavel', atrasado: 'S', dias_atraso: 4, fim_estimado: '2026-11-01' },
			{ codigo: 2, descricao: 'B', papel: 'interessado', atrasado: 'S', dias_atraso: 2 },
			{ codigo: 3, descricao: 'C', papel: 'ambos', atrasado: 'S', dias_atraso: 1 },
		]);
		quando(/SELECT COUNT\(\*\) total, SUM\(\(projeto\.DATA_FIM_ESTIMADO/, [{ total: 3, atrasados: 3, meu_responsavel: 1, meu_interessado: 1, meu_ambos: 1 }]);
		const r = await pedir(carteira.painel, { query: { meus: '1' } });
		expect(r.body.filtros.meus).toBe(true);
		expect(r.body.acompanhar.atrasados.itens.map((i) => i.papel)).toEqual(['responsavel', 'interessado', 'ambos']);
		expect(r.body.acompanhar.atrasados.itens[0].prazos).toMatchObject({ atrasado: true, dias_atraso: 4 });
		expect(r.body.hoje.projetos.meus).toEqual({ total: 3, responsavel: 1, interessado: 1, ambos: 1 });
		const sql = sqls(/SELECT COUNT\(\*\) total, SUM\(\(projeto\.DATA_FIM_ESTIMADO/)[0];
		expect(sql).toMatch('ip.LIG_ID_COLABORADOR = 9');
		expect(carteira._interno.PAPEL(9)).toMatch("THEN 'ambos'");
	});

	test('responsavel=eu filtra só o responsável; valor inválido é 422', async () => {
		await pedir(carteira.painel, { query: { responsavel: 'eu' } });
		expect(sqls(/SELECT COUNT\(\*\) total/)[0]).toMatch('AND COALESCE(projeto.LIG_ID_RESPONSAVEL, 0) = 9');
		const r = await pedir(carteira.painel, { query: { responsavel: 'x' } });
		expect(r.status).toBe(422);
	});
});

describe('período', () => {
	test('padrão: mês atual do dia 1º até hoje, comparado com o mesmo trecho do mês anterior', () => {
		const p = carteira._interno.periodo({});
		const h = resumo.hoje();
		expect(p.tipo).toBe('mes');
		expect(p.ini).toBe(`${h.slice(0, 7)}-01`);
		expect(p.fim).toBe(h);
		expect(p.anterior.ini.slice(8)).toBe('01');
	});
	test('meses inteiros vão para os meses inteiros anteriores; trecho, para o mesmo trecho', () => {
		const { periodoAnterior } = carteira._interno;
		expect(periodoAnterior('2026-09-01', '2026-09-30')).toEqual({ ini: '2026-08-01', fim: '2026-08-31' });
		expect(periodoAnterior('2026-03-01', '2026-03-31')).toEqual({ ini: '2026-02-01', fim: '2026-02-28' });
		expect(periodoAnterior('2026-03-05', '2026-03-31')).toEqual({ ini: '2026-02-05', fim: '2026-02-28' });
		expect(periodoAnterior('2026-01-01', '2026-11-21', 'ano')).toEqual({ ini: '2025-01-01', fim: '2025-11-21' });
		expect(carteira._interno.periodo({ periodo: '30d' }).anterior.fim).toBeDefined();
	});
	test('personalizado inválido ou invertido: 422', async () => {
		let r = await pedir(carteira.painel, { query: { periodo: 'personalizado', data_inicial: '2026-02-30', data_final: '2026-03-01' } });
		expect(r.status).toBe(422);
		r = await pedir(carteira.painel, { query: { data_inicial: '2026-05-01', data_final: '2026-04-01' } });
		expect(r.status).toBe(422);
		expect(r.body.message).toMatch('anterior à inicial');
	});
	test('as datas entram na consulta como texto conferido (sem parâmetros nomeados)', async () => {
		await pedir(carteira.painel, { query: { periodo: 'personalizado', data_inicial: '2026-10-01', data_final: '2026-10-31' } });
		const sql = sqls(/FROM teste_financeiro\.ct_receb x/)[0];
		expect(sql).toMatch("x.DATA_PGTO BETWEEN '2026-10-01' AND '2026-10-31'");
		expect(sql).toMatch("x.DATA_PGTO BETWEEN '2026-09-01' AND '2026-09-30'");
		expect(mockBanco.executadas.some((s) => /:[a-z_]+\b/.test(s.replace(/'[^']*'/g, '')))).toBe(false);
	});
});

describe('Resumo dos projetos', () => {
	test('colunas dos blocos sem permissão vêm null e o bloco aparece em bloqueios (sem 115.01)', async () => {
		sem('115.01');
		quando(/ORDER BY/, [{ codigo: 7, descricao: 'Obra', ativo: 'S', recebido: '10', a_pagar: null, pago: null }]);
		quando(/SELECT COUNT\(\*\) total, SUM/, [{ total: 1, recebido: '10' }]);
		const r = await pedir(carteira.resumoProjetos, {});
		expect(r.status).toBe(200);
		expect(r.body.data[0]).toMatchObject({ recebido: 10, pago: null, a_pagar: null, saldo: null, custo_estourado: null });
		expect(r.body.bloqueios.pagar).toMatchObject({ bloqueado: true, permissao: '115.01' });
		expect(r.body.totais).toMatchObject({ projetos: 1, recebido: 10, pago: null, saldo: null });
		expect(sqls(/ct_pagar/)).toHaveLength(0);
	});

	test('somente_total, ordem por coluna liberada e ordem por coluna bloqueada (ignorada)', async () => {
		quando(/SELECT COUNT\(\*\) total, SUM/, [{ total: 42 }]);
		let r = await pedir(carteira.resumoProjetos, { query: { somente_total: '1' } });
		expect(r.body).toEqual({ total: 42 });
		await pedir(carteira.resumoProjetos, { query: { ordem: JSON.stringify([{ campo: 'vendas_total', ordem: 'desc' }]) } });
		expect(sqls(/ORDER BY `vendas_total` DESC/)).toHaveLength(1);
		sem('017.03', '019.03');
		mockBanco.executadas.length = 0;
		r = await pedir(carteira.resumoProjetos, { query: { ordem: JSON.stringify([{ campo: 'vendas_total', ordem: 'desc' }]) } });
		expect(sqls(/ORDER BY projeto\.ID_PROJETO DESC/)).toHaveLength(1);
	});

	test('filtro avançado: compila pelo catálogo; campo de bloco sem permissão ou definição inválida é 422', async () => {
		const avancado = JSON.stringify({ op: 'E', itens: [{ campo: 'atrasado', operador: 'sim' }] });
		let r = await pedir(carteira.resumoProjetos, { query: { avancado } });
		expect(r.status).toBe(200);
		expect(sqls(/SELECT COUNT/)[0]).toMatch("IF((projeto.DATA_FIM_ESTIMADO IS NOT NULL");
		sem('115.01');
		r = await pedir(carteira.resumoProjetos, { query: { avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'pago', operador: 'maior', valor: 1 }] }) } });
		expect(r.status).toBe(422);
		r = await pedir(carteira.resumoProjetos, { query: { avancado: '{"op":"E","itens":[{"campo":"nao_existe","operador":"igual","valor":1}]}' } });
		expect(r.status).toBe(422);
	});

	test('busca por texto escapada e código exato', async () => {
		await pedir(carteira.resumoProjetos, { query: { texto: "obra 'x' :hoje" } });
		expect(sqls(/SELECT COUNT/)[0]).toMatch("projeto.DESCRICAO LIKE '%obra \\'x\\' :hoje%'");
		mockBanco.executadas.length = 0;
		await pedir(carteira.resumoProjetos, { query: { texto: '12,' } });
		expect(sqls(/SELECT COUNT/)[0]).toMatch('projeto.ID_PROJETO = 12');
	});

	test('catálogos: colunas e campos dos blocos só com a permissão da tela de origem', async () => {
		sem('115.01', '424.01');
		const req = { userId: 9 };
		const permitido = await cat.permitido(req);
		const colunas = cat.colunas();
		const campos = cat.campos();
		expect(permitido('pago', colunas.pago)).toBe(false);
		expect(permitido('saldo', colunas.saldo)).toBe(false);
		expect(permitido('ops_abertas', colunas.ops_abertas)).toBe(false);
		expect(permitido('recebido', colunas.recebido)).toBe(true);
		expect(permitido('vendas_total', campos.vendas_total)).toBe(true);
		for (const k of ['pedidos_faturados', 'pedidos_nao_faturados', 'vendas_total', 'a_pagar', 'pago', 'a_receber', 'recebido', 'saldo']) {
			expect(colunas[k].padrao).toBe(true);
			expect(campos[k]).toBeDefined();
		}
		quando(/FROM teste_publico\.cad_status/, [{ valor: 2, texto: 'Em execução' }]);
		const r = await pedir(cat.catalogo, {});
		expect(r.body.campos.map((c) => c.campo)).not.toContain('pago');
		expect(r.body.campos.find((c) => c.campo === 'status').opcoes).toHaveLength(1);
		expect(r.body.atalhos.map((a) => a.nome)).not.toContain('Pago acima do custo estimado');
	});

	test('tela registrada nas colunas escolhidas e nos filtros salvos (TELAS)', () => {
		// Lido do fonte: os dois módulos carregam models com conexão
		const fonte = (m) => require('fs').readFileSync(require.resolve(m), 'utf8');
		expect(fonte('../../controllers/geral/grid_preferencia')).toMatch(/resumo_projetos: \(\) => \{\s+const f = require\('\.\/projeto_carteira_filtros'\)/);
		expect(fonte('../../controllers/geral/filtro_salvo')).toMatch(/resumo_projetos: \(\) => \{\s+const f = require\('\.\/projeto_carteira_filtros'\);\s+return \{ nome: 'Resumo dos projetos'/);
	});
});

// Etapa 6 da gestão de projetos: portfólio (indicadores de andamento no Resumo) e saúde na tela inicial
describe('portfólio e saúde (etapa 6)', () => {
	const saude = require('../../utils/projeto_saude');
	// projeto_tarefa (visibilidade das tarefas) depende dos models: aqui quem pede vê as tarefas de todos os projetos
	const comTabelas = (sim = true) => {
		saude._interno.esquecerTabelas();
		quando(/information_schema\.TABLES/, [{ qtd: sim ? 5 : 3 }]);
		jest.spyOn(saude, 'condicaoVerTarefas').mockResolvedValue('1 = 1');
	};
	const listagem = () => sqls(/^SELECT projeto\.ID_PROJETO codigo/).pop();

	test('sem `colunas`, calcula só as de andamento padrão (saúde e % físico), com as derivadas', async () => {
		comTabelas();
		quando(/ORDER BY/, [{ codigo: 12, descricao: 'Obra', saude: 'atrasado', saude_ordem: 1, fisico: '50.6' }]);
		const r = await pedir(carteira.resumoProjetos, {});
		expect(r.body.indicadores).toEqual(['saude', 'fisico']);
		expect(r.body.data[0]).toMatchObject({ saude: 'atrasado', saude_nome: 'Atrasado', fisico: 50.6, financeiro: null, saude_motivo: null });
		expect(listagem()).toMatch(/\) sdt ON sdt\.projeto = projeto\.ID_PROJETO/);
		expect(Object.keys(cat.colunas()).filter((k) => cat.colunas()[k].indicador && cat.colunas()[k].padrao)).toEqual(['saude', 'fisico']);
	});

	test('colunas sem andamento, sem filtro de saúde: nenhuma derivada (decisão 15)', async () => {
		comTabelas();
		const r = await pedir(carteira.resumoProjetos, { query: { colunas: 'codigo,projeto,pago' } });
		expect(r.body.indicadores).toEqual([]);
		expect(mockBanco.executadas.some((s) => /\) sdt ON /.test(s))).toBe(false);
	});

	test('filtro `saude`: valida (422) e entra na contagem e na listagem; a ordem por saúde pede a coluna', async () => {
		comTabelas();
		let r = await pedir(carteira.resumoProjetos, { query: { saude: 'atrasado,xx' } });
		expect(r.status).toBe(422);
		r = await pedir(carteira.resumoProjetos, { query: { saude: 'atrasado,atencao', colunas: 'codigo', ordem: JSON.stringify([{ campo: 'saude', ordem: 'asc' }]) } });
		expect(r.status).toBe(200);
		expect(r.body.filtros.saude).toEqual(['atrasado', 'atencao']);
		expect(r.body.indicadores).toEqual(['saude']);
		expect(sqls(/SELECT COUNT\(\*\) total/)[0]).toMatch(/END\) IN \('atrasado', 'atencao'\)/);
		expect(listagem()).toMatch(/ORDER BY `saude_ordem` ASC/);
	});

	test('filtro avançado com campo de andamento junta as derivadas; motivo calculado em JS a partir dos componentes', async () => {
		comTabelas();
		quando(/ORDER BY/, [{ codigo: 13, descricao: 'Estudo', sd_fim_estimado: '2099-01-01', sd_tarefas: 4, sd_tarefas_vencidas: 1, sd_tarefa_vencida_desde: '2020-01-01', sd_fisico: '0', sd_tempo: '0', sd_saude: 'atencao' }]);
		const avancado = JSON.stringify({ op: 'E', itens: [{ campo: 'saude', operador: 'em', valor: ['atencao'] }] });
		const r = await pedir(carteira.resumoProjetos, { query: { avancado, colunas: 'codigo,saude_motivo' } });
		expect(r.status).toBe(200);
		expect(r.body.data[0].saude_motivo).toMatch(/^1 tarefa vencida há \d+ dias$/);
		expect(sqls(/SELECT COUNT\(\*\) total/)[0]).toMatch(/\) sdt ON /);
	});

	test('base sem as tabelas das etapas 1 a 4: colunas de andamento null e filtro de saúde 422', async () => {
		comTabelas(false);
		let r = await pedir(carteira.resumoProjetos, {});
		expect(r.body.indicadores).toEqual([]);
		r = await pedir(carteira.resumoProjetos, { query: { saude: 'atrasado' } });
		expect(r.status).toBe(422);
		comTabelas();
	});

	test('tela inicial: contagem por saúde e os 5 mais atrasados no universo "Em acompanhamento"', async () => {
		comTabelas();
		quando(/situacao, COUNT\(\*\) quantidade/, [{ situacao: 'atrasado', quantidade: 2 }, { situacao: 'no_prazo', quantidade: 5 }]);
		quando(/= 'atrasado'\s+ORDER BY sd_dias_atraso DESC/, [{ codigo: 14, descricao: 'Sede', sd_fim_estimado: '2020-01-10', sd_dias_atraso: 30, sd_saude: 'atrasado' }]);
		const r = await pedir(carteira.painel, {});
		expect(r.body.saude.contagem).toEqual({ atrasado: 2, atencao: 0, no_prazo: 5, sem_cronograma: 0, concluido: 0 });
		expect(r.body.saude.total).toBe(7);
		expect(r.body.saude.piores[0]).toMatchObject({ codigo: 14, id: 14, situacao: 'atrasado', dias_atraso: 30 });
		expect(r.body.saude.piores[0].motivo).toMatch(/^Fim estimado vencido há \d+ dias \(10\/01\/2020\)$/);
		expect(sqls(/situacao, COUNT\(\*\) quantidade/)[0]).toMatch(/INTERVAL 12 MONTH/);
	});
});
