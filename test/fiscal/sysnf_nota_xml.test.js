/*
 * XML da nota: leitura e recuperação da NF-e, NFC-e e NFS-e (services/fiscal/sysnf/nota_xml.js), sem banco e sem rede. Os XML
 * são fictícios e assinados de verdade com um certificado gerado na hora, para exercitar a conferência.
 * Rodar: npx jest test/fiscal/sysnf_nota_xml
 */
const forge = require('node-forge');
const { SignedXml } = require('xml-crypto');

jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste' }));
const mockDb = {};
jest.mock('../../services/fiscal/sysnf/banco', () => ({
	consultar: jest.fn(async (sql) => {
		if (/FROM teste_principal\.cad_nf N/.test(sql)) return mockDb.nota ? [mockDb.nota] : [];
		if (/SELECT CODIGO FROM teste_principal\.xml_fatur/.test(sql)) return mockDb.linha ? [{ CODIGO: 5 }] : [];
		const m = sql.match(/SELECT (\w+) AS xml FROM teste_principal\.xml_fatur/);
		if (m) return mockDb.guardado[m[1]] ? [{ xml: mockDb.guardado[m[1]] }] : [];
		throw new Error(`consulta não prevista: ${sql.slice(0, 80)}`);
	}),
	executar: jest.fn(async () => 1),
	emTransacao: jest.fn(async (t, f) => f({})),
}));
const mockEmite = { valor: true };
jest.mock('../../services/fiscal/sysnf/parametros', () => ({ ler: jest.fn(async () => ({ url: 'http://127.0.0.1:1', emite: () => mockEmite.valor })) }));
jest.mock('../../services/fiscal/sysnf/cliente', () => ({ requisitar: jest.fn() }));
jest.mock('../../services/fiscal/sysnf/cte', () => ({}));
const mockConsulta = jest.fn();
jest.mock('../../services/fiscal/sysnf/nfe', () => ({ nfe: { consultarNaSefaz: (...a) => mockConsulta(...a) }, nfce: { consultarNaSefaz: (...a) => mockConsulta(...a) } }));

const b = require('../../services/fiscal/sysnf/banco');
const { requisitar } = require('../../services/fiscal/sysnf/cliente');
const { documentoDe, lerGuardado, lerNota, analisar, recuperar } = require('../../services/fiscal/sysnf/nota_xml');

const NS = 'http://www.portalfiscal.inf.br/nfe';
const CHAVE = '41261211222333000181550010000000151000003210';
const CHAVE65 = '41261211222333000181650010000000151000003210';
const CHAVE_NFSE = '41152002211222333000181000000000003392609090000001';
const par = forge.pki.rsa.generateKeyPair(1024);
const cert = forge.pki.createCertificate();
cert.publicKey = par.publicKey;
cert.serialNumber = '01';
cert.validity.notBefore = new Date('2026-01-01');
cert.validity.notAfter = new Date('2036-01-01');
cert.setSubject([{ name: 'commonName', value: 'Empresa Exemplo' }]);
cert.setIssuer([{ name: 'commonName', value: 'Empresa Exemplo' }]);
cert.sign(par.privateKey, forge.md.sha256.create());

