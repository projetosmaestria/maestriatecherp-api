/*
 * Anexos e e-mails do orçamento/pedido de compra (controllers/compra/orcamento_compra_anexos.js e
 * services/compras/orcamento_compra_email.js), sem banco e sem servidor de e-mail.
 */
const estado = {};
const consulta = async (sql, opcoes = {}) => {
	const repl = opcoes.replacements || {};
	if (/^\s*(UPDATE|INSERT|DELETE)/i.test(sql)) { estado.gravacoes.push({ sql, repl }); return [500, 1]; }
	const r = estado.regras.find(([p]) => p.test(sql));
	return r ? (typeof r[1] === 'function' ? r[1](repl) : r[1]) : [];
};
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn((...a) => consulta(...a)), transaction: jest.fn(async (f) => f({})), escape: (v) => `'${v}'`, define: () => ({}) }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'dp', banco: (s) => `dp_${s}`, config: () => '0', porEmpresa: (criar) => () => criar(), multiEmpresa: () => false }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => ''), permitidas: jest.fn(async () => null) }));
const mockEnviar = jest.fn(async () => ({}));
const mockTransporte = jest.fn(() => ({ sendMail: mockEnviar }));
jest.mock('nodemailer', () => ({ createTransport: (...a) => mockTransporte(...a) }));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const regras = require('../../controllers/compra/orcamento_compra_regras');
const correio = require('../../services/compras/orcamento_compra_email');
const ctrl = require('../../controllers/compra/orcamento_compra_anexos');

const PDF = Buffer.from('%PDF-1.4 teste').toString('base64');
const EMPRESA = { email: 'compras@empresa.com', empresa: 'Exemplo', host_orc: 'smtp.orc', porta_orc: 587, host_nfe: 'smtp.nfe', porta_nfe: 25 };
const CAB = {
	codigo: 15, filial: 1, situacao: 'EA', compra_automatica: 'N', contato: 'Bia', total: 100, previsao: '2026-12-30', fornecedor: 'Aço Forte',
	fornecedor_email: 'vendas@aco.com; vendas@aco.com', fornecedor_email_auto: 'auto@aco.com', comprador: 'Ana', comprador_email: 'ana@empresa.com',
	avisa: 'S', avisa_aprovar: 'S', avisa_finalizar: 'S',
};
const ANEXOS = [{ id: 3, descricao: 'Desenho', tipo: '.PDF', tamanho: 10, data_cadastro: '2026-12-01', arquivo: Buffer.from('%PDF-1.4') }];

