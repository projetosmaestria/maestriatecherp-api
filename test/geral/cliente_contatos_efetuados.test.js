/*
 * Clientes > Mais ações > "Efetuar contato" (controllers/geral/cliente_acoes.js: contatosEfetuados,
 * incluirContatoEfetuado, excluirContatoEfetuado): permissões 482.01/.02/.04, cliente de outro vendedor com 482.09
 * (ver) e 482.10 (lançar/excluir), 404, 422 da validação e auditoria (log de alteração e log do desktop).
 * Sem banco: o serviço do Dashboard da Gestão de Vendas é simulado. O fluxo gravado foi testado na API demo.
 * Rodar: npx jest test/geral/cliente_contatos_efetuados
 */
jest.mock('../../databases/sq_publico', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const o = f(); return () => o; } }));
jest.mock('../../services/estoque/unidades', () => ({ sql: {} }));
jest.mock('../../services/estoque/saldos_terceiros', () => ({}));
jest.mock('../../utils/filiais_usuario', () => ({}));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(), verificarDecodificarPk: (v) => v }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(), logDesktop: jest.fn() }));
jest.mock('../../services/vendas/gestao_vendas', () => ({
	tabelas: { CANAIS: { TELEFONE: 'Telefone', WHATSAPP: 'WhatsApp' } },
	dashboard: { limparCache: jest.fn() },
	dashboardAcoes: { clienteVisivel: jest.fn(), contatos: jest.fn(), incluirContato: jest.fn(), excluirContato: jest.fn() },
}));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const gv = require('../../services/vendas/gestao_vendas');
const ctrl = require('../../controllers/geral/cliente_acoes');

const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (b) => { res.corpo = b; return res; };
	return res;
};
const permitir = (...codigos) => helper.verificarPermissao.mockImplementation(async (c) => codigos.includes(c));
const TODAS = ['482.01', '482.02', '482.04', '482.09', '482.10'];
const CLIENTE = { codigo: 50, nome: 'CLIENTE TESTE', apelido: 'TESTE', vendedor: 7, outro: false, ultimo_contato: '2026-11-01' };
const req = (extra = {}) => ({ userId: 7, params: { id: '50' }, body: {}, ...extra });
const chamar = async (fn, r = req()) => { const res = resposta(); await ctrl[fn](r, res); return res; };

beforeEach(() => {
	jest.clearAllMocks();
	jest.spyOn(console, 'error').mockImplementation(() => {});
	gv.dashboardAcoes.clienteVisivel.mockResolvedValue({ ...CLIENTE });
});

describe('consultar (GET)', () => {
	test('sem a 482.01 responde 403 com o caminho da permissão', async () => {
		permitir();
		const res = await chamar('contatosEfetuados');
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('482 - GESTAO VENDAS: Contatos efetuados');
		expect(res.corpo.message).toContain('(482.01)');
		expect(gv.dashboardAcoes.clienteVisivel).not.toHaveBeenCalled();
	});
	test('com a 482.01 devolve os contatos do cliente do próprio vendedor', async () => {
		permitir('482.01');
		gv.dashboardAcoes.contatos.mockResolvedValue({ contatos: [{ id: 1 }] });
		const res = await chamar('contatosEfetuados');
		expect(res.statusCode).toBe(200);
		expect(res.corpo).toEqual({ contatos: [{ id: 1 }] });
		const ctx = gv.dashboardAcoes.clienteVisivel.mock.calls[0][1];
		expect(ctx.usuario.codigo).toBe(7);
		expect(ctx.pode).toMatchObject({ contatos: true, contatos_novo: false, vendedores: true });
	});
	test('cliente de outro vendedor exige 482.09; cliente sem vendedor não exige', async () => {
		permitir('482.01');
		gv.dashboardAcoes.clienteVisivel.mockResolvedValue({ ...CLIENTE, vendedor: 33, outro: true });
		const res = await chamar('contatosEfetuados');
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('(482.09)');

		gv.dashboardAcoes.clienteVisivel.mockResolvedValue({ ...CLIENTE, vendedor: 0, outro: true });
		gv.dashboardAcoes.contatos.mockResolvedValue({ contatos: [] });
		expect((await chamar('contatosEfetuados')).statusCode).toBe(200);
	});
	test('cliente que não existe: 404 do serviço', async () => {
		permitir('482.01');
		gv.dashboardAcoes.clienteVisivel.mockRejectedValue(Object.assign(new Error('Cliente não encontrado.'), { status: 404 }));
		const res = await chamar('contatosEfetuados');
		expect(res.statusCode).toBe(404);
		expect(res.corpo.message).toBe('Cliente não encontrado.');
	});
});

