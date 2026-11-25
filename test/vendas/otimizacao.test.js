/*
 * Limpeza de vendas (Otimiza Orçamento / Pedido / Faturamento): filtros e condições das listas, códigos, tradução do
 * erro de chave estrangeira (puras) e a exclusão com banco simulado (ordem das tabelas do desktop, recusa com motivo
 * sem apagar nada, situação da tela, financeiro opcional).
 */
const executados = [];
const ESTADO = { pedido: { codigo: 10, situacao: 'EA' }, bloqueio: false, nota: { codigo: 50, filial: 1, serie: '1', numero: 123, total: 10, ent_sai: 'S' }, titulos: [], fkFalha: false };
jest.mock('../../services/financeiro/baixa/banco', () => {
	class ErroBaixa extends Error { constructor(status, message, detalhes) { super(message); this.status = status; this.detalhes = detalhes; } }
	return {
		ErroBaixa, PRI: () => 'pri', PUB: () => 'pub', FIN: () => 'fin', moeda: (v) => String(v),
		emTransacao: (_, fn) => fn({}),
		executar: async (sql, params) => {
			if (ESTADO.fkFalha && /DELETE FROM pri\.cad_orca/.test(sql)) {
				throw Object.assign(new Error('Cannot delete or update a parent row: a foreign key constraint fails (`x_principal`.`cad_orca`, CONSTRAINT `cad_orca_ibfk_4`)'));
			}
			executados.push({ sql: sql.replace(/\s+/g, ' ').trim(), params });
		},
		consultar: async (sql) => {
			if (/FROM pri\.cad_orca co\s+WHERE co\.CODIGO = :codigo/.test(sql)) return ESTADO.pedido ? [ESTADO.pedido] : [];
			if (/FROM pri\.cad_nf n/.test(sql)) return ESTADO.nota ? [ESTADO.nota] : [];
			if (/FROM pri\.hist_orc/.test(sql)) return ESTADO.bloqueio ? [{ c: 10 }] : [];
			if (/FROM fin\.ct_receb WHERE CHAVE_MVTO = :nota/.test(sql)) return ESTADO.titulos;
			if (/SELECT CHEQ_EMIT_RECEB|SELECT CARTAO|SELECT CREDITO|SELECT MVTO_CONTA|SELECT MVTO_CAIXA|SELECT LOTE_SERIE/.test(sql)) return /MVTO_CONTA/.test(sql) ? [{ c: 77 }] : [];
			return [];
		},
	};
});
jest.mock('../../services/vendas/otimizacao/consulta', () => {
	const real = jest.requireActual('../../services/vendas/otimizacao/consulta');
	const todas = new Set(['grad_orca', 'pro_orca', 'comp_orca', 'carac_orca', 'lotes_series_orca', 'ser_orca', 'check_os', 'vend_orca', 'par_orca', 'obs_orc', 'cad_orca', 'hist_orc',
		'dados_exportacao', 'desp_fatur', 'mvto_produtos', 'mvto_servicos', 'mvto_tributos', 'obs_mvto_prod', 'margem_mvto_prod', 'mvto_lotes_series', 'mvto_saldos', 'ref_mvto',
		'fatur_refer', 'adic_fatur', 'di_fatur', 'pedidos_nf', 'itens_ped_fatur', 'lotes_series_ped_fatur', 'xml_fatur', 'vend_nf', 'comis_pgto', 'comis_ger', 'cad_nf']);
	return {
		...real, estrutura: async () => ({ pri: todas, fin: new Set(['ct_receb', 'ct_pagar', 'contas_mvtos', 'mv_conta']), pub: new Set(['lotes_series']) }),
		bloqueiosPedidos: async (c) => new Map(c.map((x) => [x, ESTADO.bloqueio ? ['tem histórico de alterações'] : []])),
		bloqueiosNotas: async (c) => new Map(c.map((x) => [x, []])),
	};
});
const regras = require('../../services/vendas/otimizacao/regras');
const exclusao = require('../../services/vendas/otimizacao/exclusao');

