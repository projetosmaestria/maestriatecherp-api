/*
 * Expedição: a entrega com o parâmetro "Separar as caixas antes da entrega" (só bloqueia com caixa por separar), a exclusão
 * de expedição com volumes separados no desktop e a entrega do mapa de carga, que não depende das caixas. Sem banco.
 * Rodar: npx jest test/vendas/expedicoes_caixas
 */
const mockSql = [];
let mockResposta = () => [];
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn(), transaction: (f) => f({}) }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));
jest.mock('../../services/financeiro/baixa/banco', () => ({
	...jest.requireActual('../../services/financeiro/baixa/banco'),
	consultar: jest.fn(async (sql) => { mockSql.push(sql); return mockResposta(sql); }),
	executar: jest.fn(async (sql) => { mockSql.push(sql); return [0]; }),
	emTransacao: (tr, f) => f(tr || {}),
}));

const consulta = require('../../services/vendas/expedicoes/consulta');
const { entregar } = require('../../services/vendas/expedicoes/entrega');
const { excluir } = require('../../services/vendas/expedicoes/gravacao');
const consultaMapa = require('../../services/vendas/mapa_carga/consulta');
const gravacaoMapa = require('../../services/vendas/mapa_carga/gravacao');

const colunas = (...tabelas) => tabelas.map((tabela) => ({ banco: 'p', tabela, coluna: 'X' }));
let tabelas;
beforeEach(() => {
	mockSql.length = 0;
	tabelas = colunas('expedicoes', 'fatur_exped', 'expedicoes_volumes', 'caixa_separacao', 'pedidos_nf');
	mockResposta = (sql) => (/information_schema/.test(sql) ? tabelas : []);
});
afterEach(() => jest.restoreAllMocks());

describe('caixas da expedição', () => {
	test('conta o total e as pendentes só dos pedidos de venda das notas', async () => {
		mockResposta = (sql) => (/information_schema/.test(sql) ? tabelas : [{ total: '5', pendentes: '2' }]);
		expect(await consulta.caixasDa(1)).toEqual({ total: 5, pendentes: 2 });
		expect(mockSql[mockSql.length - 1]).toMatch(/COMP_VEND <> 'C'/);
	});
	test('sem caixas, a soma nula vira zero', async () => {
		mockResposta = () => [{ total: 0, pendentes: null }];
		expect(await consulta.caixasDa(1)).toEqual({ total: 0, pendentes: 0 });
	});
});

describe('entrega da expedição', () => {
	const preparar = (exige, caixas) => {
		jest.spyOn(consulta, 'bruta').mockResolvedValue({ CODIGO: 1, SITUACAO: 'A', SIT_SEPAR: 'N' });
		jest.spyOn(consulta, 'parametros').mockResolvedValue({ separar_caixas: exige });
		return jest.spyOn(consulta, 'caixasDa').mockResolvedValue(caixas);
	};
	// Sem a tabela do rastreio, a entrega para no 422 seguinte: serve para ver que a trava das caixas passou
	test('com caixa por separar, bloqueia dizendo quantas faltam', async () => {
		preparar(true, { total: 5, pendentes: 2 });
		await expect(entregar(1, {}, { req: {} })).rejects.toMatchObject({ status: 409, message: expect.stringContaining('2 de 5') });
	});
	test.each([['sem nenhuma caixa', { total: 0, pendentes: 0 }], ['com todas separadas', { total: 5, pendentes: 0 }]])('%s, a trava libera', async (_n, caixas) => {
		preparar(true, caixas);
		await expect(entregar(1, {}, { req: {} })).rejects.toMatchObject({ status: 422 });
	});
	test('parâmetro desligado não consulta as caixas', async () => {
		const c = preparar(false, { total: 5, pendentes: 5 });
		await expect(entregar(1, {}, { req: {} })).rejects.toMatchObject({ status: 422 });
		expect(c).not.toHaveBeenCalled();
	});
});

test('a exclusão apaga os volumes separados antes da expedição', async () => {
	jest.spyOn(consulta, 'bruta').mockResolvedValue({ CODIGO: 1, SITUACAO: 'A' });
	jest.spyOn(consulta, 'ler').mockResolvedValue({ codigo: 1, situacao: 'A', notas: [] });
	await excluir([1], {});
	const posicao = (tabela) => mockSql.findIndex((s) => new RegExp(`DELETE.*\\.${tabela}\\b`).test(s));
	expect(posicao('expedicoes_volumes')).toBeGreaterThanOrEqual(0);
	expect(posicao('expedicoes_volumes')).toBeLessThan(posicao('expedicoes'));
});

test('o mapa de carga é entregue mesmo com o parâmetro ligado e sem separação', async () => {
	jest.spyOn(consultaMapa, 'bruta').mockResolvedValue({ CODIGO: 1, SITUACAO: 'A', SIT_SEPAR: 'N' });
	const p = jest.spyOn(consultaMapa, 'parametros').mockResolvedValue({ separar_caixas: true });
	const mudar = gravacaoMapa.mudarSituacao || gravacaoMapa.entregar;
	await expect(mudar(1, 'entregar')).resolves.toBeDefined();
	expect(p).not.toHaveBeenCalled();
	expect(mockSql.some((s) => /mapa_carga SET SITUACAO = 'E'/.test(s))).toBe(true);
});
