/*
 * Anexos dos títulos a receber e a pagar (controllers/financeiro/titulos_anexos.js), sem banco: 403 sem a 102.26 ou a
 * 115.17, título não visível, tipos e tamanho, vínculo na tabela certa e remoção que só apaga o arquivo sem outro uso.
 * Rodar: npx jest test/financeiro/titulos_anexos.test.js
 */
const estado = { regras: [], gravacoes: [], visivel: true };
const consulta = async (sql, opcoes = {}) => {
	const repl = opcoes.replacements || {};
	if (/^\s*(UPDATE|INSERT|DELETE)/i.test(sql)) { estado.gravacoes.push({ sql, repl }); return [500, { affectedRows: 1 }]; }
	const r = estado.regras.find(([p]) => p.test(sql));
	return r ? r[1] : [];
};
jest.mock('../../databases/sq_financeiro', () => ({ query: jest.fn((...a) => consulta(...a)), transaction: jest.fn(async (f) => f({})) }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn((...a) => consulta(...a)), transaction: jest.fn(async (f) => f({})) }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), ehSupervisor: (v) => v === 'S' }));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => n, prefixo: () => 'teste' }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
const titulo = (t) => async (req, res) => { if (estado.visivel) return t; res.status(404).json({}); return null; };
jest.mock('../../controllers/financeiro/contas_receber', () => ({ tituloDaRota: (...a) => titulo({ codigo: 7, documento: 'R-7' })(...a), LOG: { tabela: 'ct_receb', entidade: 'Conta a receber', rotulos: {} } }));
jest.mock('../../controllers/financeiro/contas_pagar', () => ({ _cadastro: { LOG: { tabela: 'ct_pagar', entidade: 'Conta a pagar', rotulos: {} } } }));
jest.mock('../../controllers/financeiro/contas_pagar_acoes', () => ({ tituloDaRota: (...a) => titulo({ CODIGO: 8, DOCUMENTO: 'P-8' })(...a) }));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { receber, pagar } = require('../../controllers/financeiro/titulos_anexos');

const LISTA = [{ id: 3, descricao: 'Contrato', tipo: '.PDF', tamanho: 10, data_cadastro: '2026-12-01' }];
const pedir = async (fn, { params = {}, body = {}, query = {} } = {}) => {
	const res = { statusCode: 200, cab: {}, status(c) { this.statusCode = c; return this; }, json(c) { this.corpo = c; return this; }, setHeader(k, v) { this.cab[k] = v; }, end(x) { this.fim = x; } };
	await fn({ userId: 1, params, body, query }, res);
	return res;
};
const pdf = { nome: 'nota.pdf', conteudo: Buffer.from('%PDF-1.4').toString('base64') };

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockImplementation(async () => true);
	Object.assign(estado, { gravacoes: [], visivel: true, regras: [[/SELECT a\.ID id/, LISTA], [/COUNT\(\*\)/, [{ n: 0 }]], [/SELECT a\.ARQUIVO/, [{ arquivo: Buffer.from('%PDF-1.4'), descricao: 'Contrato', tipo: '.PDF' }]]] });
});

test.each([[receber, '102.26'], [pagar, '115.17']])('sem a permissão, nenhuma ação passa', async (lado, codigo) => {
	helper.verificarPermissao.mockImplementation(async (c) => c !== codigo);
	for (const f of Object.values(lado)) {
		const r = await pedir(f, { params: { anexo: 3 }, body: { arquivos: [pdf] } });
		expect([r.statusCode, r.corpo.permissao]).toEqual([403, codigo]);
	}
	expect(estado.gravacoes).toHaveLength(0);
});
test('título fora da visibilidade: 404', async () => {
	estado.visivel = false;
	expect((await pedir(pagar.listar)).statusCode).toBe(404);
});
test.each([[receber, 'anexo_conta_receber', 7, 'ct_receb'], [pagar, 'anexo_conta_pagar', 8, 'ct_pagar']])('inclui na tabela do lado certo e audita', async (lado, tabela, codigo, log) => {
	const r = await pedir(lado.incluir, { body: { arquivos: [pdf] } });
	expect(r.statusCode).toBe(201);
	expect(estado.gravacoes[0].repl).toMatchObject({ descricao: 'nota', tipo: '.PDF' });
	expect(estado.gravacoes[1].sql).toContain(`teste_principal.${tabela}`.replace('teste_principal', 'principal'));
	expect(estado.gravacoes[1].repl).toEqual({ titulo: codigo, anexo: 500 });
	expect(auditoria.registrar.mock.calls[0][1]).toMatchObject({ tabela: log, registroId: codigo });
});
test('tipo não aceito: 422 e nada gravado', async () => {
	const r = await pedir(receber.incluir, { body: { arquivos: [{ nome: 'virus.exe', conteudo: 'AAAA' }] } });
	expect(r.statusCode).toBe(422);
	expect(estado.gravacoes).toHaveLength(0);
});
test('abrir e baixar', async () => {
	expect((await pedir(receber.abrir, { params: { anexo: 3 } })).cab).toMatchObject({ 'Content-Type': 'application/pdf', 'Content-Disposition': expect.stringMatching(/^inline/) });
	expect((await pedir(receber.abrir, { params: { anexo: 3 }, query: { baixar: '1' } })).cab['Content-Disposition']).toMatch(/^attachment; filename="Contrato.pdf"/);
});
test('remover: o arquivo fica quando outro registro o usa', async () => {
	await pedir(pagar.remover, { params: { anexo: 3 } });
	expect(estado.gravacoes).toHaveLength(2);
	estado.gravacoes = [];
	estado.regras[1] = [/COUNT\(\*\)/, [{ n: 1 }]];
	await pedir(pagar.remover, { params: { anexo: 3 } });
	expect(estado.gravacoes).toHaveLength(1);
	expect((await pedir(pagar.remover, { params: { anexo: 99 } })).statusCode).toBe(404);
});
