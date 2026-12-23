/*
 * Integrações > BB Pay (controllers/parametro/integracao_bbpay.js) e o cartão "BB Pay" do tipo de recebimento
 * (utils/bbpay_campo.js), sem banco. Rodar: npx jest test/parametro/integracao_bbpay
 */
process.env.COBRANCA_CHAVE_CRIPTOGRAFIA = 'a'.repeat(64);
const mockRegras = [];
const mockGravados = [];
const mockQuery = jest.fn(async (sql, o = {}) => {
	if (/^\s*(INSERT|UPDATE)/i.test(sql)) { mockGravados.push({ sql, repl: o.replacements }); return [1]; }
	const r = mockRegras.find(([p]) => p.test(sql));
	return r ? (typeof r[1] === 'function' ? r[1](o.replacements || {}) : r[1]) : [];
});
jest.mock('../../databases/sq_principal', () => ({ query: (...a) => mockQuery(...a) }));
jest.mock('../../models/parametro/empresa', () => ({ findOne: jest.fn(async () => ({ codigo: 1 })) }));
let mockPermissoes = [];
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async (c) => mockPermissoes.includes(c)) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => n, prefixo: () => 'teste' }));
let mockFiliais = null;
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async (r, id) => mockFiliais === null || mockFiliais.includes(id)), permitidas: jest.fn(async () => mockFiliais) }));
jest.mock('../../services/financeiro/cobranca/carta', () => ({ FORMATOS_WHATSAPP: ['W'], modelos: jest.fn(async () => []), modelo: jest.fn(async (c) => ({ id: c, filial: c === 8 ? 2 : 1, formato: 'W', descricao: 'Aviso', texto: 'Pague em »G0' })) }));
let mockLinha = null;
const mockTestar = jest.fn();
let mockEstrutura = true;
jest.mock('../../services/financeiro/link_pagamento', () => {
	const real = jest.requireActual('../../services/financeiro/link_pagamento/bbpay');
	const { ErroLink } = jest.requireActual('../../services/financeiro/link_pagamento/comum');
	return { ErroLink, bbpay: { ...real, temEstrutura: async () => mockEstrutura, testar: (...a) => mockTestar(...a), parametros: async () => (mockLinha ? { ...mockLinha } : null) } };
});
jest.mock('../../controllers/parametro/integracoes', () => ({ registrarAtivacao: jest.fn(async () => {}) }));

const auditoria = require('../../utils/auditoria');
const cofre = require('../../services/financeiro/cobranca_bancaria/cofre');
const { bbpay, ErroLink } = require('../../services/financeiro/link_pagamento');
const { certificado } = require('../../demo/dados/cobranca_itau_inter');
const c = require('../../controllers/parametro/integracao_bbpay');
const campo = require('../../utils/bbpay_campo');

const COMPLETA = {
	id: 3, empresa: 1, ativo: 'S', url_token: 'https://oauth.teste/token', url: 'https://api.teste', app_key: 'segredo-app', client_id: 'segredo-id', client_secret: 'segredo-secret',
	escopos: bbpay.ESCOPOS_OBRIGATORIOS, carta: 0, certificado_cifrado: 'segredo-crt', chave_cifrada: 'segredo-key', titular: 'EMPRESA', documento: '11222333000181', validade: new Date('2099-05-10T12:00:00'),
};
async function chamar(metodo, body = {}, id = 1) {
	const r = { status: 200 };
	const res = { status(s) { r.status = s; return this; }, json(x) { r.corpo = x; return this; } };
	await c[metodo]({ params: { id: String(id) }, body, userId: 1 }, res);
	return r;
}
let par;
beforeAll(() => { par = certificado('EMPRESA TESTE LTDA:11222333000181'); });
beforeEach(() => {
	mockRegras.length = 0; mockGravados.length = 0; mockFiliais = null; mockEstrutura = true; mockTestar.mockReset(); auditoria.registrar.mockClear();
	mockPermissoes = ['1014.01', '1014.03', '1014.06'];
	mockLinha = { ...COMPLETA };
});

