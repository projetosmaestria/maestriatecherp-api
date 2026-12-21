/*
 * Testes da capacidade do produto por tipo de veículo (controllers/compra/produto_cargas.js), sem banco: conferência
 * da lista que a tela manda (tipo inexistente, inativo, repetido, quantidade). A gravação foi testada no banco demo.
 * Rodar: npx jest test/compra/produto_cargas
 */
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(), transaction: jest.fn() }));
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'x', banco: (s) => `x_${s}`, config: () => '', multiEmpresa: () => false, porEmpresa: (f) => { const o = f(); return () => o; } }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v }));

const { validarCargas } = require('../../controllers/compra/produto_cargas').interno;

const TIPOS = new Map([
	[1, { descricao: 'CARRETA LS', ativo: 'S' }],
	[2, { descricao: 'TRUCK', ativo: 'S' }],
	[3, { descricao: 'VANDERLEIA', ativo: 'N' }],
]);

describe('validarCargas', () => {
	test('lista válida: quantidade com vírgula e 7 casas', () => {
		const r = validarCargas({ cargas: [{ tipo_veiculo_id: 1, quantidade: '140' }, { tipo_veiculo_id: '2', quantidade: '76,5' }] }, TIPOS);
		expect(r.problemas).toEqual([]);
		expect(r.cargas).toEqual([
			{ tipo_veiculo_id: 1, descricao: 'CARRETA LS', quantidade: 140 },
			{ tipo_veiculo_id: 2, descricao: 'TRUCK', quantidade: 76.5 },
		]);
	});

	test('lista vazia tira todas as capacidades; sem lista é problema', () => {
		expect(validarCargas({ cargas: [] }, TIPOS)).toEqual({ cargas: [], problemas: [] });
		expect(validarCargas({}, TIPOS).problemas.length).toBe(1);
	});

	test('tipo inexistente, repetido, sem tipo e quantidade zero são recusados juntos', () => {
		const r = validarCargas({ cargas: [
			{ tipo_veiculo_id: 9, quantidade: 1 }, { tipo_veiculo_id: 1, quantidade: 10 }, { tipo_veiculo_id: 1, quantidade: 20 },
			{ tipo_veiculo_id: 0, quantidade: 5 }, { tipo_veiculo_id: 2, quantidade: '0' },
		] }, TIPOS);
		expect(r.problemas).toHaveLength(4);
		expect(r.problemas[0]).toContain('não existe');
		expect(r.problemas[1]).toContain('já está na lista');
		expect(r.problemas[2]).toContain('escolha o tipo');
		expect(r.problemas[3]).toContain('maior que zero');
	});

	test('tipo inativo: recusado na inclusão, aceito se já estava gravado no produto', () => {
		expect(validarCargas({ cargas: [{ tipo_veiculo_id: 3, quantidade: 50 }] }, TIPOS).problemas[0]).toContain('inativo');
		expect(validarCargas({ cargas: [{ tipo_veiculo_id: 3, quantidade: 50 }] }, TIPOS, new Set([3])).problemas).toEqual([]);
	});
});