function preparar({ situacao = 'EA', data_pedido = null, cab = {}, empresa = {} } = {}) {
	estado.gravacoes = [];
	estado.regras = [
		[/COMPRA_AUTOMATICA compra_automatica/, [{ ...CAB, situacao, ...cab }]],
		[/CONVERT\(c\.OBSERVACOES/, [{ codigo: 15, situacao, data_pedido }]],
		[/HOST_EMAIL_ORCAMENTO/, [{ ...EMPRESA, ...empresa }]],
		[/COUNT\(\*\)/, [{ n: 0 }]],
		[/a\.ARQUIVO arquivo/, (r) => ANEXOS.filter((a) => r.ids.includes(a.id))],
		[/LENGTH\(a\.ARQUIVO\)/, ANEXOS],
		[/pro_comp/, [{ descricao: 'Barra <b>', produto: 1, unidade: 'UN', quantidade: 2, unitario: 50, desconto: 0 }]],
	];
}
const pedir = async (fn, { body = {}, params = {}, query = {} } = {}) => {
	const res = { statusCode: 200, cab: {}, status(c) { this.statusCode = c; return this; }, json(c) { this.corpo = c; return this; }, setHeader(k, v) { this.cab[k] = v; }, end(x) { this.fim = x; } };
	await fn({ userId: 3, params: { id: '15', ...params }, body, query }, res);
	return res;
};
const envio = (extra = {}) => ({ para: 'a@b.com', mensagem: 'Segue.', pdf: { nome: 'orcamento-de-compra-15', conteudo: PDF }, ...extra });

beforeEach(() => {
	jest.spyOn(helper, 'verificarPermissao').mockResolvedValue(true);
	jest.spyOn(regras, 'visibilidade').mockResolvedValue('');
	jest.spyOn(console, 'error').mockImplementation(() => {});
	mockEnviar.mockReset().mockResolvedValue({});
	mockTransporte.mockClear();
	auditoria.registrar.mockReset().mockResolvedValue();
	preparar();
});
afterEach(() => jest.restoreAllMocks());

describe('permissões do desktop', () => {
	const casos = [
		['EA', 'listar', '027.01'], ['EA', 'abrir', '027.01'], ['EA', 'incluir', '027.03'], ['EA', 'remover', '027.03'], ['EA', 'dadosEmail', '027.06'], ['EA', 'enviarEmail', '027.06'],
		['AI', 'listar', '028.01'], ['AI', 'abrir', '028.01'], ['AI', 'incluir', '028.14'], ['AI', 'remover', '028.14'], ['AI', 'dadosEmail', '028.04'], ['AI', 'enviarEmail', '028.04'],
	];
	test.each(casos)('%s %s exige %s', async (situacao, acao, codigo) => {
		preparar({ situacao });
		helper.verificarPermissao.mockImplementation(async (c) => c !== codigo);
		const r = await pedir(ctrl[acao], { body: envio({ arquivos: [{ nome: 'a.pdf', conteudo: PDF }] }), params: { anexo: 3 } });
		expect(r.statusCode).toBe(403);
		expect(r.corpo.message).toContain(codigo);
		expect(estado.gravacoes).toHaveLength(0);
		expect(mockEnviar).not.toHaveBeenCalled();
	});
	test('registro de empresa não liberada: 404 em todas', async () => {
		estado.regras = estado.regras.filter(([p]) => !p.test('CONVERT(c.OBSERVACOES'));
		for (const f of ['listar', 'incluir', 'abrir', 'remover', 'dadosEmail', 'enviarEmail']) expect((await pedir(ctrl[f])).statusCode).toBe(404);
	});
});

describe('anexos', () => {
	test('inclui em anexo_pedido_compra e registra no histórico', async () => {
		const r = await pedir(ctrl.incluir, { body: { arquivos: [{ nome: 'proposta.pdf', conteudo: PDF }] } });
		expect(r.statusCode).toBe(201);
		expect(estado.gravacoes[1].sql).toContain('dp_principal.anexo_pedido_compra');
		expect(estado.gravacoes[1].repl).toEqual({ pedido: 15, anexo: 500 });
		expect(auditoria.registrar.mock.calls[0][1]).toMatchObject({ tabela: 'cad_comp', registroId: 15 });
	});
	test('cancelado não recebe anexo; tipo não aceito é recusado', async () => {
		expect((await pedir(ctrl.incluir, { body: { arquivos: [{ nome: 'x.exe', conteudo: 'AAAA' }] } })).statusCode).toBe(422);
		preparar({ situacao: 'CA' });
		expect((await pedir(ctrl.incluir, { body: { arquivos: [{ nome: 'a.pdf', conteudo: PDF }] } })).statusCode).toBe(409);
		expect(estado.gravacoes).toHaveLength(0);
	});
	test('remover só apaga o arquivo sem outro uso', async () => {
		await pedir(ctrl.remover, { params: { anexo: 3 } });
		expect(estado.gravacoes).toHaveLength(2);
		estado.gravacoes = [];
		estado.regras.unshift([/COUNT\(\*\)/, [{ n: 1 }]]);
		await pedir(ctrl.remover, { params: { anexo: 3 } });
		expect(estado.gravacoes).toHaveLength(1);
		expect((await pedir(ctrl.remover, { params: { anexo: 9 } })).statusCode).toBe(404);
	});
});

describe('e-mail ao fornecedor', () => {
	test('sugere o e-mail do cadastro sem repetir e a conta de orçamentos', async () => {
		const { corpo } = await pedir(ctrl.dadosEmail);
		expect(corpo).toMatchObject({ para: 'vendas@aco.com', responder_para: 'ana@empresa.com', assunto: 'Orçamento de compra nº 15 - Exemplo', sem_conta: '' });
		expect(corpo.conta.rotulo).toMatch(/orçamentos/);
		expect(corpo.mensagem).toMatch(/^Olá, Bia!/);
	});
	test('compra automática usa o e-mail próprio', async () => {
		preparar({ cab: { compra_automatica: 'S' } });
		expect((await pedir(ctrl.dadosEmail)).corpo.para).toBe('auto@aco.com');
	});
	test('sem a conta de orçamentos usa a de notas; sem nenhuma, 422', async () => {
		preparar({ empresa: { host_orc: '' } });
		expect((await pedir(ctrl.dadosEmail)).corpo.conta.rotulo).toMatch(/notas/);
		preparar({ empresa: { host_orc: '', host_nfe: '' } });
		expect((await pedir(ctrl.dadosEmail)).corpo.sem_conta).toMatch(/Parâmetros > Empresas/);
		expect((await pedir(ctrl.enviarEmail, { body: envio() })).statusCode).toBe(422);
	});
	test('envia PDF e anexo escolhido, responde ao comprador e registra', async () => {
		const r = await pedir(ctrl.enviarEmail, { body: envio({ cc: 'c@d.com, A@b.com', anexos: [3] }) });
		expect(r.statusCode).toBe(200);
		const m = mockEnviar.mock.calls[0][0];
		expect(m).toMatchObject({ to: 'a@b.com', cc: 'c@d.com', replyTo: 'ana@empresa.com' });
		expect(m.attachments.map((a) => a.filename)).toEqual(['orcamento-de-compra-15.pdf', 'Desenho.pdf']);
		expect(estado.gravacoes[0].sql).toContain('observacao_compras');
		expect(estado.gravacoes[0].repl.texto).toContain('a@b.com');
		expect(auditoria.registrar).toHaveBeenCalledTimes(1);
	});
	test('a mensagem digitada vai escapada no HTML', async () => {
		await pedir(ctrl.enviarEmail, { body: envio({ mensagem: '<script>x</script>' }) });
		expect(mockEnviar.mock.calls[0][0].html).toContain('&lt;script&gt;');
	});
	test.each([
		[{ para: '' }, /e-mail do fornecedor/], [{ para: 'abc' }, /inválido: abc/], [{ mensagem: ' ' }, /mensagem/],
		[{ pdf: { conteudo: Buffer.from('x').toString('base64') } }, /PDF/], [{ anexos: [99] }, /não existe mais/],
		[{ para: '1@a.co,2@a.co,3@a.co,4@a.co,5@a.co,6@a.co' }, /até 5 destinatários/],
	])('recusa %j', async (extra, texto) => {
		const r = await pedir(ctrl.enviarEmail, { body: envio(extra) });
		expect(r.statusCode).toBe(422);
		expect(r.corpo.message).toMatch(texto);
		expect(mockEnviar).not.toHaveBeenCalled();
	});
	test('acima do limite do e-mail: 422', async () => {
		const grande = Buffer.concat([Buffer.from('%PDF'), Buffer.alloc(correio.MAX_ANEXOS)]).toString('base64');
		expect((await pedir(ctrl.enviarEmail, { body: envio({ pdf: { conteudo: grande } }) })).statusCode).toBe(422);
	});
	test('servidor recusou: 502 e nada registrado', async () => {
		mockEnviar.mockRejectedValue(new Error('recusado'));
		const r = await pedir(ctrl.enviarEmail, { body: envio() });
		expect(r.statusCode).toBe(502);
		expect(estado.gravacoes).toHaveLength(0);
	});
	test('falha ao registrar depois do envio não vira erro de envio', async () => {
		auditoria.registrar.mockRejectedValue(new Error('banco'));
		const r = await pedir(ctrl.enviarEmail, { body: envio() });
		expect(r.statusCode).toBe(200);
		expect(r.corpo.message).toMatch(/não pôde ser registrado/);
	});
});

describe('e-mail ao comprador', () => {
	test.each([
		['aprovado', {}, true], ['aprovado', { avisa_aprovar: 'N' }, false], ['finalizado', {}, true], ['finalizado', { avisa_finalizar: 'N' }, false],
		['reprovado', { avisa_aprovar: 'N', avisa_finalizar: 'N' }, true], ['cancelado', {}, true],
		['aprovado', { avisa: 'N' }, false], ['cancelado', { avisa: 'N' }, false], ['reprovado', { comprador_email: '' }, false],
	])('%s com %j: envia = %s', async (evento, cab, sai) => {
		preparar({ cab });
		expect(await correio.avisarComprador(15, evento, { quem: 'Ana', motivo: 'Preço' })).toBe(sai ? 'ana@empresa.com' : '');
		expect(mockEnviar).toHaveBeenCalledTimes(sai ? 1 : 0);
		if (sai) expect(mockEnviar.mock.calls[0][0].html).toContain('Barra &lt;b&gt;');
	});
	test('falha no servidor não lança', async () => {
		mockEnviar.mockRejectedValue(new Error('fora do ar'));
		await expect(correio.avisarComprador(15, 'cancelado')).resolves.toBe('');
	});
});

describe('mensagem sugerida do pedido', () => {
	const { mensagemPadrao } = jest.requireActual('../../services/compras/orcamento_compra_email');
	const pedido = { codigo: 9, fornecedor: 'Fornecedor Exemplo', previsao: '2026-12-27' };

	test('cita a previsão de entrega que ainda não venceu', () => {
		expect(mensagemPadrao({ ...pedido, previsao_vencida: 0 }, true, 'Empresa')).toContain('A entrega está prevista para 27/12/2026.');
	});

	test('não cita a previsão vencida', () => {
		expect(mensagemPadrao({ ...pedido, previsao_vencida: 1 }, true, 'Empresa')).not.toContain('prevista');
	});
});
