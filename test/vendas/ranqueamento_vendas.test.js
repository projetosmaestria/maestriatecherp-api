/*
 * Testes do Ranqueamento de Vendas (services/vendas/ranqueamento_vendas), sem banco: filtros com as travas das
 * permissões 394, parâmetros, cor do departamento (TColor), dias úteis, fração do período, ranking e a retirada dos
 * valores sem a 394.04. As consultas foram testadas nos bancos reais.
 * Rodar: npx jest test/vendas/ranqueamento_vendas
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));

const regras = require('../../services/vendas/ranqueamento_vendas/regras');

const falha = (fn) => { try { fn(); } catch (e) { return e; } throw new Error('não lançou'); };
const TODAS = { outros_vendedores: true, outros_departamentos: true, periodo: true };
const NENHUMA = { outros_vendedores: false, outros_departamentos: false, periodo: false };
const usuario = { codigo: 7, departamento: 3 };
const hoje = new Date(2026, 10, 26); // quinta-feira

describe('normalizarFiltros', () => {
	test('padrão: mês corrente, por vendedor, todas as empresas', () => {
		expect(regras.normalizarFiltros({}, { pode: TODAS, usuario }, hoje)).toEqual({ visao: 'vendedor', de: '2026-11-01', ate: '2026-11-30', empresa: 0, vendedor: 0, departamento: 0 });
	});
	test('com as permissões, vale o que veio', () => {
		expect(regras.normalizarFiltros({ visao: 'departamento', de: '2026-10-01', ate: '2026-10-31', empresa: '2', vendedor: '9', departamento: '4' }, { pode: TODAS, usuario }, hoje))
			.toEqual({ visao: 'departamento', de: '2026-10-01', ate: '2026-10-31', empresa: 2, vendedor: 9, departamento: 4 });
	});
	test('sem 394.02/.03/.05: o próprio vendedor, o próprio departamento e o mês corrente, mesmo pedindo outros', () => {
		expect(regras.normalizarFiltros({ de: '2025-01-01', ate: '2025-01-31', vendedor: 9, departamento: 4 }, { pode: NENHUMA, usuario }, hoje))
			.toMatchObject({ de: '2026-11-01', ate: '2026-11-30', vendedor: 7, departamento: 3 });
	});
	test('datas invertidas e período acima de um ano: 422; visão desconhecida volta a vendedor', () => {
		expect(falha(() => regras.normalizarFiltros({ de: '2026-11-10', ate: '2026-11-01' }, { pode: TODAS, usuario }, hoje)).status).toBe(422);
		expect(falha(() => regras.normalizarFiltros({ de: '2025-01-01', ate: '2026-11-01' }, { pode: TODAS, usuario }, hoje)).message).toMatch(/um ano/);
		expect(regras.normalizarFiltros({ visao: 'x' }, { pode: TODAS, usuario }, hoje).visao).toBe('vendedor');
	});
});

describe('parametros', () => {
	test('sem linha: os padrões do desktop', () => {
		expect(regras.parametros(null, false)).toMatchObject({ casas_decimais: 2, divisor: 1, valor_minimo: 0, tipo_minimo: 'FIXO', somar_frete: false, com_transacoes: false });
	});
	test('valor mínimo dividido pelo divisor, como o desktop; S/N e tipo', () => {
		const p = regras.parametros({ DESCONTAR_DEVOLUCOES: 'S', QTDE_CASAS_DECIMAIS: 0, DIVISOR_EXIBICAO_VALORES: 1000, VALOR_MINIMO_VENDA: 50000, EXIBIR_APELIDO_VENDEDOR: 'S', SOMAR_FRETE: 'N', TIPO_VENDA_PROPORCIONAL: 'CADASTRO_METAS' }, true);
		expect(p).toEqual({ casas_decimais: 0, divisor: 1000, valor_minimo: 50, tipo_minimo: 'CADASTRO_METAS', exibir_apelido: true, descontar_devolucoes: true, somar_frete: false, com_transacoes: true, devolucoes_da_lista: true });
		expect(regras.parametros({ DIVISOR_EXIBICAO_VALORES: 0, TIPO_VENDA_PROPORCIONAL: 'X' }).divisor).toBe(1);
	});
});

describe('cor, dias úteis e fração do período', () => {
	test('TColor $00BBGGRR → #rrggbb; cor do sistema/vazia → ""', () => {
		expect(regras.corDelphi(0x0000FF)).toBe('#ff0000');
		expect(regras.corDelphi(0xFF8000)).toBe('#0080ff');
		expect(regras.corDelphi(-16777201)).toBe('');
		expect(regras.corDelphi(null)).toBe('');
	});
	test('dias úteis de segunda a sexta (novembro/2026 tem 21)', () => {
		expect(regras.diasUteis('2026-11-01', '2026-11-30')).toBe(21);
		expect(regras.diasUteis('2026-11-01', '2026-11-26')).toBe(19);
	});
	test('fração: período encerrado 1, futuro 0, mês corrente pelos dias úteis decorridos', () => {
		expect(regras.fracaoDecorrida('2026-10-01', '2026-10-31', hoje)).toBe(1);
		expect(regras.fracaoDecorrida('2026-12-01', '2026-12-31', hoje)).toBe(0);
		expect(regras.fracaoDecorrida('2026-11-01', '2026-11-30', hoje)).toBeCloseTo(19 / 21);
	});
});

describe('montarRanking', () => {
	const vendas = [
		{ chave: 1, nome: 'ANA', bruto: 1000, desconto: 100 },
		{ chave: 2, nome: 'BRUNO', bruto: 1500, desconto: 0 },
		{ chave: 3, nome: 'CAIO', bruto: 800, desconto: 0 },
	];
	test('ordena pela venda líquida (bruto - desconto - devolução) e numera a posição', () => {
		const r = regras.montarRanking({ vendas, devolucoes: new Map([[2, 700]]) });
		expect(r.map((l) => [l.posicao, l.chave, l.liquido])).toEqual([[1, 1, 900], [2, 2, 800], [3, 3, 800]]);
	});
	test('quem não vendeu entra com zero no fim; empate pelo nome', () => {
		const r = regras.montarRanking({ vendas, semVenda: [{ chave: 9, nome: 'ZECA' }, { chave: 8, nome: 'BETO' }, { chave: 1, nome: 'ANA' }] });
		expect(r.slice(-2).map((l) => [l.chave, l.liquido])).toEqual([[8, 0], [9, 0]]);
		expect(r).toHaveLength(5);
	});
	test('mínimo: o da meta quando o vendedor tem meta; senão o fixo; zero não marca', () => {
		const r = regras.montarRanking({ vendas, minimos: new Map([[1, 1000]]), minimoFixo: 850 });
		const de = (c) => r.find((l) => l.chave === c);
		expect(de(1)).toMatchObject({ minimo: 1000, minimo_pela_meta: true, abaixo_minimo: true });
		expect(de(2)).toMatchObject({ minimo: 850, abaixo_minimo: false });
		expect(de(3)).toMatchObject({ minimo: 850, abaixo_minimo: true });
		expect(regras.montarRanking({ vendas, minimoFixo: 0 }).some((l) => l.abaixo_minimo)).toBe(false);
	});
	test('totais e retirada dos valores sem a 394.04', () => {
		const r = regras.montarRanking({ vendas, minimoFixo: 850 });
		expect(regras.totais(r)).toEqual({ bruto: 3300, desconto: 100, devolucao: 0, liquido: 3200, abaixo_minimo: 1 });
		const sem = regras.semValores(r)[0];
		expect(sem).toMatchObject({ posicao: 1, nome: 'BRUNO', abaixo_minimo: false });
		expect(sem.liquido).toBeUndefined();
		expect(sem.minimo).toBeUndefined();
	});
});
