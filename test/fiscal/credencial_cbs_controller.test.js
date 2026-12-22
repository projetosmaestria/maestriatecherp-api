/*
 * Credencial da CBS — parte HTTP: 403 com o caminho da permissão 1052.06 (testar, gravar, validação e relatório),
 * validação só para supervisor ou acesso restrito, 409 sem_script, 422 da produção com confirmar_producao, auditoria do
 * teste da gravada (não do teste com o corpo) e da validação, e o nome do arquivo do relatório.
 * Rodar: npx jest test/fiscal/credencial_cbs_controller
 */
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarPermissao: jest.fn() }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../services/fiscal/credito_ibscbs', () => {
	class ErroCredito extends Error { constructor(status, m) { super(m); this.status = status; } }
	return { estrutura: { ErroCredito }, configuracao: { listar: jest.fn(async () => []), ler: jest.fn(async (req, base) => ({ base })), cifraDisponivel: () => true, removerCredencial: jest.fn() }, cron: { ligado: () => false } };
});
jest.mock('../../services/fiscal/credencial_cbs', () => {
	class ErroCredencial extends Error { constructor(status, m, x = {}) { super(m); this.status = status; Object.assign(this, x); } }
	return {
		ErroCredencial,
		gravacao: { gravar: jest.fn() }, tela: { completar: jest.fn(async (l) => l.map((c) => ({ base: c.base, teste: null }))) },
		teste: { testarRaiz: jest.fn(), limpar: jest.fn(async () => 1) },
		validacao: { iniciar: jest.fn(async () => ({ id: 7, base: '11222333', nome: 'Demo' })), ultima: jest.fn(async () => null), relatorio: jest.fn(async () => ({ base: '11222333', validacao: { id: 7 }, passos: [] })) },
	};
});
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const credencial = require('../../services/fiscal/credencial_cbs');
const ctrl = require('../../controllers/fiscal/credito_ibscbs');

const chamar = async (rotina, req = {}) => {
	const res = { statusCode: 200, cabecalhos: {}, status(s) { this.statusCode = s; return this; }, set(k, v) { this.cabecalhos[k] = v; return this; }, json(c) { this.corpo = c; return this; } };
	await ctrl[rotina]({ userId: 9, supervisor: 'N', query: {}, params: { base: '11222333', id: '7' }, body: {}, ...req }, res);
	return res;
};
beforeEach(() => { jest.clearAllMocks(); helper.verificarPermissao.mockResolvedValue(true); });

test.each(['testarCredencial', 'gravarConfiguracao', 'validacao', 'relatorioValidacao'])('%s exige 1052.06 e não grava sem ela', async (rotina) => {
	helper.verificarPermissao.mockResolvedValue(false);
	const r = await chamar(rotina);
	expect(r.statusCode).toBe(403);
	expect(r.corpo).toMatchObject({ permissao: '1052.06', message: expect.stringContaining('1052 - Créditos de CBS/IBS') });
	expect(credencial.teste.testarRaiz).not.toHaveBeenCalled();
	expect(credencial.gravacao.gravar).not.toHaveBeenCalled();
	expect(auditoria.registrar).not.toHaveBeenCalled();
});

test('validação: só supervisor ou acesso restrito (sem permissão própria)', async () => {
	const r = await chamar('iniciarValidacao');
	expect(r.statusCode).toBe(403);
	expect(r.corpo.message).toMatch(/Só um supervisor/);
	expect(credencial.validacao.iniciar).not.toHaveBeenCalled();
	expect((await chamar('iniciarValidacao', { restrito: true })).corpo).toMatchObject({ id: 7 });
	const s = await chamar('iniciarValidacao', { supervisor: 'S' });
	expect(s.corpo).toMatchObject({ id: 7 });
	expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'cbs_validacao', acao: 'I', registroId: 7 }));
});