const falha = (fn) => { try { fn(); } catch (e) { return e; } throw new Error('não lançou'); };
beforeEach(() => {
	executados.length = 0;
	Object.assign(ESTADO, { pedido: { codigo: 10, situacao: 'EA' }, bloqueio: false, titulos: [], fkFalha: false });
});

test('orçamentos: situações do desktop marcadas; só "gerado no sistema" filtra TIPO 1 sem tirar o reprovado', () => {
	const f = regras.filtrosPedido('orcamento', { de: '2026-01-01', ate: '2026-01-31', cliente: '5', garantia: 'S' });
	expect(f.situacoes).toEqual(['sistema', 'fora', 'reprovado']);
	const so = regras.condicoesPedido(regras.filtrosPedido('orcamento', { situacoes: 'sistema,reprovado' }), { filiais: ' AND co.FILIAL IN (1)' });
	expect(so.sql).toContain("(co.SITUACAO <> 'EA' OR co.TIPO = '1')");
	expect(so.params.situacoes).toEqual(['EA', 'RE']);
	expect(so.sql.endsWith(' AND co.FILIAL IN (1)')).toBe(true);
	const c = regras.condicoesPedido(f);
	expect(c.sql).toContain("co.COM_GARANTIA = 'S'");
	expect(c.params).toMatchObject({ cliente: 5, de: '2026-01-01', ate: '2026-01-31 23:59:59' });
	expect(regras.condicoesPedido(regras.filtrosPedido('orcamento', { situacoes: '' })).sql).toContain('1 = 0');
});

test('pedidos: situações AI/AP/FI/FP/BM; garantia não se aplica; tipo inexistente e período invertido recusados', () => {
	const f = regras.filtrosPedido('pedido', { situacoes: 'FI,BM,XX', destacados: 'S', garantia: 'S' });
	expect(f).toMatchObject({ situacoes: ['FI', 'BM'], destacados: true, garantia: false });
	expect(regras.condicoesPedido(f).params.situacoes).toEqual(['FI', 'BM']);
	expect(falha(() => regras.filtrosPedido('nota')).status).toBe(404);
	expect(falha(() => regras.filtrosPedido('pedido', { de: '2026-02-01', ate: '2026-01-01' })).status).toBe(422);
});

test('notas: período obrigatório, transação empresa-código, cliente/fornecedor e vendedor parametrizados', () => {
	expect(falha(() => regras.filtrosNota({})).detalhes).toEqual(['Informe o período de entrada/saída das notas.']);
	const { sql, params } = regras.condicoesNota(regras.filtrosNota({ de: '2026-01-01', ate: '2026-01-31', transacao: '2-15', cli_for: 'F', codigo_cli_for: '9', vendedor: '3', serie: '4' }));
	expect(sql).toContain('tr.FILIAL = :tr_filial AND tr.CODIGO = :tr_codigo');
	expect(params).toMatchObject({ tr_filial: 2, tr_codigo: 15, cli_for: 'F', cod_cf: 9, vendedor: 3, serie: 4 });
	expect(falha(() => regras.filtrosNota({ de: '2026-01-01', ate: '2026-01-31', transacao: '2; DROP' })).status).toBe(422);
});

test('códigos: inteiros sem repetir, ao menos um e no máximo 200 por vez', () => {
	expect(regras.codigos('3, 3, x, -1, 7')).toEqual([3, 7]);
	expect(falha(() => regras.codigos([])).message).toBe('Marque ao menos um registro.');
	expect(falha(() => regras.codigos(Array.from({ length: 201 }, (_, i) => i + 1))).status).toBe(422);
});

test('erro de chave estrangeira vira motivo; outro erro não', () => {
	expect(regras.motivoChaveEstrangeira(new Error('Cannot delete or update a parent row: a foreign key constraint fails (`a_principal`.`hist_orc`, CONSTRAINT `x`)')))
		.toBe('está ligado a hist_orc e o banco não deixa excluir');
	expect(regras.motivoChaveEstrangeira(new Error('Lock wait timeout'))).toBeNull();
});

