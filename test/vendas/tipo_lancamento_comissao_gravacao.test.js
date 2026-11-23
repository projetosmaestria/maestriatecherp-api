/*
 * Tipos de Lançamento de Comissão Marketplace: a exclusão é recusada quando há comissões de pedidos com o tipo, sem
 * apagar nada (banco simulado).
 */
const executados = [];
jest.mock('../../services/financeiro/baixa/banco', () => {
	class ErroBaixa extends Error { constructor(status, message, detalhes) { super(message); this.status = status; this.detalhes = detalhes; } }
	return {
		ErroBaixa, PRI: () => 'pri', PUB: () => 'pub', FIN: () => 'fin',
		emTransacao: (_, fn) => fn({}),
		executar: async (sql) => { executados.push(sql); },
		consultar: async () => [],
	};
});
jest.mock('../../services/vendas/tipo_lancamento_comissao/consulta', () => ({
	ler: async (id) => (id === 1 ? { id: 1, descricao: 'Comissão ML', comissoes: 3 } : id === 2 ? { id: 2, descricao: 'Sem uso', comissoes: 0 } : null),
}));
const gravacao = require('../../services/vendas/tipo_lancamento_comissao/gravacao');

test('tipo em uso: 409 e nada apagado', async () => {
	await expect(gravacao.excluir(1)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/3 comissão\(ões\).*inative-o/) });
	expect(executados).toEqual([]);
});

test('tipo sem uso: apagado; inexistente: 404', async () => {
	await expect(gravacao.excluir(2)).resolves.toMatchObject({ id: 2 });
	expect(executados).toEqual([expect.stringMatching(/^DELETE FROM pri\.tipo_lancamento_comis_marketplace WHERE ID = :id$/)]);
	await expect(gravacao.excluir(9)).rejects.toMatchObject({ status: 404 });
});
