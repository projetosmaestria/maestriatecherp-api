/* Notas que cada usuário vê (faturamento_acoes.condicao): o contador vê todas as das empresas liberadas a ele. Sem banco. */
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarPermissao: jest.fn(async () => false) }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async (req, c) => ` AND ${c} IN (1)`) }));
jest.mock('../../utils/fornecedor_colaborador', () => ({ condicao: jest.fn(async () => '') }));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), prefixo: () => 'teste', banco: (s) => `teste_${s}` }));

const { condicao } = require('../../controllers/financeiro/faturamento_acoes');

test('vendedor sem 033.17 e 033.36: só as notas e transações dele', async () => {
	const sql = await condicao({ userId: 5, supervisor: 'N' }, 'N');
	expect(sql).toMatch(/vend_nf/);
	expect(sql).toMatch(/transacoes_vendedor/);
});
test('contador: só o limite das empresas liberadas', async () => {
	expect(await condicao({ userId: 5, supervisor: 'N', contador: true }, 'N')).toBe(' AND N.FILIAL IN (1)');
});
