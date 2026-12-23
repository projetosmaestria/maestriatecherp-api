/*
 * PPCP > Ordens de produção — vendedor do pedido de origem na grid, no filtro avançado e no relatório por período
 * (controllers/ppcp/ordens_producao_filtros.js). Sem banco: confere os catálogos e o SQL montado a partir deles.
 * Rodar: npx jest test/ppcp/ordens_producao_filtros
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_producao', () => ({ query: jest.fn() }));

const filtros = require('../../controllers/ppcp/ordens_producao_filtros');
const colunasGrid = require('../../utils/colunas_grid');
const { compilar } = require('../../utils/filtro_avancado');

const tudo = () => true;

describe('Vendedor do pedido nas ordens de produção', () => {
	test('coluna e campo do filtro avançado ficam no mesmo assunto', () => {
		expect(filtros.colunas().vendedores).toMatchObject({ rotulo: 'Vendedores', grupo: 'Pedidos de origem', tipo: 'texto', ordem: false });
		expect(filtros.campos().vendedor).toMatchObject({ rotulo: 'Vendedor do pedido', grupo: 'Pedidos de origem', tipo: 'texto' });
	});

	test('as colunas do relatório por período são aceitas e voltam como col_<chave>', () => {
		const COLUNAS = filtros.colunas();
		const escolhidas = colunasGrid.colunasValidas(COLUNAS, 'pedidos,clientes,vendedores', tudo);
		expect(escolhidas).toEqual(expect.arrayContaining(['pedidos', 'clientes', 'vendedores']));
		const sql = colunasGrid.selectExtra(COLUNAS, escolhidas);
		['col_pedidos', 'col_clientes', 'col_vendedores'].forEach((c) => expect(sql).toContain(c));
	});

	test('o vendedor vem do pedido, junta os repetidos e não multiplica a ordem', () => {
		const sql = filtros.sql.VENDEDORES();
		expect(sql).toMatch(/GROUP_CONCAT\(DISTINCT/);
		expect(sql).toMatch(/v\.CODIGO = o\.VENDEDOR WHERE pp\.PRODUCAO = p\.CODIGO/);
	});

	test('o filtro avançado leva o texto por parâmetro', () => {
		const { sql, repl } = compilar(JSON.stringify({ op: 'E', itens: [{ campo: 'vendedor', operador: 'contem', valor: "Ana' OR 1" }] }), filtros.campos(), { permitido: tudo });
		expect(sql).toContain('cad_vend');
		expect(sql).not.toContain("Ana'");
		expect(JSON.stringify(Object.values(repl))).toContain("Ana'");
	});
});
