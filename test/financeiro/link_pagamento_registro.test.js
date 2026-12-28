/*
 * Quais registros de venda aceitam link de pagamento (controllers/financeiro/link_pagamento_gerar.js): orçamento, ordem de
 * serviço e pedido; nunca o faturado por completo ou baixado (o título já cobra), o cancelado e o reprovado. Sem banco.
 * Rodar: npx jest test/financeiro/link_pagamento_registro
 */
let mockRegistro;
let mockContexto;
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: async () => true }));
jest.mock('../../utils/auditoria', () => ({}));
jest.mock('../../utils/filiais_usuario', () => ({}));
jest.mock('../../services/integracao/xkeychat', () => ({ ativo: async () => false }));
jest.mock('../../services/financeiro/link_pagamento', () => ({ gerar: { contexto: async (alvo) => { mockContexto = alvo; return { bloqueio: alvo.impedimento, link: null }; } }, consulta: {} }));
jest.mock('../../controllers/financeiro/contas_receber', () => ({}));
jest.mock('../../controllers/vendas/pedido_venda_acoes', () => ({ registroDaRota: async () => mockRegistro }));
jest.mock('../../services/financeiro/baixa/banco', () => ({ consultar: async () => [{ total: '350.00' }], PRI: () => 'pri' }));
jest.mock('../../controllers/financeiro/link_pagamento', () => ({
	interno: { PERMISSAO: { gerar: {} }, LOG: {}, ROTULOS: {}, barrarSemPermissao: async () => false, responderErro: (res, erro) => { throw erro; } },
}));

const controller = require('../../controllers/financeiro/link_pagamento_gerar');

const alvo = async (registro) => {
	mockRegistro = { codigo: 14, filial: 1, cliente: 7, ...registro };
	await controller.contextoOrcamento({ userId: 1, params: { id: '14' }, query: {} }, { json() {}, status() { return this; } });
	return mockContexto;
};

test.each([['EA', 'OS 14'], ['AI', 'OS 14'], ['FP', 'OS 14']])('OS %s aceita link, com o nome da OS e o documento de sempre', async (situacao, nome) => {
	expect(await alvo({ tipo: '3', situacao })).toMatchObject({ origem: 'ORCAMENTO', impedimento: '', nome, documento: 'ORCAMENTO 14', valor: 350 });
});
test('orçamento e pedido continuam aceitando', async () => {
	expect(await alvo({ tipo: '1', situacao: 'EA' })).toMatchObject({ impedimento: '', nome: 'orçamento 14' });
	expect(await alvo({ tipo: 2, situacao: 'AP' })).toMatchObject({ impedimento: '', nome: 'pedido 14' });
});
test.each(['1', '2', '3'])('tipo %s faturado por completo ou baixado: só pelo título em Recebimentos', async (tipo) => {
	expect((await alvo({ tipo, situacao: 'FI' })).impedimento).toMatch(/já foi faturado.*pelo título em Financeiro > Recebimentos/);
	expect((await alvo({ tipo, situacao: 'BM' })).impedimento).toMatch(/já foi baixado.*pelo título/);
});
test('cancelado, reprovado e contrato não têm link', async () => {
	expect((await alvo({ tipo: '3', situacao: 'CA' })).impedimento).toMatch(/cancelado/);
	expect((await alvo({ tipo: '3', situacao: 'RE' })).impedimento).toBe('Ordem de serviço reprovada não tem link de pagamento.');
	expect((await alvo({ tipo: '1', situacao: 'RE' })).impedimento).toBe('Orçamento reprovado não tem link de pagamento.');
	expect((await alvo({ tipo: '4', situacao: 'AP' })).impedimento).toMatch(/só para orçamentos, ordens de serviço e pedidos/);
});
