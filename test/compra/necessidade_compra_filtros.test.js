/*
 * Compras > Necessidade de compra: tipo do produto (cad_prod.TIPO) com os nomes do cadastro de produtos (0 a 11), iguais
 * aos das outras telas (utils/produto_tipos.js), no filtro da tela e no filtro avançado.
 * Rodar: npx jest test/compra/necessidade_compra_filtros
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true) }));

const { TIPOS } = require('../../utils/produto_tipos');
const filtros = require('../../controllers/compra/necessidade_compra_filtros');

test('tipos do produto: os do cadastro, de 0 a 11', async () => {
	expect(filtros.TIPOS_PRODUTO).toBe(TIPOS);
	expect(filtros.TIPOS_PRODUTO).toMatchObject({ 1: 'Matéria-prima', 7: 'Produto acabado', 8: 'Produto para revenda', 11: 'Máquina/Ferramenta' });
	let corpo = null;
	await filtros.catalogo({ userId: 1 }, { json: (c) => { corpo = c; } });
	const tipo = corpo.campos.find((c) => c.campo === 'tipo');
	expect(tipo.opcoes).toHaveLength(12);
	expect(tipo.opcoes[7]).toEqual({ valor: '7', texto: 'Produto acabado' });
});
