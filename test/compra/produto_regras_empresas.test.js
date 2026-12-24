/**
 * Janela "Regras do produto" (GET /produto/:id/regras): regras de IPI/II e de ICMS de todas as empresas e das empresas
 * liberadas ao usuário, sem banco.
 * Rodar: npx jest test/compra/produto_regras_empresas
 */
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(), transaction: jest.fn() }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'dp', banco: (s) => `dp_${s}`, porEmpresa: (fn) => () => fn(), multiEmpresa: () => false }));
jest.mock('../../utils/usos', () => ({ PRINCIPAL: 'dp_principal', FINANCEIRO: 'dp_financeiro' }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({
	verificarPermissao: jest.fn(async () => true),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
	ehSupervisor: (v) => v === 'S',
}));
jest.mock('../../utils/parametros_cliente', () => ({
	empresaDoLogin: jest.fn(async () => ({ DECIMAL_PROD_QTDE: 3, DECIMAL_PROD_UNIT: 2 })),
}));
jest.mock('../../utils/modulos_cliente', () => ({ ativo: jest.fn(async () => false) }));
jest.mock('../../utils/extensoes_produto', () => ({
	ativos: jest.fn(async () => []),
	camposFiltro: jest.fn(async () => ({})),
	colunasGrid: jest.fn(async () => ({})),
}));

const publico = require('../../databases/sq_publico');
const filiais = require('../../utils/filiais_usuario');
const { regras } = require('../../controllers/compra/produto_acoes');

/** SQL da consulta das regras para o tipo e as empresas liberadas (null = todas). */
async function sqlDasRegras(tipo, liberadas) {
	filiais.permitidas.mockResolvedValue(liberadas);
	publico.query.mockReset();
	publico.query.mockImplementation(async (sql) => (/regras_i/.test(sql) ? [{ CODIGO: 1, DESCRICAO: 'REGRA', APLIC_PROD: 'G' }] : [{ codigo: 9, grupo: 1, subgrupo: 1, marca: 1, class_fiscal: 1, tipo: 0 }]));
	const res = { status: jest.fn(() => res), json: jest.fn() };
	await regras({ query: { tipo }, params: { id: '9' }, userId: 3 }, res);
	expect(res.json.mock.calls[0][0].data).toHaveLength(1);
	return publico.query.mock.calls.map((c) => c[0]).find((s) => /FROM regras_i/.test(s)).replace(/\s+/g, ' ');
}

describe.each([['ipi', 'regras_ipi_ii'], ['icms', 'regras_icms']])('regras do produto: %s', (tipo, tabela) => {
	test('só as de todas as empresas e as das liberadas, com as condições do produto entre parênteses', async () => {
		const sql = await sqlDasRegras(tipo, [1, 3]);
		expect(sql).toContain(`FROM ${tabela} WHERE IFNULL(FILIAL, 0) IN (0,1,3) AND (APLIC_PROD = 'G' OR`);
		expect(sql).toMatch(/\)\)\)\)\) ORDER BY CODIGO$/);
	});

	test('sem empresa liberada, só as de todas; supervisor vê tudo', async () => {
		expect(await sqlDasRegras(tipo, [])).toContain('IFNULL(FILIAL, 0) IN (0) AND');
		expect(await sqlDasRegras(tipo, null)).toContain('WHERE 1 = 1 AND');
	});
});
