/*
 * E-mail e link online do orçamento: conta SMTP (transporte e campos que faltam), corpo do e-mail escapado, fase do
 * registro que pode ter link, link do orçamento encerrado quando vira pedido e o código cifrado para reenviar o mesmo link.
 * Sem banco. Rodar: npx jest test/vendas/orcamento_email_link
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), transaction: jest.fn() }));
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `x_${n}`, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', chave: () => 'x', porEmpresa: (f) => { const v = f(); return () => v; } }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn() }));
jest.mock('../../services/integracao/xkeychat', () => ({ ativo: jest.fn(), telefone: jest.fn() }));
jest.mock('../../services/integracao/xkeychat_fila', () => ({ enfileirar: jest.fn(), processarAgora: jest.fn() }));
jest.mock('../../controllers/vendas/pedido_venda', () => ({ interno: { LOG: {}, entidade: () => '' } }));

process.env.LINK_PUBLICO_CHAVE_FRONT = 'chave-de-teste-com-mais-de-32-caracteres-123';

const email = require('../../services/vendas/orcamento_email');
const modelo = require('../../templates/email_orcamento');
const { _interno: link } = require('../../controllers/vendas/orcamento_link');

describe('conta de e-mail', () => {
	test('porta 465 é TLS direto; 587 com TLS usa STARTTLS; 25 sem TLS não tenta criptografar', () => {
		expect(email.transporte({ host: 'smtp.x', porta: 465 })).toMatchObject({ port: 465, secure: true });
		expect(email.transporte({ host: 'smtp.x', porta: 587, tls: 'S', tlsTipo: 'utUseExplicitTLS' })).toMatchObject({ secure: false, requireTLS: true });
		expect(email.transporte({ host: 'smtp.x', porta: 25 })).toMatchObject({ secure: false, ignoreTLS: true });
	});
	test('autenticação só quando marcada', () => {
		expect(email.transporte({ host: 'h', porta: 587, autenticar: 'N', usuario: 'u', senha: 's' }).auth).toBeUndefined();
		expect(email.transporte({ host: 'h', porta: 587, autenticar: 'S', usuario: 'u', senha: 's' }).auth).toEqual({ user: 'u', pass: 's' });
	});
	test('lista o que falta (remetente, servidor, porta) e devolve a conta completa', () => {
		expect(email.montarConta({ email: '', host: '', porta: 0 }).faltando).toEqual(expect.arrayContaining(['servidor (SMTP)', 'porta']));
		const { conta } = email.montarConta({ origem: 'empresa', rotulo: 'r', email: 'vendas@exemplo.com.br', nome: 'Exemplo', host: 'smtp.x', porta: 587, formato: 'MATRICIAL' });
		expect(conta.de).toEqual({ name: 'Exemplo', address: 'vendas@exemplo.com.br' });
		expect(conta.formato).toBe('TEXTO');
	});
	test('regras do colaborador', () => {
		expect(Object.keys(email.REGRAS)).toEqual(['P', 'C', 'E']);
	});
});

describe('corpo do e-mail', () => {
	const dados = {
		empresa: { nome_fantasia: 'Exemplo <b>', email: 'e@x.com' }, documento: { tipo: 'Orçamento de venda', numero: '64' },
		cliente: { nome: 'Cliente "teste"' }, itens: [{ descricao: '<script>x</script>', quantidade: 1, unitario: 10, total: 10 }], totais: { geral: 10 },
	};
	test('escapa o texto do banco e mostra o botão do link', () => {
		const h = modelo.html(dados, { link: 'https://saxweb.exemplo/orcamento/abc' });
		expect(h).not.toContain('<script>x</script>');
		expect(h).toContain('&lt;script&gt;');
		expect(h).toContain('https://saxweb.exemplo/orcamento/abc');
	});
	test('sem link, sem botão', () => {
		expect(modelo.html(dados, {})).not.toContain('/orcamento/');
		expect(modelo.texto(dados, { link: 'https://s/orcamento/abc' })).toContain('https://s/orcamento/abc');
	});
});

describe('link online', () => {
	test('só orçamento e pedido; cancelado e reprovado não', () => {
		expect(link.faseDoRegistro({ tipo: '1', situacao: 'EA' })).toEqual({ fase: 'O' });
		expect(link.faseDoRegistro({ tipo: '2', situacao: 'AP' })).toEqual({ fase: 'P' });
		expect(link.faseDoRegistro({ tipo: '3', situacao: 'EA' }).erro).toBeTruthy();
		expect(link.faseDoRegistro({ tipo: '4', situacao: 'EA' }).erro).toBeTruthy();
		expect(link.faseDoRegistro({ tipo: '1', situacao: 'CA' }).erro).toBeTruthy();
		expect(link.faseDoRegistro({ tipo: '1', situacao: 'RE' }).erro).toBeTruthy();
	});
	test('o link do orçamento encerra quando ele vira pedido; o do pedido continua', () => {
		expect(link.linkValeParaRegistro({ fase: 'O' }, { tipo: '1', situacao: 'EA' })).toBe(true);
		expect(link.linkValeParaRegistro({ fase: 'O' }, { tipo: '1', situacao: 'AP' })).toBe(false);
		expect(link.linkValeParaRegistro({ fase: 'P' }, { tipo: '1', situacao: 'FI' })).toBe(true);
		expect(link.linkValeParaRegistro({ fase: 'P' }, { tipo: '1', situacao: 'CA' })).toBe(false);
	});
	test('o código cifrado volta igual; alterado ou com outra chave não volta', () => {
		const token = require('crypto').randomBytes(32).toString('base64url');
		const cifrado = link.cifrarToken(token);
		expect(link.decifrarToken(cifrado)).toBe(token);
		expect(link.decifrarToken(cifrado.slice(0, -2) + (cifrado.endsWith('A') ? 'BB' : 'AA'))).toBeNull();
		process.env.LINK_PUBLICO_CHAVE_FRONT = 'outra-chave-de-teste-com-mais-de-32-caracteres';
		expect(link.decifrarToken(cifrado)).toBeNull();
	});
});
