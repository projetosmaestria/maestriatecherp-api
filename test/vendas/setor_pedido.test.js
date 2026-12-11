/*
 * Setor de estoque dos pedidos por empresa (services/vendas/setor_pedido.js), como o desktop: o setor padrão de
 * Empresa > Parâmetros (SETOR_PADRAO_PEDIDO_ID) e os setores que valem para a empresa (empresas_setores + o padrão).
 * Cenário da Distribuidora Miranda (chamado 52432): setor 1 ALMOXARIFADO é da empresa 1 e é o padrão das empresas
 * 1, 2 e 3. Sem banco. Rodar: npx jest test/vendas/setor_pedido
 */
let mockEmpresas = {};
let mockSetores = {};
let mockEmpresasSetores = [];
let mockTemTabela = true;
let mockColunas = ['SETOR_PADRAO_PEDIDO_ID'];

jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async (sql, op = {}) => {
		const r = op.replacements || {};
		if (/SHOW TABLES LIKE 'empresas_setores'/.test(sql)) return mockTemTabela ? [{ t: 'empresas_setores' }] : [];
		if (/FROM empresas e JOIN setores s/.test(sql)) {
			const padrao = mockEmpresas[r.codigo];
			const s = mockSetores[padrao];
			return padrao > 0 && s && s.ativo !== 'N' ? [{ codigo: padrao, nome: `${s.nome} `, filial: s.filial }] : [];
		}
		if (/FROM empresas_setores/.test(sql)) return mockEmpresasSetores.filter((l) => l.empresa === r.codigo).map((l) => ({ setor: l.setor }));
		return [];
	}),
}));
jest.mock('../../utils/helper.util', () => ({ verificarCodificarPk: (v) => v }));
jest.mock('../../utils/parametros_cliente', () => ({ colunasExistentes: jest.fn(async (_t, lista) => lista.filter((c) => mockColunas.includes(c))) }));

const { daEmpresa } = require('../../services/vendas/setor_pedido');

beforeEach(() => {
	mockEmpresas = { 1: 1, 2: 1, 3: 1, 4: 0, 5: 9 };
	mockSetores = { 1: { nome: 'ALMOXARIFADO', filial: 1 }, 2: { nome: 'MUCIO', filial: 2 }, 9: { nome: 'INATIVO', filial: 5, ativo: 'N' } };
	mockEmpresasSetores = [];
	mockTemTabela = true;
	mockColunas = ['SETOR_PADRAO_PEDIDO_ID'];
});

test('empresa sem setor próprio recebe o setor padrão de outra empresa (Miranda, empresa 3)', async () => {
	const r = await daEmpresa(3);
	expect(r.setor_padrao_pedido).toEqual({ codigo: 1, nome: 'ALMOXARIFADO', filial: 1 });
	expect(r.setores_empresa).toEqual([1]);
});

test('setores de empresas_setores entram junto com o padrão, sem repetir', async () => {
	mockEmpresasSetores = [{ empresa: 2, setor: 2 }, { empresa: 2, setor: 1 }, { empresa: 1, setor: 2 }];
	const r = await daEmpresa(2);
	expect(r.setores_empresa.sort()).toEqual([1, 2]);
});

test('sem setor padrão, setor inativo ou empresa inválida: nada é sugerido', async () => {
	expect((await daEmpresa(4)).setor_padrao_pedido).toBeNull();
	expect((await daEmpresa(5)).setor_padrao_pedido).toBeNull();
	expect(await daEmpresa(0)).toEqual({ setor_padrao_pedido: null, setores_empresa: [] });
});

test('base sem a coluna ou sem a tabela do desktop não quebra', async () => {
	mockColunas = [];
	mockTemTabela = false;
	expect(await daEmpresa(1)).toEqual({ setor_padrao_pedido: null, setores_empresa: [] });
});