function assinada(chave = CHAVE, valor = '890.00') {
	const s = new SignedXml({ privateKey: forge.pki.privateKeyToPem(par.privateKey), publicCert: forge.pki.certificateToPem(cert) });
	s.signatureAlgorithm = 'http://www.w3.org/2000/09/xmldsig#rsa-sha1';
	s.canonicalizationAlgorithm = 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315';
	s.addReference({ xpath: "//*[local-name(.)='infNFe']", digestAlgorithm: 'http://www.w3.org/2000/09/xmldsig#sha1', transforms: ['http://www.w3.org/2000/09/xmldsig#enveloped-signature', 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315'] });
	s.computeSignature(`<NFe xmlns="${NS}"><infNFe Id="NFe${chave}" versao="4.00"><dest><xNome>José Conceição</xNome></dest><vNF>${valor}</vNF></infNFe></NFe>`, { location: { reference: "//*[local-name(.)='NFe']", action: 'append' } });
	return s.getSignedXml();
}
const PROTOCOLO = '141260000000009';
const NFE = assinada();
const NFCE = assinada(CHAVE65);
const digest = analisar(NFE).digest;
const prot = (d = digest, chave = CHAVE) => `<protNFe xmlns="${NS}" versao="4.00"><infProt><tpAmb>1</tpAmb><chNFe>${chave}</chNFe><nProt>${PROTOCOLO}</nProt><digVal>${d}</digVal><cStat>100</cStat></infProt></protNFe>`;
const proc = (nota = NFE, p = prot()) => `<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="${NS}" versao="4.00">${nota}${p}</nfeProc>`;
const NFSE = `<?xml version="1.0"?><NFSe xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.01"><infNFSe Id="NFS${CHAVE_NFSE}"><nNFSe>33</nNFSe><xLocEmi>Curitiba, endereço de exemplo para completar o tamanho mínimo</xLocEmi></infNFSe></NFSe>`;
const doSysnf = (xml) => requisitar.mockResolvedValue({ arquivo: { buffer: Buffer.from(xml) } });
const falhar = (status) => requisitar.mockRejectedValue(Object.assign(new Error('falhou'), { status }));
const nota = (extra = {}) => { mockDb.nota = { CODIGO: 10, FILIAL: 1, NUMERO_NF: 15, SITUACAO_NFE: 'A', CHAVE_NFE: CHAVE, PROTOCOLO_NFE: 0, DIGEST_VALUE_NFE: digest, MODELO: '55', ORIGEM: 'P', QTD_SERVICOS: 0, ...extra }; };
const nfce = (extra = {}) => nota({ MODELO: '65', CHAVE_NFE: CHAVE65, DIGEST_VALUE_NFE: '', PROTOCOLO_NFE: PROTOCOLO, ...extra });
const nfse = (extra = {}) => nota({ MODELO: '', SITUACAO_NFE: 'N', CHAVE_NFE: '', QTD_SERVICOS: 1, SITUACAO_NFSE: 'A', COD_VERIFICACAO_NFSE: `NFS${CHAVE_NFSE}`, NUMERO_NFSE: 33, ...extra });
const gravado = () => { const c = b.executar.mock.calls[0]; return c && { sql: c[0], xml: c[1].xml }; };

beforeEach(() => {
	jest.clearAllMocks();
	jest.spyOn(console, 'error').mockImplementation(() => {});
	Object.assign(mockDb, { guardado: {}, linha: true });
	mockEmite.valor = true;
	nota(); falhar(404);
	mockConsulta.mockResolvedValue({ bruto: {} });
});
afterEach(() => console.error.mockRestore());

test('documentoDe: NF-e, NFC-e e NFS-e pela série e pelos serviços', () => {
	expect(documentoDe({ modelo: '55', situacao_nfe: 'A', chave_nfe: CHAVE })).toEqual({ tipo: 'nfe', nome: 'NF-e', situacao: 'A', chave: CHAVE });
	expect(documentoDe({ modelo: '65', situacao_nfe: 'C' })).toMatchObject({ tipo: 'nfce', situacao: 'C', chave: '' });
	expect(documentoDe({ modelo: '', servicos: 2, situacao_nfse: 'A', cod_verificacao_nfse: `NFS${CHAVE_NFSE}` })).toMatchObject({ tipo: 'nfse', chave: CHAVE_NFSE });
	expect(documentoDe({ modelo: '', servicos: 1, situacao_nfe: 'A', situacao_nfse: 'N' }).tipo).toBe('nfe');
	expect(documentoDe({ modelo: '55', servicos: 1, situacao_nfe: 'N', situacao_nfse: 'A' }).tipo).toBe('nfse');
	expect(documentoDe({ modelo: '55', situacao_nfe: 'A', chave_nfe: '0' }).chave).toBe('');
});

test('analisar: protocolo da mesma chave e do mesmo conteúdo; recusa o que não é nota e arquivo com duas', () => {
	expect(analisar(proc())).toMatchObject({ modelo: '55', chave: CHAVE, protocolo: PROTOCOLO, completo: true });
	expect(analisar(NFE).completo).toBe(false);
	expect(analisar(proc(NFE, prot('outro='))).completo).toBe(false);
	expect(analisar(proc(NFE + NFE))).toBeNull();
	expect(analisar('<html/>')).toBeNull();
	expect(analisar(NFSE)).toMatchObject({ servico: true, chave: CHAVE_NFSE, completo: true });
});

test('XML truncado conta como não guardado', async () => {
	nfse();
	mockDb.guardado.XML_NFSE = 'NFSe xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.01">';
	expect(await lerGuardado(await lerNota(10))).toBe('');
});

describe('recuperar', () => {
	test('já guardado com o protocolo: não busca nem grava', async () => {
		mockDb.guardado.XML_NFE = proc();
		expect(await recuperar(10)).toMatchObject({ gravado: false, origem: 'guardado' });
		expect(requisitar).not.toHaveBeenCalled();
	});
	test('NF-e do SysNF: grava em ASCII, na linha que já existe', async () => {
		doSysnf(proc());
		expect(await recuperar(10)).toMatchObject({ gravado: true, origem: 'sysnf', protocolo: PROTOCOLO });
		expect(requisitar.mock.calls[0][1].caminho).toBe(`/api/v1/nfe/${CHAVE}/xml`);
		expect(gravado().sql).toMatch(/UPDATE .*XML_NFE/);
		expect(gravado().xml).toContain('Jos&#233;');
		expect(analisar(gravado().xml).completo).toBe(true);
	});
	test('NF-e do SysNF sem o protocolo não serve: pede o arquivo', async () => {
		doSysnf(NFE);
		await expect(recuperar(10)).rejects.toMatchObject({ status: 404, codigo: 'xml_nao_encontrado' });
		expect(b.executar).not.toHaveBeenCalled();
	});
	test('NFC-e do SysNF sem o protocolo serve', async () => {
		nfce(); mockDb.linha = false; doSysnf(NFCE);
		const r = await recuperar(10);
		expect(r).toMatchObject({ gravado: true, origem: 'sysnf' });
		expect(r.mensagem).toMatch(/sem o protocolo/);
		expect(gravado().sql).toMatch(/INSERT INTO/);
	});
	test('NFS-e do SysNF pela chave, em XML_NFSE; sem ela, não pede arquivo', async () => {
		nfse(); doSysnf(NFSE);
		expect(await recuperar(10)).toMatchObject({ gravado: true });
		expect(requisitar.mock.calls[0][1].caminho).toBe(`/api/v1/nfse/chave/${CHAVE_NFSE}/xml`);
		expect(gravado().sql).toMatch(/XML_NFSE = /);
		falhar(404);
		await expect(recuperar(10)).rejects.toMatchObject({ status: 404, codigo: 'xml_indisponivel' });
	});
	test('SysNF fora do ar é 503, e o XML de outra nota não é guardado', async () => {
		falhar(500);
		await expect(recuperar(10)).rejects.toMatchObject({ status: 503, codigo: 'xml_nao_encontrado' });
		doSysnf(proc(assinada(CHAVE.replace(/0$/, '9')), prot(digest)));
		await expect(recuperar(10)).rejects.toMatchObject({ status: 404 });
		expect(b.executar).not.toHaveBeenCalled();
	});
	test('situação, série de terceiros e chave', async () => {
		nota({ SITUACAO_NFE: 'N' }); await expect(recuperar(10)).rejects.toMatchObject({ status: 409 });
		nota({ ORIGEM: 'T' }); await expect(recuperar(10)).rejects.toMatchObject({ status: 422 });
		nota({ CHAVE_NFE: '' }); await expect(recuperar(10)).rejects.toMatchObject({ status: 422 });
		mockDb.nota = null; await expect(recuperar(10)).rejects.toMatchObject({ status: 404 });
	});
});

describe('arquivo anexado', () => {
	const recusado = (arquivo, texto) => expect(recuperar(10, { arquivo })).rejects.toMatchObject({ status: 422, codigo: 'arquivo_invalido', message: expect.stringMatching(texto) });

	test('o autorizado é guardado (digest gravado na nota)', async () => {
		mockEmite.valor = false;
		expect(await recuperar(10, { arquivo: proc() })).toMatchObject({ gravado: true, origem: 'arquivo' });
	});
	test('sem digest: vale o protocolo gravado e, sem ele, o digest da SEFAZ', async () => {
		nota({ DIGEST_VALUE_NFE: '', PROTOCOLO_NFE: PROTOCOLO });
		expect((await recuperar(10, { arquivo: proc() })).gravado).toBe(true);
		expect(mockConsulta).not.toHaveBeenCalled();
		nota({ DIGEST_VALUE_NFE: '', SITUACAO_NFE: 'C', PROTOCOLO_NFE: '141260000000777' }); // protocolo do cancelamento
		mockConsulta.mockResolvedValue({ bruto: { sefaz: { digest_value: digest } } });
		expect((await recuperar(10, { arquivo: proc() })).gravado).toBe(true);
		mockConsulta.mockResolvedValue({ bruto: {} });
		await recusado(proc(), /Não foi possível confirmar/);
	});
	test('recusa outra nota, conteúdo alterado, sem protocolo, reassinado e o que não é XML', async () => {
		await recusado(proc(assinada(CHAVE65), prot(digest, CHAVE65)), /outra nota/);
		await recusado(proc().replace('890.00', '89.00'), /assinatura/);
		await recusado(NFE, /sem o protocolo/);
		const outra = assinada(CHAVE, '10.00');
		await recusado(proc(outra, prot(analisar(outra).digest)), /conteúdo é diferente/);
		await recusado('texto qualquer', /não é o XML/);
		await recusado(NFSE, /não é o XML/);
		expect(b.executar).not.toHaveBeenCalled();
	});
	test('NFC-e sem o protocolo só com o digest confirmado', async () => {
		nfce();
		await recusado(NFCE, /Não foi possível confirmar/);
		mockConsulta.mockResolvedValue({ bruto: { sefaz: { digest_value: analisar(NFCE).digest } } });
		expect((await recuperar(10, { arquivo: NFCE })).gravado).toBe(true);
	});
	test('NFS-e não aceita arquivo', async () => { nfse(); await recusado(NFSE, /SysNF/); });
});
