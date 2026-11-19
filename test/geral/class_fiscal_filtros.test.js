/*
 * Testes de Cadastros > Classificações fiscais, sem banco: catálogos do filtro avançado e das colunas, vigência (o SAX
 * grava 01/01/1981 no fim para "sem fim"), filtros prontos, listagem com filtro avançado/colunas/somente_total e a
 * janela das regras fiscais que usam a classificação.
 * Rodar: npx jest test/geral/class_fiscal_filtros
 */
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(async () => []), escape: (v) => `'${v}'` }));
jest.mock('../../utils/banco_empresa', () => ({
	banco: (sufixo) => `dp_${sufixo}`, prefixo: () => 'dp', config: () => '0', porEmpresa: (criar) => { const o = criar(); return () => o; },
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));

const publico = require('../../databases/sq_publico');
const { compilar } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/geral/class_fiscal_filtros');
const controller = require('../../controllers/geral/class_fiscal');

const resposta = () => {
	const r = { statusCode: 200, corpo: null };
	r.status = (c) => { r.statusCode = c; return r; };
	r.json = (c) => { r.corpo = c; return r; };
	return r;
};

beforeEach(() => {
	jest.clearAllMocks();
	publico.query.mockImplementation(async (sql) => {
		if (/COUNT\(\*\) AS total/.test(sql)) return [{ total: 3 }];
		if (/COUNT\(\*\) total FROM \(/.test(sql)) return [{ total: 2 }];
		if (/GROUP BY tipo/.test(sql)) return [{ tipo: 'ICMS', qtd: 1 }, { tipo: 'IPI/II', qtd: 1 }];
		if (/SELECT tipo, regra/.test(sql)) return [{ tipo: 'ICMS', regra: 4 }, { tipo: 'IPI/II', regra: 3 }];
		if (/information_schema\.COLUMNS WHERE TABLE_SCHEMA IN/.test(sql)) {
			return ['regras_icms', 'regras_ipi_ii'].flatMap((t) => [{ s: 'dp_publico', t, c: 'CLASS_FISCAL' }, { s: 'dp_publico', t, c: 'CODIGO' }]);
		}
		if (/information_schema/.test(sql)) return [{ x: 1 }];
		return [];
	});
});

describe('catálogos', () => {
	test('campos e colunas válidos; padrão NCM, descrição (fixa), produtos e vigência', () => {
		for (const c of Object.values(filtros.campos())) {
			expect(['texto', 'numero', 'data', 'lista', 'sn']).toContain(c.tipo);
			expect(typeof c.sql).toBe('string');
		}
		for (const chave of ['ncm', 'ex', 'descricao', 'capitulo', 'data_inicio', 'data_fim', 'vigente', 'ato', 'codigo_efd', 'gerar_efd', 'produtos', 'produtos_ativos', 'grades', 'regras', 'sem_descricao']) {
			expect(filtros.campos()[chave]).toBeTruthy();
		}
		expect(colunasGrid.colunasPadrao(filtros.colunas())).toEqual(['ncm', 'descricao', 'produtos', 'vigencia']);
		expect(colunasGrid.colunasValidas(filtros.colunas(), 'ex,cest')).toEqual(['descricao', 'ex', 'cest']);
	});

	test('vigência: 01/01/1981 no fim é "sem fim"; vigente = sem fim ou fim a partir de hoje', () => {
		const { sql } = compilar({ op: 'E', itens: [{ campo: 'vigente', operador: 'sim' }] }, filtros.campos());
		expect(sql).toContain("c.DATA_FIM <= '1981-01-01'");
		expect(sql).toContain('c.DATA_FIM >= CURDATE()');
		const fim = compilar({ op: 'E', itens: [{ campo: 'data_fim', operador: 'vazio' }] }, filtros.campos());
		expect(fim.sql).toContain("c.DATA_FIM > '1981-01-01'");
	});

	test('filtros prontos compilam', () => {
		for (const a of filtros.ATALHOS) expect(compilar(a.definicao, filtros.campos()).sql).toBeTruthy();
		const ncm = compilar({ op: 'E', itens: [{ campo: 'ncm', operador: 'comeca', valor: '3208.10' }] }, filtros.campos());
		expect(Object.values(ncm.repl)).toEqual(['320810%']);
	});
});

describe('listagem', () => {
	test('somente_total com filtro avançado: só a contagem, com os valores como parâmetro', async () => {
		const res = resposta();
		await controller.index({ query: { somente_total: '1', avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'ex', operador: 'diferente', valor: '00' }] }) } }, res);
		expect(res.corpo).toEqual({ total: 3 });
		const [sql, opcoes] = publico.query.mock.calls.find(([s]) => /COUNT\(\*\) AS total/.test(s));
		expect(sql).toContain("COALESCE(TRIM(TRIM(c.EX)), '') <> :fa0");
		expect(opcoes.replacements.fa0).toBe('00');
	});

	test('filtro inválido: 422; colunas escolhidas entram como col_<chave> e ordenam', async () => {
		const res = resposta();
		await controller.index({ query: { avancado: '{"op":"E","itens":[{"campo":"xx","operador":"igual","valor":"1"}]}' } }, res);
		expect(res.statusCode).toBe(422);
		await controller.index({ query: { colunas: 'ncm,descricao,regras', ordem: JSON.stringify([{ campo: 'regras', ordem: 'desc' }]) } }, resposta());
		const [sql] = publico.query.mock.calls.find(([s]) => /LIMIT :limit/.test(s));
		expect(sql).toContain('`col_regras`');
		expect(sql).toMatch(/ORDER BY `col_regras` DESC/);
	});

	test('regras fiscais que usam a classificação: só as tabelas que existem, paginadas e com o resumo', async () => {
		const res = resposta();
		await controller.regras({ params: { id: '3870' }, query: {} }, res);
		expect(res.corpo).toEqual({ total: 2, data: [{ tipo: 'ICMS', regra: 4 }, { tipo: 'IPI/II', regra: 3 }], resumo: [{ tipo: 'ICMS', qtd: 1 }, { tipo: 'IPI/II', qtd: 1 }] });
		const [sql] = publico.query.mock.calls.find(([s]) => /SELECT tipo, regra/.test(s));
		expect(sql).toContain('dp_publico.regras_icms');
		expect(sql).not.toContain('regra_ibscbs');
	});
});
