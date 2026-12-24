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

describe('Características, imagens, estoque separado e encerramento parcial nas ordens de produção', () => {
	const compilarUm = (condicao) => compilar(JSON.stringify({ op: 'E', itens: [condicao] }), filtros.campos(), { permitido: tudo });

	test('estão nos dois catálogos', () => {
		const COLUNAS = filtros.colunas();
		expect(COLUNAS.caracteristicas).toMatchObject({ rotulo: 'Características', tipo: 'texto', ordem: false });
		expect(COLUNAS.imagens).toMatchObject({ rotulo: 'Imagens', tipo: 'numero' });
		expect(COLUNAS.separados).toMatchObject({ rotulo: 'Componentes separados', tipo: 'numero' });
		expect(COLUNAS.encerrado_parcial).toMatchObject({ rotulo: 'Encerrado parcialmente', tipo: 'quantidade' });
		const CAMPOS = filtros.campos();
		['com_imagens', 'com_separacao', 'com_parcial'].forEach((c) => expect(CAMPOS[c].tipo).toBe('sn'));
		expect(CAMPOS.caracteristicas.tipo).toBe('texto');
		expect(CAMPOS.encerrado_parcial.tipo).toBe('numero');
	});

	test('as chaves servem para a exportação (só letras minúsculas e _)', () => {
		Object.keys(filtros.colunas()).forEach((c) => expect(c).toMatch(/^[a-z_]+$/));
	});

	test('o texto da característica vai por parâmetro e "não contém" quer dizer nenhuma delas', () => {
		const contem = compilarUm({ campo: 'caracteristicas', operador: 'contem', valor: "Preto' OR 1" });
		expect(contem.sql).toMatch(/^\(\(EXISTS/);
		expect(contem.sql).not.toContain("Preto'");
		expect(Object.values(contem.repl)).toEqual(["%Preto' OR 1%"]);
		expect(compilarUm({ campo: 'caracteristicas', operador: 'nao_contem', valor: 'Preto' }).sql).toMatch(/^\(\(NOT EXISTS/);
		expect(compilarUm({ campo: 'caracteristicas', operador: 'vazio' }).sql).toContain('NOT EXISTS');
	});

	test('o valor de uma característica pede qual é, e a ordem que não a tem fica de fora', () => {
		const { sql, repl } = compilarUm({ campo: 'caracteristica_valor', parametro: '1', operador: 'menor', valor: '1.190,5' });
		expect(sql).not.toContain('COALESCE');
		expect(Object.values(repl)).toEqual([1, 1190.5]);
		expect(() => compilarUm({ campo: 'caracteristica_valor', operador: 'menor', valor: 5 })).toThrow('Escolha nome da característica');
	});

	test('nos outros números, sem valor continua contando como zero', () => {
		expect(compilarUm({ campo: 'encerrado_parcial', operador: 'menor', valor: 5 }).sql).toMatch(/^\(\(COALESCE\(/);
	});

	test('o encerrado parcialmente soma só a última operação já marcada', () => {
		expect(filtros.sql.PARCIAL).toContain("d.ENCERRAMENTO_PARCIAL = 'S'");
		expect(filtros.sql.PARCIAL).toContain('MAX(x.PRIORIDADE)');
	});

	test('sem a coluna do valor de texto na base, só as características do tipo número entram', () => {
		expect(filtros.sql.CARACTERISTICAS()).not.toContain('VALOR_TEXTO');
		expect(filtros.sql.CARACTERISTICAS()).toContain("<> 'TEXTO'");
	});
});
