/*
 * Recuperar o XML autorizado do CT-e (services/fiscal/sysnf/cte_xml.js), sem banco e sem rede. Os XML são fictícios e
 * assinados de verdade com um certificado gerado na hora, para exercitar a conferência da assinatura e do protocolo.
 * Rodar: npx jest test/fiscal/sysnf_cte_xml
 */
const forge = require('node-forge');
const { SignedXml } = require('xml-crypto');

jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste' }));
const mockDb = { guardado: '' };
jest.mock('../../services/fiscal/sysnf/banco', () => ({
	consultar: jest.fn(async (sql) => {
		if (/SELECT XML_CTE FROM teste_principal\.xml_cte/.test(sql)) return mockDb.guardado ? [{ XML_CTE: mockDb.guardado }] : [];
		throw new Error(`consulta não prevista: ${sql.slice(0, 80)}`);
	}),
}));
jest.mock('../../services/fiscal/sysnf/parametros', () => ({ ler: jest.fn(async () => ({ url: 'http://127.0.0.1:1', token: 'a', tokenEmitente: 'b' })) }));
jest.mock('../../services/fiscal/sysnf/cliente', () => ({ requisitar: jest.fn() }));
jest.mock('../../services/fiscal/sysnf/cte', () => ({
	SITUACOES: { N: 'não transmitido', A: 'autorizado', C: 'cancelado', P: 'pendente' },
	lerCabecalho: jest.fn(), gravarXml: jest.fn(async () => {}), xmlAscii: (x) => x, exigirConfiguracao: jest.fn(), consultarNaSefaz: jest.fn(),
	ambienteDoCte: jest.fn(async () => 'producao'),
}));

const cte = require('../../services/fiscal/sysnf/cte');
const { requisitar } = require('../../services/fiscal/sysnf/cliente');
const { recuperar, analisar, assinaturaConfere } = require('../../services/fiscal/sysnf/cte_xml');

const NS = 'http://www.portalfiscal.inf.br/cte';
const CHAVE = '41261207266363000112570010000000151000003210';
const OUTRA = '41261207266363000112570010000000161000003219';
const par = forge.pki.rsa.generateKeyPair(1024);
const cert = forge.pki.createCertificate();
cert.publicKey = par.publicKey;
cert.serialNumber = '01';
cert.validity.notBefore = new Date('2026-01-01');
cert.validity.notAfter = new Date('2036-01-01');
cert.setSubject([{ name: 'commonName', value: 'Transportes Exemplo' }]);
cert.setIssuer([{ name: 'commonName', value: 'Transportes Exemplo' }]);
cert.sign(par.privateKey, forge.md.sha256.create());

