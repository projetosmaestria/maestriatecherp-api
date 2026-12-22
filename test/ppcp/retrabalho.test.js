jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `x_${n}`, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', chave: () => 'x', porEmpresa: (f) => { const v = f(); return () => v; } }));
const { compilar } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const f = require('../../controllers/ppcp/retrabalho_filtros');
const imp = require('../../services/ppcp/retrabalho_importacao');

describe('Retrabalhos: catálogos do filtro avançado e das colunas', () => {
	const campos = f.campos();
	const colunas = f.colunas();

	test('todos os atalhos compilam pelo catálogo', () => {
		for (const a of f.ATALHOS) expect(compilar(a.definicao, campos).sql).toBeTruthy();
	});

	test('colunas padrão com o número do retrabalho fixo', () => {
		expect(colunasGrid.colunasPadrao(colunas)).toEqual(['codigo', 'data_ocorrencia', 'pedido', 'cliente', 'dealer', 'classificacao', 'situacao']);
		expect(colunasGrid.colunasValidas(colunas, 'custo_total,xyz')).toEqual(['codigo', 'custo_total']);
	});

	test('projeto no filtro avançado e na grid pela regra do pedido (ou do pedido de origem da OP)', () => {
		const c = compilar({ op: 'E', itens: [{ campo: 'tem_projeto', operador: 'sim' }, { campo: 'projeto', operador: 'igual', valor: 7 }] }, campos);
		expect(c.sql).toContain('o.ID_PROJETO');
		expect(c.sql).toContain('x_producao.ped_prod');
		expect(colunasGrid.colunasValidas(colunas, 'projeto')).toEqual(['codigo', 'projeto']);
		expect(colunasGrid.selectExtra(colunas, ['projeto'])).toContain('x_publico.projeto');
		expect(f.SQL.doProjeto('projetos')).toMatch(/o\.ID_PROJETO IN \(:projetos\) OR o\.PROJETO_SERVICO_ID IN \(:projetos\)/);
	});

	test('dias até a resolução: da ocorrência (ou abertura) até a resolução, ou até hoje se não resolvido', () => {
		const expr = f.SQL.diasResolucao();
		expect(expr).toContain('COALESCE(r.DATA_OCORRENCIA, r.DATA_ABERTURA)');
		expect(expr).toContain("IF(r.SITUACAO = 'R', IFNULL(r.DATA_RESOLUCAO, CURDATE()), CURDATE())");
		expect(colunasGrid.colunasValidas(colunas, 'dias_resolucao')).toEqual(['codigo', 'dias_resolucao']);
		expect(colunasGrid.selectExtra(colunas, ['dias_resolucao'])).toContain('`col_dias_resolucao`');
		const c = compilar({ op: 'E', itens: [{ campo: 'dias_resolucao', operador: 'maior', valor: 15 }] }, campos);
		expect(c.sql).toContain('DATEDIFF(');
	});

	test('campo fora do catálogo é recusado', () => {
		expect(() => compilar({ op: 'E', itens: [{ campo: 'senha', operador: 'igual', valor: 1 }] }, campos)).toThrow();
	});
});

describe('Retrabalhos: leitura da planilha antiga', () => {
	test('colunas reconhecidas sem acento e sem diferença de maiúsculas', () => {
		expect(imp.normalizarLinha({ ID: '51V', OP: '042.26.001-01', 'DATA DA OCORRÊNCIA': '01/12/2026', 'Classificação': 'Produção', 'DESCRIÇÃO DO PRODUTO': 'Risco', STATUS: 'Produção', Extra: 'x' }))
			.toEqual({ id: '51V', op: '042.26.001-01', data_ocorrencia: '01/12/2026', classificacao: 'Produção', descricao: 'Risco', status: 'Produção' });
	});

	test('datas em dd/mm/aaaa, aaaa-mm-dd e número de série do Excel', () => {
		expect(imp.dataPlanilha('05/12/2026')).toBe('2026-12-05');
		expect(imp.dataPlanilha('2026-12-05')).toBe('2026-12-05');
		expect(imp.dataPlanilha(46000)).toBe('2025-12-09');
		expect(imp.dataPlanilha('31/02/2026')).toBeNull();
		expect(imp.dataPlanilha('')).toBe('');
	});

	test('situações da planilha', () => {
		expect(imp.STATUS[imp.chaveTexto('Produção')]).toBe('P');
		expect(imp.STATUS[imp.chaveTexto('em produção')]).toBe('P');
		expect(imp.STATUS[imp.chaveTexto('Concluído')]).toBe('R');
		expect(imp.STATUS[imp.chaveTexto('xx')]).toBeUndefined();
	});
});
