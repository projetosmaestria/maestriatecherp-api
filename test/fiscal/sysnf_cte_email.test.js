/*
 * CT-e por e-mail (services/fiscal/sysnf/cte_email.js), sem banco, sem rede e sem servidor de e-mail.
 * Rodar: npx jest test/fiscal/sysnf_cte_email
 */
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste' }));
const mockDb = {};
jest.mock('../../services/fiscal/sysnf/banco', () => ({
	consultar: jest.fn(async (sql, repl) => {
		if (/SELECT TOMADOR_RESPONSAVEL/.test(sql)) return [mockDb.cte];
		if (/FROM teste_publico\.cad_clie/.test(sql)) return mockDb.clientes[repl.p] ? [mockDb.clientes[repl.p]] : [];
		if (/FROM teste_publico\.cad_forn/.test(sql)) return mockDb.fornecedores[repl.p] ? [mockDb.fornecedores[repl.p]] : [];
		if (/FROM teste_principal\.empresas E/.test(sql)) return [mockDb.param];
		if (/DATA_ENVIO_EMAIL_CTE/.test(sql)) return [{ d: mockDb.envio }];
		throw new Error(`consulta não prevista: ${sql.slice(0, 80)}`);
	}),
	executar: jest.fn(async () => 1),
}));
jest.mock('../../services/fiscal/sysnf/cte', () => ({
	SITUACOES: { N: 'não transmitido', A: 'autorizado', C: 'cancelado' },
	lerCabecalho: jest.fn(async () => mockDb.cab), usaSysnf: jest.fn(async () => true), ambienteDoCte: jest.fn(async () => mockDb.ambiente),
	dacte: jest.fn(async () => ({ nome: 'DACTE_15.pdf', buffer: Buffer.from('%PDF') })), brasilia: () => '2026-12-22T10:00:00',
}));
jest.mock('../../services/fiscal/sysnf/cte_xml', () => ({ lerGuardado: jest.fn(async () => '<xml/>'), analisar: jest.fn(() => mockDb.xml) }));
jest.mock('../../controllers/financeiro/faturamento_acoes', () => ({ smtpDaEmpresa: jest.fn(async () => mockDb.smtp) }));

const b = require('../../services/fiscal/sysnf/banco');
const cte = require('../../services/fiscal/sysnf/cte');
const { previa, enviar, enviarAutomatico, assunto } = require('../../services/fiscal/sysnf/cte_email');

const CHAVE = '41261207266363000112570010000000151000003210';
let mandar;
beforeEach(() => {
	jest.clearAllMocks();
	jest.spyOn(console, 'error').mockImplementation(() => {});
	mandar = jest.fn(async () => {});
	Object.assign(mockDb, {
		cab: { ID_CTE: 321, FILIAL: 1, NUMERO_CTE: 15, SERIE_NUM: '1', SITUACAO_CTE: 'A', CHAVE_CTE: CHAVE, CANCELADA: 'N' },
		cte: { TOMADOR_RESPONSAVEL: '0', LIG_ID_TOMADOR: 0, ID_REMETENTE: 7, ID_EXPEDIDOR: 5, ID_RECEBEDOR: 6, ID_DESTINATARIO_CLIENTE: 9 },
		clientes: { 7: { nome: 'Elétrica Exemplo', fiscal: 'fiscal@eletrica.exemplo', email: 'contato@eletrica.exemplo' }, 9: { nome: 'Destino', fiscal: '', email: 'destino@exemplo.com' } },
		fornecedores: { 5: { nome: 'Expedidor', fiscal: 'exp@exemplo.com', email: 'exp@exemplo.com' } },
		param: { email: 'empresa@exemplo.com', fantasia: 'Transportes Exemplo', gerar_pdf: 'S', cte_enviar: 'S', nfe_enviar: 'N', copia_emitente: 'N', copia_transportadora: 'N', titulo_opcao: 'CHAVE', titulo_texto: '' },
		envio: '', ambiente: 'producao', xml: { chave: CHAVE, completo: true }, smtp: { transporte: { host: 'x' }, de: { name: 'Exemplo', address: 'nfe@exemplo.com' } },
	});
});
afterEach(() => console.error.mockRestore());

