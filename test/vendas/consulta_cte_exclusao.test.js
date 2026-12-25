/*
 * Exclusão do CT-e (services/vendas/consulta_cte/gravacao.js), com o banco simulado: o IBS/CBS (cte_ibscbs) sai junto com as
 * outras tabelas do CT-e, só quando a tabela existe, e nada é apagado quando a exclusão é barrada.
 * Rodar: npx jest test/vendas/consulta_cte_exclusao
 */
jest.mock('../../services/contabil/fechamento_fiscal/trava_documentos', () => require('../utils/mock_trava_fiscal'));
jest.mock('../../services/financeiro/baixa/banco', () => ({
	ErroBaixa: class extends Error { constructor(status, m) { super(m); this.status = status; } },
	PRI: () => 'x', emTransacao: jest.fn(async (t, f) => f('tr')), consultar: jest.fn(), executar: jest.fn(async () => 1),
}));
jest.mock('../../services/financeiro/baixa/titulo', () => ({ excluirReceberGerado: jest.fn(async () => {}) }));
jest.mock('../../services/vendas/consulta_cte/consulta', () => ({ tabelas: jest.fn(), lerCte: jest.fn(), lerParcelas: jest.fn(async () => []) }));

const travaFiscal = require('../utils/mock_trava_fiscal');
afterEach(() => { travaFiscal.estado.fechado = false; });
const b = require('../../services/financeiro/baixa/banco');
const consulta = require('../../services/vendas/consulta_cte/consulta');
const { excluir } = require('../../services/vendas/consulta_cte/gravacao');

const TODAS = ['cte_parcelas', 'cte_documentos_anexos', 'cte_composicao_servico', 'cte_itens_carga', 'cte_complementar', 'cte_eventos', 'xml_cte', 'cte_ibscbs'];
const apagadas = () => b.executar.mock.calls.map(([sql]) => sql.match(/DELETE FROM x\.(\w+)/)[1]);

beforeEach(() => {
	jest.clearAllMocks();
	b.consultar.mockResolvedValue([{ ID_CTE: 321 }]);
	consulta.lerCte.mockResolvedValue({ id: 321, numero: 15, situacao: 'N', cancelada: false });
	consulta.tabelas.mockResolvedValue(new Set(TODAS));
});

test('apaga o IBS/CBS do CT-e na mesma transação, antes do cad_cte', async () => {
	await excluir(321, {});
	expect(b.executar).toHaveBeenCalledWith('DELETE FROM x.cte_ibscbs WHERE CTE_ID = :id', { id: 321 }, 'tr');
	expect(apagadas().sort()).toEqual([...TODAS, 'cad_cte'].sort());
	expect(apagadas().pop()).toBe('cad_cte');
});

test('banco sem cte_ibscbs: exclui sem tentar apagar dela', async () => {
	consulta.tabelas.mockResolvedValue(new Set(TODAS.filter((t) => t !== 'cte_ibscbs')));
	await excluir(321, {});
	expect(apagadas()).not.toContain('cte_ibscbs');
	expect(apagadas()).toContain('cad_cte');
});

test('CT-e de mês fiscal fechado: 409 e nada é apagado', async () => {
	travaFiscal.estado.fechado = true;
	await expect(excluir(321, {})).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/mês fiscal 11\/2026 fechado/) });
	expect(b.executar).not.toHaveBeenCalled();
});

test('CT-e autorizado: 409 e nada é apagado', async () => {
	consulta.lerCte.mockResolvedValue({ id: 321, numero: 15, situacao: 'A', cancelada: false });
	await expect(excluir(321, {})).rejects.toMatchObject({ status: 409 });
	expect(b.executar).not.toHaveBeenCalled();
});