describe('incluir (POST)', () => {
	test('sem a 482.02 responde 403 e não grava', async () => {
		permitir('482.01');
		const res = await chamar('incluirContatoEfetuado');
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('(482.02)');
		expect(gv.dashboardAcoes.incluirContato).not.toHaveBeenCalled();
	});
	test('cliente de outro vendedor exige 482.10 (a 482.09 não basta)', async () => {
		permitir('482.01', '482.02', '482.09');
		gv.dashboardAcoes.clienteVisivel.mockResolvedValue({ ...CLIENTE, vendedor: 33, outro: true });
		const res = await chamar('incluirContatoEfetuado');
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('(482.10)');
		expect(gv.dashboardAcoes.incluirContato).not.toHaveBeenCalled();
	});
	test('validação do serviço vira 422 com a lista de erros, sem auditoria', async () => {
		permitir(...TODAS);
		gv.dashboardAcoes.incluirContato.mockRejectedValue(Object.assign(new Error('Escreva o que foi tratado no contato.'), { status: 422 }));
		const res = await chamar('incluirContatoEfetuado', req({ body: { canal: 'TELEFONE', mensagem: '' } }));
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(['Escreva o que foi tratado no contato.']);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});
	test('contato efetivado grava, registra o antes/depois na auditoria e limpa o cache do dashboard', async () => {
		permitir(...TODAS);
		gv.dashboardAcoes.incluirContato.mockResolvedValue({ canal: 'WHATSAPP', mensagem: 'Ofereci a linha nova', efetivado: true, data: '2026-12-12', atualizados: [50, 51] });
		const corpo = { canal: 'WHATSAPP', mensagem: 'Ofereci a linha nova', efetivado: true };
		const res = await chamar('incluirContatoEfetuado', req({ body: corpo }));
		expect(res.statusCode).toBe(201);
		expect(res.corpo.message).toContain('atualizada em 2 clientes da rede/grupo');
		expect(gv.dashboardAcoes.incluirContato).toHaveBeenCalledWith(expect.objectContaining({ codigo: 50 }), corpo, expect.any(Object));
		const [, log] = auditoria.registrar.mock.calls[0];
		expect(log).toMatchObject({ tabela: 'cad_clie', registroId: 50, acao: 'A', descricao: 'TESTE' });
		expect(log.antes).toEqual({ contato: '', ultimo_contato: '2026-11-01' });
		expect(log.depois).toEqual({ contato: 'WhatsApp (efetivado): Ofereci a linha nova', ultimo_contato: '2026-12-12' });
		expect(gv.dashboard.limparCache).toHaveBeenCalled();
	});
	test('contato não efetivado mantém a data do último contato', async () => {
		permitir(...TODAS);
		gv.dashboardAcoes.incluirContato.mockResolvedValue({ canal: 'TELEFONE', mensagem: 'Não atendeu', efetivado: false, data: '2026-12-12', atualizados: [] });
		const res = await chamar('incluirContatoEfetuado', req({ body: { canal: 'TELEFONE', mensagem: 'Não atendeu' } }));
		expect(res.statusCode).toBe(201);
		expect(res.corpo.message).toBe('Contato registrado.');
		expect(auditoria.registrar.mock.calls[0][1].depois).toEqual({ contato: 'Telefone: Não atendeu', ultimo_contato: '2026-11-01' });
	});
});

describe('excluir (DELETE)', () => {
	const CONTATO = { id: 9, data: '2026-12-10', hora: '10:30', canal: 'TELEFONE', mensagem: 'Retornar na segunda', efetivado: 'N' };

	test('sem a 482.04 responde 403 e não exclui', async () => {
		permitir('482.01', '482.02');
		const res = await chamar('excluirContatoEfetuado', req({ params: { id: '50', contato: '9' } }));
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('(482.04)');
		expect(gv.dashboardAcoes.excluirContato).not.toHaveBeenCalled();
	});
	test('cliente de outro vendedor exige 482.10', async () => {
		permitir('482.01', '482.04', '482.09');
		gv.dashboardAcoes.clienteVisivel.mockResolvedValue({ ...CLIENTE, vendedor: 33, outro: true });
		const res = await chamar('excluirContatoEfetuado', req({ params: { id: '50', contato: '9' } }));
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('(482.10)');
	});
	test('contato que não existe: 404 do serviço, sem log', async () => {
		permitir(...TODAS);
		gv.dashboardAcoes.excluirContato.mockRejectedValue(Object.assign(new Error('Contato não encontrado.'), { status: 404 }));
		const res = await chamar('excluirContatoEfetuado', req({ params: { id: '50', contato: '9' } }));
		expect(res.statusCode).toBe(404);
		expect(auditoria.registrar).not.toHaveBeenCalled();
		expect(auditoria.logDesktop).not.toHaveBeenCalled();
	});
	test('exclui com auditoria e o log do desktop no formato de u_consultaContatosEfetuadosCliente', async () => {
		permitir(...TODAS);
		gv.dashboardAcoes.excluirContato.mockResolvedValue(CONTATO);
		const res = await chamar('excluirContatoEfetuado', req({ params: { id: '50', contato: '9' } }));
		expect(res.statusCode).toBe(200);
		expect(res.corpo).toEqual({ excluido: 9, message: 'Contato excluído.' });
		expect(gv.dashboardAcoes.excluirContato).toHaveBeenCalledWith(expect.objectContaining({ codigo: 50 }), '9');
		expect(auditoria.registrar.mock.calls[0][1]).toMatchObject({ antes: { contato: 'Telefone: Retornar na segunda' }, depois: { contato: 'Excluído' } });
		expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.any(Object), '5',
			'CLIENTE 50 Exclusão do contato efetuado. Contato do dia: 10/12/2026 10:30 / canal: TELEFONE / Retornar na segunda');
	});
});

describe('erro inesperado', () => {
	test('responde 500 com mensagem amigável', async () => {
		permitir(...TODAS);
		gv.dashboardAcoes.contatos.mockRejectedValue(new Error('conexão perdida'));
		const res = await chamar('contatosEfetuados');
		expect(res.statusCode).toBe(500);
		expect(res.corpo.message).toBe('Não foi possível carregar os contatos do cliente.');
	});
});