test('prévia: e-mail fiscal do tomador; sem ele, o do cadastro', async () => {
	expect(await previa(321)).toMatchObject({ pode: true, para: 'fiscal@eletrica.exemplo', do_cadastro_fiscal: true, tomador: 'Elétrica Exemplo', dacte: true, envio_anterior: '', remetente: 'nfe@exemplo.com' });
	mockDb.cte.TOMADOR_RESPONSAVEL = '3'; mockDb.envio = '2026-12-20';
	expect(await previa(321)).toMatchObject({ para: 'destino@exemplo.com', do_cadastro_fiscal: false, envio_anterior: '2026-12-20' });
	mockDb.cte.TOMADOR_RESPONSAVEL = '1'; // expedidor é fornecedor
	expect(await previa(321)).toMatchObject({ para: 'exp@exemplo.com' });
	mockDb.cte.LIG_ID_TOMADOR = 9; // o tomador gravado vale antes do papel
	expect(await previa(321)).toMatchObject({ tomador: 'Destino' });
});

test('prévia: impedimentos de situação, XML e conta de e-mail', async () => {
	mockDb.smtp = { erro: 'x' };
	mockDb.xml = { chave: CHAVE, completo: false };
	const p = await previa(321);
	expect(p.pode).toBe(false);
	expect(p.impedimentos.join(' ')).toMatch(/sem o protocolo.*Parâmetros > Empresas/);
	mockDb.cab.SITUACAO_CTE = 'C';
	expect((await previa(321)).impedimentos[0]).toMatch(/cancelado/);
});

test('envia XML e DACTE, com a mensagem escapada, e grava a data', async () => {
	const r = await enviar(321, { para: 'a@exemplo.com; b@exemplo.com', mensagem: '<b>Oi</b>' }, { transportar: mandar });
	expect(r).toEqual({ enviado_para: ['a@exemplo.com', 'b@exemplo.com'], data_envio: '2026-12-22', dacte: true, aviso: '', assunto: `CT-e ${CHAVE}` });
	const m = mandar.mock.calls[0][1];
	expect(m.to).toBe('a@exemplo.com, b@exemplo.com');
	expect(m.attachments.map((x) => x.filename)).toEqual([`${CHAVE}-cte.xml`, 'DACTE_15.pdf']);
	expect(m.html).toContain('&lt;b&gt;Oi&lt;/b&gt;');
	expect(m.html).not.toMatch(/homologação/);
	expect(b.executar).toHaveBeenCalledWith(expect.stringMatching(/DATA_ENVIO_EMAIL_CTE = :d/), { d: '2026-12-22', c: 321 });
});

test('homologação avisa que não tem valor fiscal; sem PDF vai só o XML; DACTE com falha vira aviso', async () => {
	mockDb.ambiente = 'homologacao';
	cte.dacte.mockRejectedValueOnce(new Error('SysNF fora do ar'));
	const r = await enviar(321, { para: 'a@exemplo.com' }, { transportar: mandar });
	expect(r).toMatchObject({ dacte: false, aviso: expect.stringMatching(/DACTE não foi anexado: SysNF fora do ar/) });
	expect(mandar.mock.calls[0][1].html).toMatch(/sem valor fiscal/);
	mockDb.param.gerar_pdf = 'N';
	expect(await enviar(321, { para: 'a@exemplo.com' }, { transportar: mandar })).toMatchObject({ dacte: false, aviso: '' });
});