test('validação em andamento: 409 com o número; sem o script: 409 sem_script', async () => {
	credencial.validacao.iniciar.mockRejectedValueOnce(new credencial.ErroCredencial(409, 'Já há uma validação', { validacao: 3 }));
	expect((await chamar('iniciarValidacao', { supervisor: 'S' })).corpo).toMatchObject({ validacao: 3 });
	credencial.teste.testarRaiz.mockRejectedValueOnce(new credencial.ErroCredencial(409, 'sem script', { semScript: true }));
	const r = await chamar('testarCredencial');
	expect(r.statusCode).toBe(409);
	expect(r.corpo.sem_script).toBe(true);
});

test('testar: 200 nos três resultados; só o teste da gravada vai para o log', async () => {
	credencial.teste.testarRaiz.mockResolvedValueOnce({ gravada: false, resultado: { resultado: 'RECUSADA', rotulo: 'Recusada pela Receita', mensagem: 'não aceitou', em: '2026-12-22 10:00:00' } });
	const r = await chamar('testarCredencial', { body: { client_id: 'X', client_secret: 'SEGREDO' } });
	expect(r.statusCode).toBe(200);
	expect(r.corpo).toMatchObject({ resultado: 'RECUSADA', gravada: false });
	expect(auditoria.registrar).not.toHaveBeenCalled();
	credencial.teste.testarRaiz.mockResolvedValueOnce({ gravada: true, nome: 'Demo', antes: null, resultado: { resultado: 'ACEITA', rotulo: 'Aceita pela Receita', mensagem: 'ok', em: '2026-12-22 10:00:00' } });
	await chamar('testarCredencial');
	expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ antes: { teste: '' }, depois: { teste: 'Aceita pela Receita em 22/12/2026 10:00' } }));
});

test('gravar para produção sem confirmar: 422 com confirmar_producao', async () => {
	credencial.gravacao.gravar.mockRejectedValueOnce(new credencial.ErroCredencial(422, 'produção beta', { confirmar_producao: true }));
	const r = await chamar('gravarConfiguracao', { body: { ambiente: 'PRODUCAO' } });
	expect(r.statusCode).toBe(422);
	expect(r.corpo).toMatchObject({ confirmar_producao: true, message: 'produção beta' });
	expect(auditoria.registrar).not.toHaveBeenCalled();
});

test('gravar sem resposta da Receita: aviso no topo e o segredo fora do log', async () => {
	const t = { base: '11222333', nome: 'Demo', possui_credencial: true, ambiente_rotulo: 'Produção restrita', agendado: false, teste: null, producao_confirmada_em: null };
	credencial.gravacao.gravar.mockResolvedValueOnce({ antes: t, depois: { ...t, teste: { resultado: 'SEM_RESPOSTA', rotulo: 'Sem resposta da Receita', mensagem: 'fora', em: '2026-12-22 10:00:00' } }, credencialTrocada: true, aviso: 'Não foi possível confirmar' });
	const r = await chamar('gravarConfiguracao', { body: { client_id: 'ID-SECRETO', client_secret: 'SEGREDO-SECRETO' } });
	expect(r.corpo).toMatchObject({ base: '11222333', aviso: 'Não foi possível confirmar' });
	expect(JSON.stringify(r.corpo) + JSON.stringify(auditoria.registrar.mock.calls.map((c) => c[1]))).not.toMatch(/SECRETO/);
	expect(auditoria.registrar.mock.calls[0][1].depois.teste).toMatch(/^Sem resposta da Receita em 22\/12\/2026 10:00 \(fora\)/);
});

test('validação: nunca validou → { id: null }; relatório com o nome do arquivo', async () => {
	expect((await chamar('validacao')).corpo).toMatchObject({ id: null, passos: [] });
	const r = await chamar('relatorioValidacao');
	expect(r.cabecalhos['Content-Disposition']).toBe('attachment; filename="validacao-cbs-11222333-7.json"');
});
