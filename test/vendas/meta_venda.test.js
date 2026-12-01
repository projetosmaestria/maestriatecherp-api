/*
 * Testes das metas de vendas (services/vendas/meta_venda), sem banco: normalização do que a tela manda (período,
 * empresa, cálculo, vendedores, departamentos, transações), sobreposição de períodos e o catálogo da grid/filtro
 * avançado. O fluxo gravado (nova, sobreposta, alteração, ativar/inativar, exclusão) foi testado no banco real com metas TESTE.
 * Rodar: npx jest test/vendas/meta_venda
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const o = f(); return () => o; } }));

const regras = require('../../services/vendas/meta_venda/regras');
const catalogo = require('../../services/vendas/meta_venda/catalogo');
const { compilar } = require('../../utils/filtro_avancado');

const base = (extra = {}) => ({ descricao: 'NOVEMBRO', data_inicial: '2026-11-01', data_final: '30/11/2026', vendedores: [{ codigo: 7, valor: '50.000,00' }], ...extra });

describe('normalizar', () => {
	test('padrões do desktop: ativa, todas as empresas, considera impostos e devoluções, não os fretes', () => {
		const n = regras.normalizar(base());
		expect(n.colunas).toEqual({
			DESCRICAO: 'NOVEMBRO', ATIVO: 'S', DATA_INICIAL: '2026-11-01', DATA_FINAL: '2026-11-30', LIG_ID_FILIAL: 0,
			CONSIDERAR_IMPOSTOS: 'S', CONSIDERAR_DEVOLUCOES: 'S', CONSIDERAR_FRETES: 'N',
		});
		expect(n.vendedores).toEqual([{ codigo: 7, valor: 50000 }]);
	});

	test('descrição e período obrigatórios; final depois da inicial', () => {
		expect(() => regras.normalizar(base({ descricao: '' }))).toThrow('Informe a descrição');
		expect(() => regras.normalizar(base({ data_final: '' }))).toThrow('período da meta');
		expect(() => regras.normalizar(base({ data_final: '2026-10-31' }))).toThrow('posterior');
		expect(() => regras.normalizar(base({ data_inicial: '2026-02-30' }))).toThrow('período da meta');
	});

	test('valores das metas maiores que zero; código repetido é recusado', () => {
		expect(() => regras.normalizar(base({ vendedores: [{ codigo: 7, valor: 0 }] }))).toThrow('Vendedor 7');
		expect(() => regras.normalizar(base({ vendedores: [{ codigo: 7, valor: 1 }, { codigo: 7, valor: 2 }] }))).toThrow('mais de uma vez');
		expect(regras.normalizar(base({ departamentos: [{ codigo: 3, valor: '1.500,5' }] })).departamentos).toEqual([{ codigo: 3, valor: 1500.5 }]);
	});

	test('precisa de ao menos um vendedor ou departamento', () => {
		expect(() => regras.normalizar(base({ vendedores: [] }))).toThrow('ao menos um vendedor ou um departamento');
		expect(regras.normalizar(base({ vendedores: [], departamentos: [{ codigo: 1, valor: 10 }] })).vendedores).toEqual([]);
	});

	test('transações: sem repetir, com a empresa; meta de uma empresa só aceita as dela', () => {
		expect(regras.normalizar(base({ transacoes: [{ codigo: 5, filial: 1 }, { codigo: 5, filial: 1 }, { codigo: 5, filial: 2 }] })).transacoes)
			.toEqual([{ codigo: 5, filial: 1 }, { codigo: 5, filial: 2 }]);
		expect(() => regras.normalizar(base({ filial: 1, transacoes: [{ codigo: 5, filial: 2 }] }))).toThrow('são de outra empresa');
		expect(() => regras.normalizar(base({ transacoes: [{ codigo: 5 }] }))).toThrow('empresa da transação');
	});

	test('cálculo e situação', () => {
		expect(regras.normalizar(base({ considerar_impostos: 'N', considerar_devolucoes: false, considerar_fretes: 'S', ativo: 'N' })).colunas)
			.toMatchObject({ CONSIDERAR_IMPOSTOS: 'N', CONSIDERAR_DEVOLUCOES: 'N', CONSIDERAR_FRETES: 'S', ATIVO: 'N' });
	});
});

describe('sobreposição de períodos', () => {
	const nova = (filial, ini = '2026-11-01', fim = '2026-11-30') => ({ LIG_ID_FILIAL: filial, DATA_INICIAL: ini, DATA_FINAL: fim });
	const gravada = (filial, ini, fim) => ({ LIG_ID_FILIAL: String(filial), DATA_INICIAL: new Date(`${ini}T03:00:00Z`), DATA_FINAL: fim });

	test('períodos que se cruzam na mesma empresa', () => {
		expect(regras.sobrepoe(nova(1), gravada(1, '2026-11-15', '2026-12-15'))).toBe(true);
		expect(regras.sobrepoe(nova(1), gravada(1, '2026-12-01', '2026-12-31'))).toBe(false);
		expect(regras.sobrepoe(nova(1), gravada(1, '2026-10-01', '2026-11-01'))).toBe(true);
	});

	test('empresas diferentes não se sobrepõem; "todas" cruza com qualquer uma', () => {
		expect(regras.sobrepoe(nova(1), gravada(2, '2026-11-01', '2026-11-30'))).toBe(false);
		expect(regras.sobrepoe(nova(0), gravada(2, '2026-11-01', '2026-11-30'))).toBe(true);
		expect(regras.sobrepoe(nova(2), gravada(0, '2026-11-10', '2026-11-12'))).toBe(true);
	});
});

describe('catálogo', () => {
	test('colunas padrão', () => {
		const c = catalogo.colunas();
		expect(Object.keys(c).filter((k) => c[k].padrao)).toEqual(['codigo', 'descricao', 'periodo', 'empresa', 'metas', 'calculo']);
	});

	test('filtro avançado: vendedor na meta, empresa e período', () => {
		const sql = (itens) => compilar({ op: 'E', itens }, catalogo.campos(), { permitido: () => true }).sql;
		expect(sql([{ campo: 'vendedor', operador: 'em', valor: ['10'] }])).toContain('metas_vendedor');
		expect(sql([{ campo: 'filial', operador: 'em', valor: ['2'] }])).toContain('m.LIG_ID_FILIAL = 0');
		expect(sql([{ campo: 'periodo', operador: 'em', valor: ['A'] }])).toContain('CURDATE()');
	});

	test('atalhos usam só campos do catálogo', () => {
		const campos = catalogo.campos();
		catalogo.ATALHOS.forEach((a) => a.definicao.itens.forEach((i) => expect(campos[i.campo]).toBeDefined()));
	});
});