test('recusas: destinatário, situação, conta e servidor de e-mail', async () => {
	const op = { transportar: mandar };
	await expect(enviar(321, { para: '' }, op)).rejects.toMatchObject({ status: 422 });
	await expect(enviar(321, { para: 'sem-arroba' }, op)).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/sem-arroba/) });
	await expect(enviar(321, { para: Array.from({ length: 11 }, (_, i) => `a${i}@exemplo.com`).join(';') }, op)).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/no máximo 10/) });
	mandar.mockRejectedValueOnce(new Error('550 recusado'));
	await expect(enviar(321, { para: 'a@exemplo.com' }, op)).rejects.toMatchObject({ status: 502, codigo: 'email_recusado' });
	expect(b.executar).not.toHaveBeenCalled();
	mockDb.smtp = { erro: 'x' };
	await expect(enviar(321, { para: 'a@exemplo.com' }, op)).rejects.toMatchObject({ status: 422, codigo: 'sem_conta_email' });
	mockDb.cab.SITUACAO_CTE = 'N';
	await expect(enviar(321, { para: 'a@exemplo.com' }, op)).rejects.toMatchObject({ status: 409 });
});

test('data do envio não gravada: o envio continua valendo, com aviso', async () => {
	b.executar.mockRejectedValueOnce(new Error('banco'));
	expect(await enviar(321, { para: 'a@exemplo.com' }, { transportar: mandar })).toMatchObject({ enviado_para: ['a@exemplo.com'], aviso: expect.stringMatching(/data do envio não foi gravada/) });
});

describe('automático', () => {
	test('só em produção e se a empresa usa (parâmetro do CT-e ou da NF-e)', async () => {
		expect(await enviarAutomatico(321, { transportar: mandar })).toMatchObject({ enviado_para: ['fiscal@eletrica.exemplo'] });
		Object.assign(mockDb.param, { cte_enviar: 'N', nfe_enviar: 'S', copia_emitente: 'S' });
		expect(await enviarAutomatico(321, { transportar: mandar })).toMatchObject({ enviado_para: ['fiscal@eletrica.exemplo', 'empresa@exemplo.com'] });
		mockDb.ambiente = 'homologacao';
		expect(await enviarAutomatico(321, { transportar: mandar })).toBeNull();
		mockDb.ambiente = 'producao'; mockDb.param.nfe_enviar = 'N';
		expect(await enviarAutomatico(321, { transportar: mandar })).toBeNull();
		expect(mandar).toHaveBeenCalledTimes(2);
	});
	test('nunca lança: tomador sem e-mail fiscal, servidor recusou e falha inesperada', async () => {
		mandar.mockRejectedValueOnce(new Error('550'));
		expect((await enviarAutomatico(321, { transportar: mandar })).erro).toMatch(/não aceitou o envio/);
		mockDb.clientes[7].fiscal = '';
		expect((await enviarAutomatico(321, { transportar: mandar })).erro).toMatch(/Elétrica Exemplo não tem e-mail fiscal/);
		cte.lerCabecalho.mockRejectedValueOnce(new Error('segredo do banco'));
		const { erro } = await enviarAutomatico(321);
		expect(erro).toMatch(/falha inesperada/);
		expect(erro).not.toMatch(/segredo/);
	});
});

test('assunto conforme o parâmetro da empresa', () => {
	const cab = { SERIE_NUM: '1', NUMERO_CTE: 15, CHAVE_CTE: CHAVE };
	expect(assunto({ tituloOpcao: 'NF' }, cab)).toBe('CT-e 1-15');
	expect(assunto({ tituloOpcao: 'FANTASIA', empresa: 'Exemplo' }, cab)).toBe('CT-e Exemplo');
	expect(assunto({ tituloOpcao: 'PERSONALIZADO', tituloTexto: 'Seu frete' }, cab)).toBe('Seu frete');
	expect(assunto({ tituloOpcao: 'PERSONALIZADO', tituloTexto: '' }, cab)).toBe(`CT-e ${CHAVE}`);
});
