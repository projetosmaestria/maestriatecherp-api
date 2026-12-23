/*
 * Integrações > XKEY Pagamentos (controllers/parametro/integracao_xkey_pagamentos.js) e o cartão "Link de pagamento" do tipo de
 * recebimento (utils/xkey_pagamentos_campo.js), sem banco. Rodar: npx jest test/parametro/integracao_xkey_pagamentos
 */
const mockRegras = [];
const mockGravados = [];
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async (sql, o = {}) => {
		if (/^\s*(INSERT|UPDATE)/i.test(sql)) { mockGravados.push({ sql, repl: o.replacements }); return [1]; }
		const r = mockRegras.find(([p]) => p.test(sql));
		return r ? (typeof r[1] === 'function' ? r[1](o.replacements || {}) : r[1]) : [];
	}),
}));
jest.mock('../../models/parametro/empresa', () => ({ findOne: jest.fn(async () => ({ codigo: 1 })) }));
let mockPermissoes = [];
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async (c) => mockPermissoes.includes(c)) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => n, prefixo: () => 'teste' }));
let mockFiliais = null;
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async (r, id) => mockFiliais === null || mockFiliais.includes(id)), permitidas: jest.fn(async () => mockFiliais) }));
jest.mock('../../services/financeiro/cobranca/carta', () => ({ FORMATOS_WHATSAPP: ['W'], modelos: jest.fn(async () => []), modelo: jest.fn(async (c) => ({ id: c, filial: 1, formato: 'W', descricao: 'Aviso', texto: 'Pague em »G0' })) }));
const mockTestar = jest.fn();
jest.mock('../../services/financeiro/link_pagamento', () => {
	class ErroLink extends Error { constructor(status, m) { super(m); this.status = status; } }
	return { ErroLink, gateway: { testar: (...a) => mockTestar(...a) } };
});
jest.mock('../../controllers/parametro/integracoes', () => ({ registrarAtivacao: jest.fn(async () => {}) }));

const auditoria = require('../../utils/auditoria');
const { ErroLink } = require('../../services/financeiro/link_pagamento');
const c = require('../../controllers/parametro/integracao_xkey_pagamentos');
const campo = require('../../utils/xkey_pagamentos_campo');

const LINHA = { ID: 9, EMPRESA_ID: 1, ATIVOECOMMERCE: 'S', URLECOMMERCE: 'https://gw.teste', TOKENECOMMERCE: 'segredo-token', WHITEHASH: 'segredo-hash', CARTA_COBRANCA_ID: 0 };
const quando = (p, r) => mockRegras.unshift([p, r]);
async function chamar(metodo, body = {}, id = 1) {
	const r = { status: 200 };
	const res = { status(s) { r.status = s; return this; }, json(x) { r.corpo = x; return this; } };
	await c[metodo]({ params: { id: String(id) }, body, userId: 1 }, res);
	return r;
}
beforeEach(() => {
	mockRegras.length = 0; mockGravados.length = 0; mockFiliais = null; mockTestar.mockReset(); auditoria.registrar.mockClear();
	mockPermissoes = ['1014.01', '1014.03', '1014.06'];
	quando(/SELECT \* FROM principal\.integracao_increazy/, () => [{ ...LINHA }]);
});

