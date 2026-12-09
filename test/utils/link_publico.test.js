/*
 * Rotas sem login só para o front (utils/link_publico.js), usado pela cotação pública e pelo portal do cliente:
 * chave do front em tempo constante (sem ela, 403; sem configurar, rota desligada), IP e navegador do visitante,
 * limite do corpo por rota.
 * Rodar: npx jest test/utils/link_publico
 */
const { chaveFront } = require('../../utils/link_publico');

const CHAVE = 'c'.repeat(40);
function chamar(mw, headers = {}) {
	return new Promise((ok) => {
		const req = { headers: { ...headers }, ip: '::ffff:10.0.0.9', path: '/abrir' };
		const res = { statusCode: 200, status(s) { this.statusCode = s; return this; }, json(d) { ok({ req, status: this.statusCode, corpo: d }); return this; } };
		mw(req, res, () => ok({ req, status: 'next' }));
	});
}

beforeEach(() => { process.env.LINK_PUBLICO_CHAVE_FRONT = CHAVE; });
afterAll(() => { delete process.env.LINK_PUBLICO_CHAVE_FRONT; });

test('sem a chave ou com a chave errada: 403', async () => {
	const mw = chaveFront({ rotulo: 'Teste' });
	expect((await chamar(mw)).status).toBe(403);
	expect((await chamar(mw, { 'x-chave-front': 'errada' })).status).toBe(403);
});

test('chave não configurada (ou curta): rota desligada', async () => {
	process.env.LINK_PUBLICO_CHAVE_FRONT = 'curta';
	jest.spyOn(console, 'error').mockImplementation(() => {});
	const r = await chamar(chaveFront({ rotulo: 'Teste' }), { 'x-chave-front': 'curta' });
	expect(r.status).toBe(403);
});

test('com a chave: IP e navegador do visitante (o IP vai para a auditoria)', async () => {
	const r = await chamar(chaveFront(), { 'x-chave-front': CHAVE, 'x-ip-visitante': '203.0.113.7', 'x-navegador-visitante': 'Navegador\u0000X' });
	expect(r.status).toBe('next');
	expect(r.req.ipVisitante).toBe('203.0.113.7');
	expect(r.req.navegadorVisitante).toBe('NavegadorX');
	expect(r.req.headers['x-forwarded-for']).toBe('203.0.113.7');
});

test('IP inválido no cabeçalho: usa o da conexão', async () => {
	const r = await chamar(chaveFront(), { 'x-chave-front': CHAVE, 'x-ip-visitante': '1.2.3.4; DROP' });
	expect(r.req.ipVisitante).toBe('10.0.0.9');
});

test('corpo acima do limite da rota: 413 com a mensagem da rota', async () => {
	const mw = chaveFront({ maxCorpo: () => 100, mensagem413: (m) => `Até ${m} bytes.` });
	const r = await chamar(mw, { 'x-chave-front': CHAVE, 'content-length': '101' });
	expect(r.status).toBe(413);
	expect(r.corpo.message).toBe('Até 100 bytes.');
	expect((await chamar(mw, { 'x-chave-front': CHAVE, 'content-length': '100' })).status).toBe('next');
});
