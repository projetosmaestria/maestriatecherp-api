/*
 * Parâmetro "Separação com carrinho obrigatória" (empresa_parametros.habilitar_separacao_caixa) no aplicativo:
 * com N o carrinho enviado é ignorado ao iniciar (não vincula nem reserva) e ao encerrar (não libera carrinho);
 * com S (ou sem linha gravada) o carrinho vai para "em uso" ao iniciar. Sem banco (modelos simulados).
 * Rodar: npx jest test/vendas/separacao_carrinho_parametro
 */

jest.mock('../../databases/sq_principal', () => ({
	transaction: jest.fn(async () => ({ commit: jest.fn(), rollback: jest.fn() })),
	// Consultas da trava (quem está separando, GET_LOCK do SAX Separação, retomada): pedido livre
	query: jest.fn(async (sql) => (/FOR UPDATE|IS_USED_LOCK|separacao_sessao|separacao_trava|DATA_FIM_SEPARACAO IS NULL/.test(String(sql)) ? [] : [{ codigo: 501, sequencia: 1, quantidade: 2, produto_id: 9 }])),
	QueryTypes: { SELECT: 'SELECT' },
}));
jest.mock('../../models/vendas/pedido', () => ({ findOne: jest.fn() }));
jest.mock('../../models/parametro/empresa_parametros', () => ({ findOne: jest.fn() }));
jest.mock('../../models/vendas/movimento_pro_orca', () => ({
	findOne: jest.fn(async () => null), create: jest.fn(async () => ({})), update: jest.fn(async () => [1]),
}));
jest.mock('../../models/vendas/movimento_pro_orca_hist', () => ({ create: jest.fn(async () => ({})) }));
jest.mock('../../models/vendas/caixa_carrinho', () => ({ findOne: jest.fn(), update: jest.fn(async () => [1]) }));
jest.mock('../../models/vendas/caixa_carrinho_historico', () => ({ create: jest.fn(async () => ({})), update: jest.fn(async () => [1]) }));
jest.mock('../../models/vendas/colaborador', () => ({ findOne: jest.fn(async () => ({ apelido: 'Carla' })) }));
jest.mock('../../models/vendas/obs_orc', () => ({ create: jest.fn() }));
jest.mock('../../models/vendas/log_status', () => ({ create: jest.fn() }));
jest.mock('../../models/vendas/pedido_item', () => ({ update: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({ verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'demo' }));
// A reserva de lotes da separação (rotina única de estoque) tem teste próprio; aqui só o carrinho interessa
jest.mock('../../services/estoque/movimento', () => ({ reservarLotesOrca: jest.fn(async () => ({ lotes: [], avisos: [] })) }));

const Pedido = require('../../models/vendas/pedido');
const EmpresaParametros = require('../../models/parametro/empresa_parametros');
const MovimentoProOrca = require('../../models/vendas/movimento_pro_orca');
const CaixaCarrinho = require('../../models/vendas/caixa_carrinho');
const CaixaCarrinhoHistorico = require('../../models/vendas/caixa_carrinho_historico');
const servico = require('../../services/vendas/movimento_pro_orca');

const caixa = { id: 7, nome: 'Carrinho 07', empresa_id: 1, update: jest.fn(async () => ({})) };
beforeEach(() => {
	jest.clearAllMocks();
	Pedido.findOne.mockResolvedValue({ codigo: 100, filial: 1, status: 1, update: jest.fn() });
	CaixaCarrinho.findOne.mockResolvedValue(caixa);
});

describe('separacaoComCarrinho', () => {
	test('S e sem linha obrigam; N dispensa', () => {
		expect(servico.separacaoComCarrinho({ habilitar_separacao_caixa: 'S' })).toBe(true);
		expect(servico.separacaoComCarrinho(null)).toBe(true);
		expect(servico.separacaoComCarrinho({ habilitar_separacao_caixa: 'n' })).toBe(false);
	});
});

describe('iniciar no aplicativo', () => {
	test('com N o carrinho enviado é ignorado', async () => {
		EmpresaParametros.findOne.mockResolvedValue({ habilitar_separacao_caixa: 'N' });
		const r = await servico.iniciarSeparacaoApp({ orcamento_id: 100, caixa_id: 7 }, 2);
		expect(r.caixa_id).toBeNull();
		expect(caixa.update).not.toHaveBeenCalled();
		expect(CaixaCarrinhoHistorico.create).not.toHaveBeenCalled();
		expect(MovimentoProOrca.create.mock.calls[0][0].caixa_id).toBeNull();
	});
	test('com S o carrinho fica em uso, ligado ao pedido', async () => {
		EmpresaParametros.findOne.mockResolvedValue({ habilitar_separacao_caixa: 'S' });
		const r = await servico.iniciarSeparacaoApp({ orcamento_id: 100, caixa_id: 7 }, 2);
		expect(r.caixa_id).toBe(7);
		expect(caixa.update.mock.calls[0][0]).toMatchObject({ situacao: 'U', pedido_atual_id: 100, usuario_atual_id: 2 });
		expect(CaixaCarrinhoHistorico.create).toHaveBeenCalled();
	});
});

describe('encerrar no aplicativo', () => {
	test('com N não libera carrinho e a mensagem não fala de carrinho', async () => {
		EmpresaParametros.findOne.mockResolvedValue({ habilitar_separacao_caixa: 'N', permitir_encerrar_pendente: 'S' });
		const r = await servico.encerrarSeparacaoApp({ orcamento_id: 100, caixa_id: 7, itens: [] }, 2);
		expect(CaixaCarrinho.update).not.toHaveBeenCalled();
		expect(r.message).toBe('Separação encerrada.');
	});
	test('com S o carrinho vai para aguardando conferência', async () => {
		EmpresaParametros.findOne.mockResolvedValue({ habilitar_separacao_caixa: 'S', permitir_encerrar_pendente: 'S', nomenclatura_caixa: 'Carrinho' });
		const r = await servico.encerrarSeparacaoApp({ orcamento_id: 100, caixa_id: 7, itens: [] }, 2);
		expect(CaixaCarrinho.update.mock.calls[0][0]).toMatchObject({ situacao: 'AC' });
		expect(r.message).toBe('Carrinho enviado para aguardando conferência.');
	});
});

describe('salvar progresso no aplicativo', () => {
	test('com N o carrinho não é gravado no movimento', async () => {
		EmpresaParametros.findOne.mockResolvedValue({ habilitar_separacao_caixa: 'N' });
		await servico.salvarProgressoSeparacaoApp({ orcamento_id: 100, caixa_id: 7, itens: [{ pro_orca_id: 501, quantidade_separada: 1 }] }, 2);
		expect(MovimentoProOrca.create.mock.calls[0][0].caixa_id).toBeNull();
	});
});
