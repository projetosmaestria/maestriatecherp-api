/*
 * Parte HTTP das ações do SysNF na Consulta CTE (controllers/vendas/consulta_cte.js): permissões 033.20 (transmitir e
 * consultar na SEFAZ) e 033.02 (DACTE), CT-e de empresa não liberada, resposta dos erros do SysNF e auditoria.
 * O serviço (services/fiscal/sysnf/cte.js) tem testes próprios em test/fiscal/sysnf_cte.test.js.
 * Rodar: npx jest test/vendas/consulta_cte_sysnf
 */
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => '') }));
jest.mock('../../services/vendas/consulta_cte', () => {
	const { ErroBaixa } = jest.requireActual('../../services/financeiro/baixa/banco');
	return {
		tabelas: jest.requireActual('../../services/vendas/consulta_cte/tabelas'),
		consulta: {
			lerCte: jest.fn(async (id) => {
				if (Number(id) !== 321) throw new ErroBaixa(404, 'CT-e não encontrado (ou de uma empresa não liberada para você).');
				return { id: 321, numero: 15, serie: '1', empresa: 1, situacao_nome: 'Não transmitido' };
			}),
		},
	};
});
jest.mock('../../services/fiscal/sysnf', () => {
	const { ErroDocumento } = jest.requireActual('../../services/fiscal/sysnf/erros');
	return {
		ErroDocumento,
		cte: {
			SITUACOES: { A: 'autorizado', R: 'rejeitado', P: 'pendente' },
			emitir: jest.fn(), consultar: jest.fn(), dacte: jest.fn(), previa: jest.fn(), usaSysnf: jest.fn(async () => true),
		},
	};
});

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const sysnf = require('../../services/fiscal/sysnf');
const ctrl = require('../../controllers/vendas/consulta_cte');

function resposta() {
	const r = { statusCode: 200, corpo: null, cabecalhos: {} };
	r.status = (s) => { r.statusCode = s; return r; };
	r.json = (c) => { r.corpo = c; return r; };
	r.set = (k, v) => { r.cabecalhos[k] = v; return r; };
	r.send = (c) => { r.corpo = c; return r; };
	return r;
}
const req = (id = 321) => ({ params: { id: String(id) }, userId: 7, query: {}, body: {} });

beforeEach(() => { jest.clearAllMocks(); helper.verificarPermissao.mockResolvedValue(true); });

test('transmitir sem 033.20: 403 com o caminho da permissão e nada é enviado', async () => {
	helper.verificarPermissao.mockImplementation(async (p) => p !== '033.20');
	const res = resposta();
	await ctrl.transmitir(req(), res);
	expect(res.statusCode).toBe(403);
	expect(res.corpo).toMatchObject({ permissao: '033.20', message: expect.stringMatching(/033 - Faturamento - Consultas/) });
	expect(sysnf.cte.emitir).not.toHaveBeenCalled();
});

test('DACTE exige 033.02', async () => {
	helper.verificarPermissao.mockImplementation(async (p) => p !== '033.02');
	const res = resposta();
	await ctrl.dacte(req(), res);
	expect(res.statusCode).toBe(403);
	expect(res.corpo.permissao).toBe('033.02');
});

test('CT-e de empresa não liberada: 404 sem chamar o SysNF', async () => {
	const res = resposta();
	await ctrl.transmitir(req(999), res);
	expect(res.statusCode).toBe(404);
	expect(sysnf.cte.emitir).not.toHaveBeenCalled();
});

test('transmitido: devolve o resultado e grava os logs', async () => {
	sysnf.cte.emitir.mockResolvedValue({ situacao: 'A', chave_acesso: '4'.repeat(44), protocolo: '141', ambiente: 'homologacao' });
	const res = resposta();
	await ctrl.transmitir(req(), res);
	expect(res.statusCode).toBe(200);
	expect(res.corpo.situacao).toBe('A');
	expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '5', expect.stringMatching(/TRANSMISSÃO DE CT-e PELO SYSNF: 1-000000015; AUTORIZADO/));
	expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'cad_cte', registroId: 321, acao: 'A' }));
});

test('rejeitado: status e dados do erro para a tela, com log do desktop', async () => {
	sysnf.cte.emitir.mockRejectedValue(new sysnf.ErroDocumento(422, '(539) Duplicidade', { situacao: 'R', erros: ['539 Duplicidade'] }));
	const res = resposta();
	await ctrl.transmitir(req(), res);
	expect(res.statusCode).toBe(422);
	expect(res.corpo).toEqual({ message: '(539) Duplicidade', erros: ['539 Duplicidade'], situacao: 'R', codigo: null, chave_acesso: null });
	expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '5', expect.stringMatching(/Situação: rejeitado/));
	expect(auditoria.registrar).not.toHaveBeenCalled();
});

test('consultar na SEFAZ e DACTE em PDF', async () => {
	sysnf.cte.consultar.mockResolvedValue({ situacao: 'A', situacao_sefaz: 'autorizada', atualizado: true });
	const r1 = resposta();
	await ctrl.consultarSefaz(req(), r1);
	expect(r1.corpo).toMatchObject({ situacao: 'A', atualizado: true });
	expect(auditoria.registrar).toHaveBeenCalled();

	sysnf.cte.dacte.mockResolvedValue({ buffer: Buffer.from('%PDF'), nome: 'DACTE_1.pdf', tipo: 'application/pdf' });
	const r2 = resposta();
	await ctrl.dacte(req(), r2);
	expect(r2.cabecalhos['Content-Type']).toBe('application/pdf');
	expect(r2.cabecalhos['Content-Disposition']).toBe('inline; filename="DACTE_1.pdf"');
});

test('erro inesperado: 500 com mensagem genérica', async () => {
	sysnf.cte.previa.mockRejectedValue(new Error('falha de banco'));
	const res = resposta();
	jest.spyOn(console, 'error').mockImplementation(() => {});
	await ctrl.previaEmissao(req(), res);
	expect(res.statusCode).toBe(500);
});
