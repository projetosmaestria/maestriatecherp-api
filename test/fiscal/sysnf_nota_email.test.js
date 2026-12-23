/*
 * NF-e, NFC-e e NFS-e por e-mail (services/fiscal/sysnf/nota_email.js), sem banco, sem rede e sem servidor de e-mail.
 * Rodar: npx jest test/fiscal/sysnf_nota_email
 */
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste' }));
const mockDb = {};
jest.mock('../../services/fiscal/sysnf/banco', () => ({
	consultar: jest.fn(async (sql, repl) => {
		if (/FROM teste_publico\.cad_clie/.test(sql)) return mockDb.cliente ? [mockDb.cliente] : [];
		if (/FROM teste_publico\.cad_forn/.test(sql)) return mockDb.fornecedores[repl.c] ? [mockDb.fornecedores[repl.c]] : [];
		if (/dados_cliente_nfce/.test(sql)) return mockDb.venda ? [mockDb.venda] : [];
		if (/FROM teste_principal\.empresas E/.test(sql)) return [mockDb.param];
		if (/DATE_FORMAT\(DATA_ENVIO_EMAIL_NF/.test(sql)) return [{ d: mockDb.envio }];
		throw new Error(`consulta não prevista: ${sql.slice(0, 80)}`);
	}),
	executar: jest.fn(async () => 1),
}));
jest.mock('../../services/fiscal/sysnf/parametros', () => ({ ler: jest.fn(async () => ({ emite: () => mockDb.sysnf })) }));
jest.mock('../../services/fiscal/sysnf/cte', () => ({}));
jest.mock('../../services/fiscal/sysnf/cte_xml', () => ({}));
jest.mock('../../services/fiscal/sysnf/nota_xml', () => ({
	SITUACOES: { N: 'não transmitida' }, lerNota: jest.fn(async () => mockDb.nota), lerGuardado: jest.fn(async () => mockDb.xml),
	analisar: jest.fn(() => mockDb.analise), daNota: jest.fn((a) => a.daNota !== false), serve: jest.fn((a) => a.serve !== false),
}));
const mockPdf = jest.fn();
jest.mock('../../services/fiscal/sysnf/nfe', () => ({ nfe: { pdf: (...a) => mockPdf('nfe', ...a) }, nfce: { pdf: (...a) => mockPdf('nfce', ...a) } }));
jest.mock('../../services/fiscal/sysnf/nfse', () => ({ danfse: (...a) => mockPdf('nfse', ...a) }));
jest.mock('../../controllers/financeiro/faturamento_acoes', () => ({ smtpDaEmpresa: jest.fn(async () => mockDb.smtp) }));

const b = require('../../services/fiscal/sysnf/banco');
const { previa, enviar, assunto } = require('../../services/fiscal/sysnf/nota_email');

const CHAVE = '41261211222333000181550010000000151000003210';
let mandar;
const nota = (extra = {}) => { mockDb.nota = { tipo: 'nfe', nome: 'NF-e', situacao: 'A', chave: CHAVE, codigo: 10, filial: 1, serie: '1', numero: 15, cli_for: 'C', codigo_cli_for: 7, transportadora: 0, ...extra }; };
const mandado = () => mandar.mock.calls[0][1];
beforeEach(() => {
	jest.clearAllMocks();
	jest.spyOn(console, 'error').mockImplementation(() => {});
	mandar = jest.fn(async () => ({}));
	mockPdf.mockImplementation(async (t) => ({ nome: `${t}.pdf`, buffer: Buffer.from('%PDF') }));
	Object.assign(mockDb, {
		cliente: { nome: 'Cliente Exemplo', email: 'contato@cliente.com.br', fiscal: 'fiscal@cliente.com.br' }, venda: null, envio: '', sysnf: true, xml: '<xml/>', analise: {},
		fornecedores: { 9: { nome: 'Transportes Exemplo', email: 'notas@transportes.com.br' } },
		param: { fantasia: 'Loja Exemplo', gerar_pdf: 'S', titulo_opcao: 'CHAVE', titulo_texto: '' },
		smtp: { transporte: { host: 'x' }, de: { name: 'Loja', address: 'notas@loja.com.br' } },
	});
	nota();
});
afterEach(() => console.error.mockRestore());

describe('prévia', () => {
	test('NF-e: cliente e transportadora, com o envio anterior', async () => {
		nota({ transportadora: 9 }); mockDb.envio = '2026-12-10';
		expect(await previa(10)).toMatchObject({ pode: true, documento: 'NF-e', para: 'fiscal@cliente.com.br; notas@transportes.com.br', envio_anterior: '2026-12-10', pdf: 'DANFE', remetente: 'notas@loja.com.br' });
	});
	test('sem e-mail fiscal usa o do cadastro; fornecedor usa o dele', async () => {
		mockDb.cliente.fiscal = '';
		expect((await previa(10)).destinatarios[0]).toMatchObject({ papel: 'Cliente', emails: ['contato@cliente.com.br'], origem: expect.stringMatching(/sem e-mail fiscal/) });
		nota({ cli_for: 'F', codigo_cli_for: 9 });
		expect((await previa(10)).destinatarios[0]).toMatchObject({ papel: 'Fornecedor', emails: ['notas@transportes.com.br'] });
	});
	test('NFC-e: o e-mail informado na venda vem antes, e não vai para a transportadora', async () => {
		nota({ tipo: 'nfce', nome: 'NFC-e', transportadora: 9 }); mockDb.venda = { nome: 'Consumidor', email: 'consumidor@exemplo.com.br' };
		expect(await previa(10)).toMatchObject({ para: 'consumidor@exemplo.com.br', pdf: 'DANFCE' });
	});
	test('sem SysNF ou com "Anexar o PDF" desligado vai só o XML', async () => {
		mockDb.sysnf = false; expect((await previa(10)).pdf).toBe('');
		mockDb.sysnf = true; mockDb.param.gerar_pdf = 'N'; expect((await previa(10)).pdf).toBe('');
	});
	test.each([
		['terceiros', { terceiros: true }, /terceiros/], ['cancelada', { cancelada: true }, /cancelada/], ['não autorizada', { situacao: 'N' }, /não transmitida/], ['com erro', { comErro: true }, /erro/],
	])('impede: %s', async (_, extra, texto) => {
		nota(extra);
		const p = await previa(10);
		expect(p.pode).toBe(false);
		expect(p.impedimentos[0]).toMatch(texto);
	});
	test('impede sem XML, com o de outra nota, sem protocolo e sem conta de e-mail', async () => {
		mockDb.xml = ''; expect((await previa(10)).impedimentos[0]).toMatch(/Recuperar XML/);
		mockDb.xml = '<xml/>'; mockDb.analise = { daNota: false }; expect((await previa(10)).impedimentos[0]).toMatch(/não está guardado/);
		mockDb.analise = { serve: false }; expect((await previa(10)).impedimentos[0]).toMatch(/sem o protocolo/);
		mockDb.analise = null; expect((await previa(10)).impedimentos[0]).toMatch(/não é de uma NF-e válida/);
		mockDb.analise = {}; mockDb.smtp = { erro: 'x' }; expect((await previa(10)).impedimentos[0]).toMatch(/conta de e-mail/);
	});
});

describe('envio', () => {
	test.each([['nfe', 'NF-e', 'DATA_ENVIO_EMAIL_NFE', `${CHAVE}-nfe.xml`], ['nfce', 'NFC-e', 'DATA_ENVIO_EMAIL_NFE', `${CHAVE}-nfe.xml`], ['nfse', 'NFS-e', 'DATA_ENVIO_EMAIL_NFSE', `${CHAVE}-nfse.xml`]])('%s: XML e PDF, e grava a data', async (tipo, nome, coluna, arquivo) => {
		nota({ tipo, nome });
		const r = await enviar(10, { para: 'a@b.com.br; c@d.com.br', mensagem: 'Olá <b>' }, { transportar: mandar });
		expect(r).toMatchObject({ enviado_para: ['a@b.com.br', 'c@d.com.br'], pdf: true, aviso: '' });
		expect(mandado().attachments.map((a) => a.filename)).toEqual([arquivo, `${tipo}.pdf`]);
		expect(mandado()).toMatchObject({ to: 'a@b.com.br, c@d.com.br', subject: `${nome} ${CHAVE}` });
		expect(mandado().html).toContain('Olá &lt;b&gt;');
		expect(b.executar.mock.calls[0][0]).toContain(`SET ${coluna} = :d`);
	});
	test('PDF que falha vira aviso e o XML vai assim mesmo', async () => {
		mockPdf.mockRejectedValue(new Error('SysNF fora do ar'));
		const r = await enviar(10, { para: 'a@b.com.br' }, { transportar: mandar });
		expect(r).toMatchObject({ pdf: false, aviso: expect.stringMatching(/DANFE não foi anexado/) });
		expect(mandado().attachments).toHaveLength(1);
	});
	test('NFS-e de outro padrão, não reconhecida, vai com o XML guardado', async () => {
		nota({ tipo: 'nfse', nome: 'NFS-e' }); mockDb.analise = null;
		expect((await enviar(10, { para: 'a@b.com.br' }, { transportar: mandar })).pdf).toBe(true);
	});
	test('homologação vai avisada no texto', async () => {
		nota({ homologacao: true });
		await enviar(10, { para: 'a@b.com.br' }, { transportar: mandar });
		expect(mandado().html).toContain('sem valor fiscal');
	});
	test('dados inválidos e nota que não pode: 422 e nada é enviado', async () => {
		await expect(enviar(10, { para: '' }, { transportar: mandar })).rejects.toMatchObject({ status: 422 });
		await expect(enviar(10, { para: 'errado' }, { transportar: mandar })).rejects.toMatchObject({ status: 422 });
		await expect(enviar(10, { para: Array.from({ length: 11 }, (_, i) => `a${i}@b.com`).join(';') }, { transportar: mandar })).rejects.toMatchObject({ status: 422 });
		nota({ cancelada: true });
		await expect(enviar(10, { para: 'a@b.com.br' }, { transportar: mandar })).rejects.toMatchObject({ status: 422 });
		expect(mandar).not.toHaveBeenCalled();
	});
	test('servidor de e-mail recusa: 502 e a data não é gravada', async () => {
		mandar.mockRejectedValue(new Error('auth'));
		await expect(enviar(10, { para: 'a@b.com.br' }, { transportar: mandar })).rejects.toMatchObject({ status: 502 });
		expect(b.executar).not.toHaveBeenCalled();
	});
	test('data que não grava não parece falha no envio', async () => {
		b.executar.mockRejectedValueOnce(new Error('banco'));
		expect((await enviar(10, { para: 'a@b.com.br' }, { transportar: mandar })).aviso).toMatch(/data do envio/);
	});
});

test('assunto pelo parâmetro da empresa', () => {
	const n = { nome: 'NF-e', serie: '1', numero: 15, chave: CHAVE };
	expect(assunto({ tituloOpcao: 'NF' }, n)).toBe('NF-e 1-15');
	expect(assunto({ tituloOpcao: 'FANTASIA', empresa: 'Loja' }, n)).toBe('NF-e Loja');
	expect(assunto({ tituloOpcao: 'PERSONALIZADO', tituloTexto: 'Sua nota' }, n)).toBe('Sua nota');
	expect(assunto({ tituloOpcao: 'CHAVE' }, { ...n, chave: '' })).toBe('NF-e 1-15');
});
