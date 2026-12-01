/*
 * Testes dos Parâmetros da Gestão de Vendas (services/vendas/parametros_gestao_vendas.js): validação, leitura com e sem
 * linha gravada, tabela ausente e gravação (atualiza a linha ou cria a primeira) com o banco simulado. Também testado
 * nos bancos reais (leitura em todos; gravação em transação desfeita).
 * Rodar: npx jest test/vendas/parametros_gestao_vendas
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn(), transaction: (fn) => fn('TR') }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));

const b = require('../../services/financeiro/baixa/banco');
const servico = require('../../services/vendas/parametros_gestao_vendas');

let linha;
let sqls;
beforeEach(() => {
	linha = null;
	sqls = [];
	jest.spyOn(b, 'consultar').mockImplementation(async () => (linha ? [{ id: linha.ID, qtde: linha.QTDE, registrar: linha.REG }] : []));
	jest.spyOn(b, 'executar').mockImplementation(async (sql, p) => { sqls.push(sql); linha = { ID: p.id, QTDE: p.qtde, REG: p.registrar }; return 1; });
	jest.spyOn(b, 'inserir').mockImplementation(async (sql, p) => { sqls.push(sql); linha = { ID: 1, QTDE: p.qtde, REG: p.registrar }; return 1; });
	jest.spyOn(b, 'emTransacao').mockImplementation((tr, fn) => fn('TR'));
});
afterEach(() => jest.restoreAllMocks());

test('validação: inteiro de 0 a 9999 e Sim/Não', () => {
	expect(servico.validar({ qtde_minima_etiquetas: '16', registrar_contato_venda: true })).toEqual({ valores: { qtde_minima_etiquetas: 16, registrar_contato_venda: 'S' }, problemas: [] });
	expect(servico.validar({ qtde_minima_etiquetas: '' }).valores.qtde_minima_etiquetas).toBe(0);
	expect(servico.validar({ qtde_minima_etiquetas: 1.5, registrar_contato_venda: 'X' }).problemas).toHaveLength(2);
	expect(servico.validar({ qtde_minima_etiquetas: 10000 }).problemas[0]).toMatch(/0 a 9999/);
});

test('sem linha: padrões; a gravação cria a linha e mantém o que não veio', async () => {
	expect(await servico.ler()).toEqual(servico.PADRAO);
	const r = await servico.gravar({ registrar_contato_venda: 'S' });
	expect(sqls[0]).toMatch(/INSERT INTO principal\.parametros_gestaovendas/);
	expect(r.depois).toEqual({ id: 1, qtde_minima_etiquetas: 0, registrar_contato_venda: 'S' });
});

test('com linha: atualiza pelo ID', async () => {
	linha = { ID: 7, QTDE: 10, REG: 'S' };
	const r = await servico.gravar({ qtde_minima_etiquetas: 16 });
	expect(sqls[0]).toMatch(/UPDATE principal\.parametros_gestaovendas SET .* WHERE ID = :id/);
	expect(r.antes.qtde_minima_etiquetas).toBe(10);
	expect(r.depois).toEqual({ id: 7, qtde_minima_etiquetas: 16, registrar_contato_venda: 'S' });
});

test('nada a gravar, inválido e tabela ausente', async () => {
	await expect(servico.gravar({})).rejects.toMatchObject({ status: 422, message: 'Nada a gravar.' });
	await expect(servico.gravar({ qtde_minima_etiquetas: -1 })).rejects.toMatchObject({ status: 422 });
	b.consultar.mockRejectedValueOnce(Object.assign(new Error('x'), { original: { errno: 1146 } }));
	await expect(servico.ler()).rejects.toMatchObject({ status: 409 });
});

describe('rota de gravação (PUT /parametros_gestao_vendas)', () => {
	let controller;
	let serv;
	let auditoria;
	let pode;
	const pedir = async (fn, body = { qtde_minima_etiquetas: 12 }) => {
		const res = { statusCode: 200, corpo: null };
		res.status = (c) => { res.statusCode = c; return res; };
		res.json = (j) => { res.corpo = j; return res; };
		await fn({ userId: 9, params: {}, body, query: {}, headers: {} }, res);
		return res;
	};

	beforeEach(() => {
		jest.resetModules();
		pode = true;
		jest.doMock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => pode) }));
		jest.doMock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
		jest.doMock('../../services/vendas/parametros_gestao_vendas', () => ({
			...jest.requireActual('../../services/vendas/parametros_gestao_vendas'),
			ler: jest.fn(async () => ({ id: 1, qtde_minima_etiquetas: 6, registrar_contato_venda: 'N' })),
			gravar: jest.fn(async () => ({ antes: { id: 1, qtde_minima_etiquetas: 6, registrar_contato_venda: 'N' }, depois: { id: 1, qtde_minima_etiquetas: 12, registrar_contato_venda: 'S' } })),
		}));
		controller = require('../../controllers/vendas/parametros_gestao_vendas');
		serv = require('../../services/vendas/parametros_gestao_vendas');
		auditoria = require('../../utils/auditoria');
	});

	test('sem a permissão 709.01: 403 com o caminho, sem gravar nem registrar', async () => {
		pode = false;
		const res = await pedir(controller.gravar);
		expect(res.statusCode).toBe(403);
		expect(res.corpo).toMatchObject({ permissao: '709.01' });
		expect(res.corpo.message).toMatch(/709 - Parâmetros/);
		expect(serv.gravar).not.toHaveBeenCalled();
		expect(auditoria.registrar).not.toHaveBeenCalled();
		expect((await pedir(controller.ler)).statusCode).toBe(403);
	});

	test('campos inválidos: 422 da validação, sem auditoria', async () => {
		const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
		serv.gravar.mockRejectedValueOnce(new ErroBaixa(422, 'Quantidade múltipla para impressão de etiquetas: informe um número inteiro de 0 a 9999.'));
		const res = await pedir(controller.gravar, { qtde_minima_etiquetas: -1 });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toMatch(/número inteiro de 0 a 9999/);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('auditoria: alteração campo a campo, e inclusão quando ainda não havia linha', async () => {
		let res = await pedir(controller.gravar);
		expect(res.statusCode).toBe(200);
		expect(res.corpo).toMatchObject({ qtde_minima_etiquetas: 12, gravado: true });
		expect(auditoria.registrar).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
			tabela: 'parametros_gestaovendas', registroId: 1, acao: 'A',
			antes: { qtde_minima_etiquetas: '6', registrar_contato_venda: 'Não' }, depois: { qtde_minima_etiquetas: '12', registrar_contato_venda: 'Sim' },
			rotulos: expect.objectContaining({ qtde_minima_etiquetas: 'Quantidade múltipla para impressão de etiquetas' }),
		}));
		serv.gravar.mockResolvedValueOnce({ antes: { id: 0, qtde_minima_etiquetas: 0, registrar_contato_venda: 'N' }, depois: { id: 1, qtde_minima_etiquetas: 12, registrar_contato_venda: 'N' } });
		res = await pedir(controller.gravar);
		expect(auditoria.registrar).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ acao: 'I', antes: {} }));
	});
});