test('exclusão do orçamento: as tabelas do desktop na ordem e o cabeçalho por último; log do desktop', async () => {
	const r = await exclusao.excluirPedidos('orcamento', [10]);
	expect(r).toMatchObject({ excluidos: [10], recusados: [], logs: ['ORÇAMENTO DE VENDA (LIMPEZA) - Cód.: 10'] });
	expect(executados.map((x) => x.sql.match(/FROM pri\.(\w+)/)[1])).toEqual(['grad_orca', 'pro_orca', 'comp_orca', 'carac_orca', 'lotes_series_orca', 'ser_orca', 'check_os',
		'vend_orca', 'par_orca', 'obs_orc', 'cad_orca']);
});

test('recusas sem apagar nada: histórico, situação de outra tela e erro de chave estrangeira (desfeito)', async () => {
	ESTADO.bloqueio = true;
	expect((await exclusao.excluirPedidos('orcamento', [10])).recusados).toEqual([{ codigo: 10, motivos: ['tem histórico de alterações'] }]);
	expect(executados).toEqual([]);
	ESTADO.bloqueio = false;
	ESTADO.pedido = { codigo: 10, situacao: 'FI' };
	expect((await exclusao.excluirPedidos('orcamento', [10])).recusados[0].motivos[0]).toMatch(/Faturado integralmente, que não é desta limpeza/);
	ESTADO.pedido = { codigo: 10, situacao: 'FI' };
	ESTADO.fkFalha = true;
	const r = await exclusao.excluirPedidos('pedido', [10]);
	expect(r.recusados).toEqual([{ codigo: 10, motivos: ['está ligado a cad_orca e o banco não deixa excluir'] }]);
	ESTADO.pedido = null;
	expect((await exclusao.excluirPedidos('pedido', [10])).recusados[0].motivos[0]).toMatch(/não encontrado/);
});

test('nota: sem financeiro não toca nos títulos; com financeiro apaga comissões, movimentos e títulos baixados', async () => {
	let r = await exclusao.excluirNotas([50]);
	const tabelas = executados.map((x) => x.sql.match(/FROM (\w+)\.(\w+)/).slice(1).join('.'));
	expect(tabelas[0]).toBe('pri.dados_exportacao');
	expect(tabelas[tabelas.length - 1]).toBe('pri.cad_nf');
	expect(tabelas.some((x) => /comis_|fin\./.test(x))).toBe(false);
	expect(r.logs[0]).toBe('FATURAMENTO DE VENDA(LIMPEZA) - Empresa: 1 Série: 1 Documento: 123, Ent/Sai: "S", Valor: 10');
	executados.length = 0;
	ESTADO.titulos = [{ codigo: 900, caixa: 0, filial: 1, documento: 'D1', pessoa: 8, valor: 10 }];
	r = await exclusao.excluirNotas([50], { financeiro: true });
	const fin = executados.map((x) => x.sql.match(/FROM (\w+)\.(\w+)/).slice(1).join('.'));
	expect(fin).toEqual(expect.arrayContaining(['pri.comis_pgto', 'pri.comis_ger', 'fin.mv_conta', 'fin.contas_mvtos', 'fin.ct_receb']));
	expect(fin.indexOf('fin.ct_receb')).toBeLessThan(fin.indexOf('pri.cad_nf'));
	expect(r.logs[0]).toMatch(/^CONTAS A RECEBER\(LIMPEZA\) - Empresa: 1, Documento: D1, Cliente: 8/);
});

test('reprovar: só orçamentos em aberto', async () => {
	const r = await exclusao.reprovarOrcamentos([10, 11]);
	expect(r).toMatchObject({ reprovados: [], ignorados: [10, 11] });
	expect(executados).toEqual([]);
});
