/*
 * Reforma tributária: marcação "uso e consumo pessoal" do produto (cad_prod.USO_CONSUMO_PESSOAL), campo do núcleo em
 * utils/extensoes_produto.js (NUCLEO): sem licença, só com a coluna na base (scripts_banco/script_reforma_tributaria_cadastros.sql).
 * Sem banco. Rodar: npx jest test/compra/produto_uso_consumo_pessoal
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

let mockColuna = true;
jest.mock('../../services/ppcp/roteiro', () => ({ temColuna: jest.fn(async (tabela, coluna) => mockColuna && coluna === 'USO_CONSUMO_PESSOAL') }));
jest.mock('../../utils/modulos_cliente', () => ({ licenciado: jest.fn(async () => false) }));

const extensoes = require('../../utils/extensoes_produto');

beforeEach(() => { mockColuna = true; });

test('com a coluna: entra sem licença na leitura, validação, log, filtro e grid', async () => {
	const ativos = await extensoes.ativos();
	expect(ativos.map((m) => m.nome)).toContain('reforma_tributaria');
	expect(extensoes.campos(ativos).uso_consumo_pessoal).toEqual({ coluna: 'USO_CONSUMO_PESSOAL', tipo: 'sn', padrao: 'N' });
	expect(extensoes.rotulos().uso_consumo_pessoal).toBe('Uso e consumo pessoal (sem crédito de IBS/CBS)');
	expect((await extensoes.camposFiltro()).uso_consumo_pessoal).toMatchObject({ tipo: 'sn', sql: 'p.USO_CONSUMO_PESSOAL', grupo: 'Fiscal' });
	expect((await extensoes.colunasGrid()).uso_consumo_pessoal).toMatchObject({ tipo: 'sn' });
	expect(await extensoes.nucleoAtivo()).toEqual(['uso_consumo_pessoal']);
	const produto = extensoes.aplicarPadroes({ uso_consumo_pessoal: null }, extensoes.campos(ativos));
	expect(produto.uso_consumo_pessoal).toBe('N');
	expect(extensoes.paraLog({ uso_consumo_pessoal: 'S' }, {})).toEqual({ uso_consumo_pessoal: 'Sim' });
});

test('sem a coluna na base: o cadastro é o de sempre', async () => {
	mockColuna = false;
	expect((await extensoes.ativos()).map((m) => m.nome)).not.toContain('reforma_tributaria');
	expect(await extensoes.camposFiltro()).not.toHaveProperty('uso_consumo_pessoal');
	expect(await extensoes.nucleoAtivo()).toEqual([]);
});