test('token e hash nunca voltam para a tela', async () => {
	const r = await chamar('obter');
	expect(r.corpo).toMatchObject({ ativo: 'S', url: 'https://gw.teste', acesso_configurado: true, hash_configurado: true });
	expect(JSON.stringify(r.corpo)).not.toMatch(/segredo/);
});
test('permissões: 403 sem elas, a 315 vale na transição e empresa não liberada é 404', async () => {
	mockPermissoes = [];
	for (const m of ['obter', 'salvar', 'testar']) expect((await chamar(m)).status).toBe(403);
	mockPermissoes = ['315.01'];
	expect((await chamar('obter')).status).toBe(200);
	expect((await chamar('salvar')).status).toBe(403);
	mockFiliais = [2];
	expect((await chamar('obter')).status).toBe(404);
});
test('segredos vazios são mantidos; o log não leva o valor', async () => {
	const r = await chamar('salvar', { ativo: 'S', url: 'https://novo.teste/', token: 'outro-token', hash: '' });
	expect(r.status).toBe(200);
	expect(mockGravados[0].repl).toMatchObject({ URLECOMMERCE: 'https://novo.teste', TOKENECOMMERCE: 'outro-token', id: 9 });
	expect(mockGravados[0].repl).not.toHaveProperty('WHITEHASH');
	expect(mockGravados[0].sql).not.toMatch(/PAYMENT|CONNECT/i);
	const log = JSON.stringify(auditoria.registrar.mock.calls[0][1]);
	expect(log).toMatch(/alterado/);
	expect(log).not.toMatch(/outro-token|segredo/);
});
test('ligar sem url, token e hash, http, tipo sem recebimento antecipado e atividade sem projeto são recusados', async () => {
	quando(/SELECT \* FROM principal\.integracao_increazy/, []);
	const vazio = await chamar('salvar', { ativo: 'S' });
	expect(vazio.status).toBe(422);
	expect(vazio.corpo.campos).toHaveLength(3);
	quando(/AS nome FROM/, [{ nome: 'x' }]);
	quando(/USA_PAG_REC_ANTECIPADO/, [{ antecipado: 'N', ativo: 'S' }]);
	const r = await chamar('salvar', { ativo: 'N', url: 'http://gw.teste', tipo: 3, atividade: 2 });
	expect(r.corpo.message).toMatch(/https:\/\/.*antecipado.*informe também o projeto/s);
	expect(mockGravados).toHaveLength(0);
});
test('teste de conexão: hash gravado só vai para a url gravada e não aparece no erro', async () => {
	mockTestar.mockResolvedValue({ links: 4 });
	expect((await chamar('testar')).corpo).toEqual({ ok: true, links: 4 });
	expect((await chamar('testar', { url: 'https://outro.teste' })).corpo).toMatchObject({ ok: false, motivo: expect.stringMatching(/A URL mudou/) });
	expect(mockTestar).toHaveBeenCalledTimes(1);
	mockTestar.mockRejectedValue(new ErroLink(502, 'falhou com segredo-hash'));
	expect((await chamar('testar')).corpo.motivo).toBe('falhou com ***');
});

describe('cartão do tipo de recebimento', () => {
	const base = { ativo: 'S', pix: 'S', credito: 'S', parcelas: '6', validade: '3', unidade: 'DIA', conta_cartao: 1, conta_pix: 2 };
	beforeEach(() => quando(/TIPO_CONTA AS tipo/, (r) => (r.codigo === 9 ? [] : [{ tipo: r.codigo === 8 ? 'C' : 'B' }])));
	test('sem o objeto no corpo, nada muda; desligar mantém as formas', async () => {
		expect(await campo.doCorpo({})).toMatchObject({ veio: false });
		const { valor } = await campo.doCorpo({ link_pagamento: { ativo: 'N' } });
		await campo.gravar(5, valor);
		expect(mockGravados[0].sql).toMatch(/SET INCREAZY = 'N' WHERE/);
	});
	test('válido e gravado', async () => {
		const r = await campo.doCorpo({ link_pagamento: base });
		expect(r.problemas).toEqual([]);
		expect(r.valor).toEqual({ ativo: 'S', pix: 'S', boleto: 'N', debito: 'N', credito: 'S', parcelas: 6, validade: 3, unidade: 'DIA', conta_cartao: 1, conta_pix: 2 });
		await campo.gravar(5, r.valor);
		expect(mockGravados[0].repl).toMatchObject({ codigo: 5, parcelas: 6, conta_pix: 2 });
	});
	test.each([
		[{ pix: 'N', credito: 'N' }, /ao menos uma forma/], [{ validade: '0' }, /validade/], [{ validade: '1.5' }, /validade/], [{ parcelas: '' }, /parcelas/],
		[{ conta_pix: '' }, /informe a conta que recebe o PIX/], [{ conta_cartao: 9 }, /conta 9 não encontrada/], [{ conta_cartao: 8 }, /não pode ser uma conta de cartão/],
	])('recusa %j', async (muda, msg) => {
		expect((await campo.doCorpo({ link_pagamento: { ...base, ...muda } })).problemas.join()).toMatch(msg);
	});
	test('só débito: uma parcela e sem conta de PIX', async () => {
		const r = await campo.doCorpo({ link_pagamento: { ...base, pix: 'N', credito: 'N', debito: 'S', parcelas: '', conta_pix: '' } });
		expect(r.problemas).toEqual([]);
		expect(r.valor).toMatchObject({ parcelas: 1, conta_pix: null });
	});
	test('só aparece com a integração ligada numa empresa liberada', async () => {
		quando(/SELECT DISTINCT EMPRESA_ID/, [{ e: 1 }]);
		expect(await campo.integracaoAtiva({})).toBe(true);
		mockFiliais = [2];
		const p = await campo.permitido({});
		expect([p('a', { xkeyPagamentos: true }), p('b', {})]).toEqual([false, true]);
	});
});
