/*
 * Observações do cliente no Dashboard da Gestão de Vendas (Form_ObsCliente do desktop), com o banco simulado:
 * permissões 001.10/.19/.20 com o caminho, cliente fora da carteira (404), texto obrigatório (422), exclusão só da
 * observação do próprio cliente e o registro na auditoria e no log do desktop.
 * Rodar: npx jest test/vendas/dashboard_gestao_vendas_observacoes
 */
jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	return { ...real, PRI: () => 'pri', PUB: () => 'pub', consultar: jest.fn(), executar: jest.fn(async () => 1), inserir: jest.fn(async () => 9) };
});
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => null), condicao: jest.fn(async () => '1 = 1') }));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const b = require('../../services/financeiro/baixa/banco');
const { dashboardAcoes } = require('../../controllers/vendas/gestao_vendas');

const TODAS = ['483.01', '001.10', '001.19', '001.20'];
let permissoes;
let vendedorDoCliente;
let observacao;

const resposta = () => ({ codigo: 200, status(c) { this.codigo = c; return this; }, json(d) { this.corpo = d; return this; } });
async function chamar(rota, extra = {}) {
	const res = resposta();
	await dashboardAcoes[rota]({ userId: 7, params: { id: '15', ...(extra.params || {}) }, query: extra.query || {}, body: extra.body || {} }, res);
	return res;
}

beforeEach(() => {
	jest.clearAllMocks();
	permissoes = [...TODAS];
	vendedorDoCliente = 7;
	observacao = [{ id: 3, texto: 'Cliente pediu visita' }];
	jest.spyOn(helper, 'verificarPermissao').mockImplementation(async (p) => permissoes.includes(p));
	b.consultar.mockImplementation(async (sql) => {
		if (/COUNT\(\*\) AS total FROM pri\.obs_cli/.test(sql)) return [{ total: 60 }];
		if (/SELECT CODIGO AS id, OBSERVACAO/.test(sql)) return observacao;
		if (/FROM pri\.obs_cli/.test(sql)) return [{ id: '3', data: '2026-12-20', hora: '10:00', texto: null, usuario: '7', usuario_nome: 'Ana' }];
		if (/FROM pub\.cad_clie WHERE CODIGO/.test(sql)) return [{ codigo: 15, nome: 'Cliente', apelido: '', vendedor: vendedorDoCliente, rede: 0 }];
		return [];
	});
});

test('lista paginada, da mais recente para a mais antiga, com o que o usuário pode fazer', async () => {
	permissoes = ['483.01', '001.10'];
	const res = await chamar('observacoes');
	expect(res.codigo).toBe(200);
	expect(res.corpo).toMatchObject({ total: 60, proximo: 1, pode: { novo: false, excluir: false }, data: [{ id: 3, usuario: 7, texto: '' }] });
	expect(b.consultar.mock.calls.find(([s]) => /LEFT JOIN pub\.cad_vend v ON v\.CODIGO = o\.USUARIO/.test(s))[0]).toMatch(/ORDER BY o\.DATA_CADASTRO DESC, o\.HORA_CADASTRO DESC/);
});

test.each([['observacoes', '001.10'], ['incluirObservacao', '001.19'], ['excluirObservacao', '001.20']])('%s sem a permissão %s: 403 com o caminho', async (rota, codigo) => {
	permissoes = TODAS.filter((p) => p !== codigo);
	const res = await chamar(rota, { params: { observacao: '3' }, body: { observacao: 'x' } });
	expect(res.codigo).toBe(403);
	expect(res.corpo.permissao).toBe(codigo);
	expect(res.corpo.message).toContain('001 - Cadastro');
	expect(b.inserir).not.toHaveBeenCalled();
	expect(b.executar).not.toHaveBeenCalled();
});

test('cliente de outro vendedor, sem a permissão de escolher vendedor: 404', async () => {
	vendedorDoCliente = 8;
	expect((await chamar('incluirObservacao', { body: { observacao: 'x' } })).codigo).toBe(404);
	expect(b.inserir).not.toHaveBeenCalled();
});

test('inclui como o usuário digitou e registra no histórico e no log do desktop', async () => {
	const res = await chamar('incluirObservacao', { body: { observacao: '  Prefere contato à tarde ' } });
	expect(res.codigo).toBe(201);
	expect(b.inserir.mock.calls[0][1]).toMatchObject({ c: 15, u: 7, texto: 'Prefere contato à tarde' });
	expect(auditoria.registrar.mock.calls[0][1]).toMatchObject({ tabela: 'cad_clie', registroId: 15, depois: { observacao: 'Prefere contato à tarde' } });
	expect(auditoria.logDesktop.mock.calls[0][2]).toContain('OBSERVAÇÕES DO CLIENTE - Cód.: 15');
});

test('texto vazio ou longo demais: 422, sem gravar', async () => {
	expect((await chamar('incluirObservacao', { body: { observacao: '  ' } })).codigo).toBe(422);
	expect((await chamar('incluirObservacao', { body: { observacao: 'a'.repeat(5001) } })).codigo).toBe(422);
	expect(b.inserir).not.toHaveBeenCalled();
});

test('exclui só a observação do cliente; de outro cliente, 404', async () => {
	const res = await chamar('excluirObservacao', { params: { observacao: '3' } });
	expect(res.corpo).toMatchObject({ excluido: 3 });
	expect(b.executar).toHaveBeenCalledWith('DELETE FROM pri.obs_cli WHERE CODIGO = :id AND CLIENTE = :c', { id: 3, c: 15 });
	expect(auditoria.registrar.mock.calls[0][1].antes).toEqual({ observacao: 'Cliente pediu visita' });
	b.executar.mockClear();
	observacao = [];
	expect((await chamar('excluirObservacao', { params: { observacao: '99' } })).codigo).toBe(404);
	expect(b.executar).not.toHaveBeenCalled();
});