test('credenciais e certificado nunca voltam para a tela', async () => {
	const r = await chamar('obter');
	expect(r.corpo).toMatchObject({ ativo: 'S', app_key_configurada: true, client_id_configurado: true, segredo_configurado: true, certificado: { titular: 'EMPRESA', validade: '2099-05-10', vencido: false }, aviso: '' });
	expect(JSON.stringify(r.corpo).replace('segredo_configurado', '')).not.toMatch(/segredo/);
});
test('permissões e empresa não liberada', async () => {
	mockPermissoes = [];
	for (const m of ['obter', 'salvar', 'testar']) expect((await chamar(m)).status).toBe(403);
	mockPermissoes = ['315.01'];
	expect((await chamar('obter')).status).toBe(200);
	expect((await chamar('salvar')).status).toBe(403);
	mockFiliais = [2];
	expect((await chamar('obter')).status).toBe(404);
});
test('credencial vazia é mantida; a nova é gravada, zera o token do desktop e não vai para o log', async () => {
	const r = await chamar('salvar', { ativo: 'S', client_secret: 'outro-valor', app_key: '' });
	expect(r.status).toBe(200);
	expect(mockGravados[0].repl).toMatchObject({ CLIENTSECRET: 'outro-valor', TOKEN: '', VALIDADE: null, id: 3 });
	['APPKEY', 'CLIENTID', 'CERTIFICADO_CIFRADO', 'CERTIFICADO_CRT', 'CERTIFICADO_KEY'].forEach((k) => expect(mockGravados[0].repl).not.toHaveProperty(k));
	const log = JSON.stringify(auditoria.registrar.mock.calls[0][1]);
	expect(log).toMatch(/alterado/);
	expect(log).not.toMatch(/outro-valor|segredo/);
});
test('sem mudar credencial nem escopo, o token do desktop fica', async () => {
	await chamar('salvar', { ativo: 'N' });
	expect(mockGravados[0].repl).not.toHaveProperty('TOKEN');
});
test('certificado é conferido e gravado cifrado, preso à empresa', async () => {
	const r = await chamar('salvar', { certificado_crt: Buffer.from(par.crt).toString('base64'), certificado_key: Buffer.from(par.key).toString('base64') });
	expect(r.status).toBe(200);
	const g = mockGravados[0].repl;
	expect(g).toMatchObject({ CERTIFICADO_TITULAR: 'EMPRESA TESTE LTDA', CERTIFICADO_DOCUMENTO: '11222333000181' });
	expect(g.CERTIFICADO_CHAVE_CIFRADA).not.toMatch(/PRIVATE KEY/);
	expect(cofre.decifrar(bbpay.CAMPO_KEY, 1, g.CERTIFICADO_CHAVE_CIFRADA)).toMatch(/PRIVATE KEY/);
	expect(() => cofre.decifrar(bbpay.CAMPO_KEY, 2, g.CERTIFICADO_CHAVE_CIFRADA)).toThrow();
	const outro = certificado('OUTRA:11222333000181');
	expect((await chamar('salvar', { certificado_crt: par.crt, certificado_key: outro.key })).corpo.message).toMatch(/não é a deste certificado/);
	expect((await chamar('salvar', { certificado_crt: par.crt })).corpo.message).toMatch(/os dois arquivos juntos/);
});
test('ligar sem nada, http, escopo inventado e carta de outra empresa são recusados', async () => {
	mockLinha = null;
	const vazio = await chamar('salvar', { ativo: 'S' });
	expect(vazio.status).toBe(422);
	expect(vazio.corpo.campos).toHaveLength(7);
	const r = await chamar('salvar', { url: 'http://api.teste', escopos: ['checkout.qualquer'], carta: 8 });
	expect(r.corpo.message).toMatch(/https:\/\/.*checkout\.qualquer.*modelo 8 não encontrado/s);
	expect(mockGravados).toHaveLength(0);
});
test('base sem as colunas novas não grava', async () => {
	mockEstrutura = false;
	expect(await chamar('salvar', { ativo: 'N' })).toMatchObject({ status: 409 });
	expect((await chamar('obter')).corpo.aviso).toMatch(/4\.4\.9\.4/);
});
test('teste de conexão: credencial gravada só vai para o endereço gravado', async () => {
	mockTestar.mockResolvedValue(true);
	expect((await chamar('testar')).corpo).toEqual({ ok: true });
	expect((await chamar('testar', { url_token: 'https://outro.teste' })).corpo.motivo).toMatch(/URL do token mudou/);
	expect(mockTestar).toHaveBeenCalledTimes(1);
	mockTestar.mockRejectedValue(new ErroLink(502, 'recusou'));
	expect((await chamar('testar')).corpo).toEqual({ ok: false, motivo: 'recusou' });
});

describe('cartão do tipo de recebimento', () => {
	const certo = { ativo: 'S', pix: 'S', boleto: 'N', convenio: '701234', validade: '3', unidade: 'DIA', conta: 4 };
	beforeEach(() => mockRegras.push([/TIPO_CONTA AS tipo/, (r) => (r.codigo === 4 ? [{ tipo: 'B' }] : r.codigo === 1 ? [{ tipo: 'C' }] : [])]));
	test('sem o campo no corpo nada muda; desligar mantém o resto', async () => {
		expect(await campo.doCorpo({})).toMatchObject({ veio: false, problemas: [] });
		expect((await campo.doCorpo({ bbpay: { ativo: 'N' } })).valor).toEqual({ ativo: 'N' });
		await campo.gravar(5, { ativo: 'N' });
		expect(mockGravados[0].sql).toMatch(/SET BBPAY = 'N' WHERE/);
	});
	test('completo é aceito; crédito e débito do desktop não são tocados', async () => {
		const r = await campo.doCorpo({ bbpay: certo });
		expect(r.problemas).toEqual([]);
		await campo.gravar(5, r.valor);
		expect(mockGravados[0].repl).toMatchObject({ convenio: 701234, conta: 4, pix: 'S', boleto: 'N' });
		expect(mockGravados[0].sql).not.toMatch(/CREDITO|DEBITO|PARCELAS/);
	});
	test.each([[{ pix: 'N' }, /marque PIX/], [{ convenio: 'abc' }, /convênio/], [{ convenio: '99999999999' }, /convênio/], [{ validade: 0 }, /validade/], [{ conta: '' }, /informe a conta/], [{ conta: 1 }, /tipo Caixa/], [{ conta: 77 }, /não encontrada/]])('%j', async (muda, motivo) => {
		expect((await campo.doCorpo({ bbpay: { ...certo, ...muda } })).problemas.join()).toMatch(motivo);
	});
	test('itens da integração só com ela ligada em empresa liberada', async () => {
		const vale = async () => (await campo.permitido({}))('x', { bbpay: true });
		expect(await vale()).toBe(false);
		mockRegras.push([/integracao_bbpay WHERE ATIVO/, [{ e: 1 }]]);
		expect(await vale()).toBe(true);
		mockFiliais = [2];
		expect(await vale()).toBe(false);
	});
});