function assinado(chave = CHAVE, valor = '890.00') {
	const s = new SignedXml({ privateKey: forge.pki.privateKeyToPem(par.privateKey), publicCert: forge.pki.certificateToPem(cert) });
	s.signatureAlgorithm = 'http://www.w3.org/2000/09/xmldsig#rsa-sha1';
	s.canonicalizationAlgorithm = 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315';
	s.addReference({ xpath: "//*[local-name(.)='infCte']", digestAlgorithm: 'http://www.w3.org/2000/09/xmldsig#sha1', transforms: ['http://www.w3.org/2000/09/xmldsig#enveloped-signature', 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315'] });
	s.computeSignature(`<CTe xmlns="${NS}"><infCte Id="CTe${chave}" versao="4.00"><vPrest><vTPrest>${valor}</vTPrest></vPrest></infCte></CTe>`, { location: { reference: "//*[local-name(.)='CTe']", action: 'append' } });
	return s.getSignedXml();
}
const CTE = assinado();
const digest = analisar(CTE).digest;
const prot = (d = digest, chave = CHAVE) => `<protCTe xmlns="${NS}" versao="4.00"><infProt><tpAmb>1</tpAmb><chCTe>${chave}</chCTe><nProt>141260000000009</nProt><digVal>${d}</digVal><cStat>100</cStat></infProt></protCTe>`;
const proc = (c = CTE, p = prot()) => `<?xml version="1.0" encoding="UTF-8"?><cteProc xmlns="${NS}" versao="4.00">${c}${p}</cteProc>`;
const doSysnf = (xml) => requisitar.mockResolvedValue({ arquivo: { buffer: Buffer.from(xml) } });
const semSysnf = () => requisitar.mockRejectedValue(Object.assign(new Error('não encontrado'), { status: 404 }));
const cab = (extra = {}) => cte.lerCabecalho.mockResolvedValue({ ID_CTE: 321, FILIAL: 1, SITUACAO_CTE: 'A', CHAVE_CTE: CHAVE, PROTOCOLO_CTE: 141260000000009, DIGEST_VALUE_CTE: digest, ...extra });

beforeEach(() => {
	jest.clearAllMocks();
	jest.spyOn(console, 'error').mockImplementation(() => {});
	mockDb.guardado = '';
	cte.exigirConfiguracao.mockImplementation(() => {});
	cab(); semSysnf();
});
afterEach(() => console.error.mockRestore());

test('analisar: completo só com o protocolo da mesma chave e do mesmo digest', () => {
	expect(analisar(proc())).toMatchObject({ chave: CHAVE, protocolo: '141260000000009', completo: true });
	expect(analisar(CTE).completo).toBe(false);
	expect(analisar(proc(CTE, prot('outro=')))).toMatchObject({ completo: false });
	expect(analisar(proc(CTE, prot(digest, OUTRA)))).toMatchObject({ completo: false });
	['', null, '<nfeProc/>', '<infCte ', '{"a":1}'].forEach((x) => expect(analisar(x)).toBeNull());
});

test('assinatura: íntegra passa; conteúdo alterado, outra chave ou sem assinatura não', () => {
	expect(assinaturaConfere(proc(), CHAVE)).toBe(true);
	expect(assinaturaConfere(proc().replace('890.00', '89.00'), CHAVE)).toBe(false);
	expect(assinaturaConfere(proc(), OUTRA)).toBe(false);
	expect(assinaturaConfere(`<CTe xmlns="${NS}"><infCte Id="CTe${CHAVE}"/></CTe>`, CHAVE)).toBe(false);
});

test.each([['N', /não transmitido/], ['P', /Consultar na SEFAZ/]])('situação %s: 409, não há XML autorizado', async (s, mensagem) => {
	cab({ SITUACAO_CTE: s });
	await expect(recuperar(321)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(mensagem) });
});

test('já guardado: não grava de novo nem chama o SysNF', async () => {
	mockDb.guardado = proc();
	expect(await recuperar(321)).toMatchObject({ gravado: false, origem: 'guardado' });
	expect(cte.gravarXml).not.toHaveBeenCalled();
	expect(requisitar).not.toHaveBeenCalled();
});

test('do SysNF: guarda o XML autorizado', async () => {
	doSysnf(proc());
	expect(await recuperar(321)).toMatchObject({ gravado: true, origem: 'sysnf', protocolo: '141260000000009' });
	expect(cte.gravarXml).toHaveBeenCalledWith(null, 321, proc());
});

test('XML de outro CT-e vindo do SysNF não é guardado', async () => {
	doSysnf(proc(assinado(OUTRA), prot(digest, OUTRA)));
	await expect(recuperar(321)).rejects.toMatchObject({ status: 404, codigo: 'xml_nao_encontrado' });
	expect(cte.gravarXml).not.toHaveBeenCalled();
});

test('guardado sem protocolo: junta o da SEFAZ sem mexer no texto assinado', async () => {
	mockDb.guardado = CTE;
	cte.consultarNaSefaz.mockResolvedValue({ protocolo_xml: prot() });
	expect(await recuperar(321)).toMatchObject({ gravado: true, origem: 'sefaz' });
	const xml = cte.gravarXml.mock.calls[0][2];
	expect(xml).toContain(CTE);
	expect(assinaturaConfere(xml, CHAVE)).toBe(true);
});

test('protocolo da SEFAZ é de outro conteúdo (reassinado pelo desktop): recusa e pede o arquivo', async () => {
	mockDb.guardado = assinado(CHAVE, '900.00');
	cte.consultarNaSefaz.mockResolvedValue({ protocolo_xml: prot() });
	await expect(recuperar(321)).rejects.toMatchObject({ status: 422, codigo: 'xml_nao_encontrado' });
	expect(cte.gravarXml).not.toHaveBeenCalled();
});

test('SEFAZ não devolveu o protocolo: 503, sem gravar', async () => {
	mockDb.guardado = CTE;
	cte.consultarNaSefaz.mockRejectedValue(new Error('fora do ar'));
	await expect(recuperar(321)).rejects.toMatchObject({ status: 503, codigo: 'protocolo_indisponivel' });
});

test('empresa sem SysNF: só o arquivo resolve', async () => {
	cte.exigirConfiguracao.mockImplementation(() => { throw new Error('sem SysNF'); });
	await expect(recuperar(321)).rejects.toMatchObject({ status: 404, codigo: 'xml_nao_encontrado' });
	expect(requisitar).not.toHaveBeenCalled();
	expect(await recuperar(321, { arquivo: `\uFEFF${proc()}` })).toMatchObject({ gravado: true, origem: 'arquivo' });
	await expect(recuperar(321, { arquivo: CTE })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/sem o protocolo/) });
});

test.each([
	['não é CT-e', '<nfeProc/>', /não é o XML de um CT-e/],
	['de outro CT-e', proc(assinado(OUTRA), prot(digest, OUTRA)), /é de outro CT-e/],
	['alterado depois de assinado', proc().replace('890.00', '1.00'), /assinatura do arquivo não confere/],
])('arquivo %s: 422 arquivo_invalido', async (_, arquivo, mensagem) => {
	await expect(recuperar(321, { arquivo })).rejects.toMatchObject({ status: 422, codigo: 'arquivo_invalido', message: expect.stringMatching(mensagem) });
	expect(cte.gravarXml).not.toHaveBeenCalled();
});

test('arquivo assinado, mas com conteúdo e protocolo diferentes dos gravados no CT-e: recusado', async () => {
	const falso = assinado(CHAVE, '1.00');
	const arquivo = proc(falso, prot(analisar(falso).digest).replace('141260000000009', '141260000000999'));
	expect(analisar(arquivo).completo).toBe(true);
	await expect(recuperar(321, { arquivo })).rejects.toMatchObject({ status: 422, codigo: 'arquivo_invalido', message: expect.stringMatching(/diferentes dos gravados/) });
});
