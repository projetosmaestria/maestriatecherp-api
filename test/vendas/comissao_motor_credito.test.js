/*
 * Gerador de comissões (services/vendas/comissao_motor/index.js): o recálculo tira os créditos ao cliente da regra de
 * comissão da nota pelo serviço de crédito da baixa (credito.excluirDaNota), sem DELETE próprio em cred_clie, e uma nota
 * cujo crédito já foi usado numa baixa (409) fica "bloqueada" sem interromper as demais. Sem banco.
 * Rodar: npx jest test/vendas/comissao_motor_credito.test.js
 */
jest.mock('../../services/financeiro/baixa/banco', () => ({
	PRI: () => 'principal', PUB: () => 'publico', FIN: () => 'financeiro',
	emTransacao: jest.fn((t, rotina) => rotina(t || 'T')),
	consultar: jest.fn(async () => []),
	executar: jest.fn(async () => 1),
}));
jest.mock('../../services/financeiro/baixa/credito', () => ({ excluirDaNota: jest.fn(async () => []), ler: jest.fn(), lancar: jest.fn() }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(), logDesktop: jest.fn() }));
jest.mock('../../services/vendas/comissao_motor/dados', () => ({
	CAMPO_PERIODO: {}, contexto: jest.fn(), carregarNota: jest.fn(), creditosDaNota: jest.fn(),
}));
jest.mock('../../services/vendas/comissao_motor/calculo', () => ({
	transacaoComissiona: () => true,
	calcularNota: () => ({ itens: [], pagamentos: [], vendNf: [], creditos: [] }),
}));

const b = require('../../services/financeiro/baixa/banco');
const credito = require('../../services/financeiro/baixa/credito');
const dados = require('../../services/vendas/comissao_motor/dados');
const motor = require('../../services/vendas/comissao_motor/index');

const nota = (codigo) => ({
	cabecalho: { codigo, filial: 1, serie_nome: '1', numero: codigo, cliente: 300, data_emissao: '2026-11-10', data_saida: '2026-11-10', cancelada: 'N', situacao_nfe: '' },
	gravadas: { pagamentos: [] },
	vendedores: [{ vendedor: 4, cliente_id: 300 }],
});

beforeEach(() => {
	jest.clearAllMocks();
	dados.contexto.mockResolvedValue({ parametros: {}, catalogo: { regras: [] }, marcas: new Set() });
	dados.carregarNota.mockImplementation(async (tx, ctx, codigo) => nota(codigo));
	dados.creditosDaNota.mockImplementation(async (tx, codigo) => [
		{ codigo: codigo * 10, cliente: 300, valor: 50, tipo: 'C' },
		{ codigo: codigo * 10 + 1, cliente: 999, valor: 20, tipo: 'C' }, // cliente de outro vendedor: fica
	]);
});

test('o recálculo exclui os créditos da regra de comissão pelo serviço de crédito, sem DELETE em cred_clie', async () => {
	const r = await motor.gerar({ notas: [5] });
	expect(r.notas[0].situacao).toBe('gerada');
	expect(credito.excluirDaNota).toHaveBeenCalledWith('T', { nota: 5, codigos: [50] });
	expect(b.executar.mock.calls.some(([sql]) => /cred_clie/i.test(sql))).toBe(false);
});

test('simular não exclui nada', async () => {
	await motor.gerar({ notas: [5], simular: true });
	expect(credito.excluirDaNota).not.toHaveBeenCalled();
});

test('crédito já usado numa baixa (409): a nota fica bloqueada e as outras seguem', async () => {
	credito.excluirDaNota.mockImplementationOnce(async () => {
		const e = new Error('Nenhum lançamento de crédito foi excluído');
		e.status = 409;
		e.detalhes = ['Lançamento 50: vinculado à baixa de NF 1 (estorne a baixa em Contas a receber)'];
		throw e;
	});
	const r = await motor.gerar({ notas: [5, 6] });
	expect(r.notas.map((x) => x.situacao)).toEqual(['bloqueada', 'gerada']);
	expect(r.notas[0].motivo).toMatch(/já foi usado numa baixa.*Lançamento 50/);
	expect(r.resumo.situacoes).toEqual({ bloqueada: 1, gerada: 1 });
});

test('outro erro do serviço de crédito interrompe a geração', async () => {
	credito.excluirDaNota.mockRejectedValueOnce(Object.assign(new Error('falha'), { status: 500 }));
	await expect(motor.gerar({ notas: [5, 6] })).rejects.toThrow('falha');
});
