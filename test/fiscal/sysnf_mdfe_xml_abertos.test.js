/*
 * MDF-e, etapa 3: recuperar o XML autorizado (mdfe_recuperar.js) e os em aberto no SAX e na SEFAZ (mdfe_abertos.js), sem banco e
 * sem rede. Os XML são fictícios, assinados de verdade com um certificado gerado na hora.
 * Rodar: npx jest test/fiscal/sysnf_mdfe_xml_abertos
 */
const forge = require('node-forge');
const { SignedXml } = require('xml-crypto');

jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'),
	banco: (n) => `teste_${n}`, prefixo: () => 'teste', config: (n) => process.env[n], porEmpresa: (criar) => { const o = criar(); return () => o; },
}));
const mockDb = {};
jest.mock('../../services/fiscal/sysnf/banco', () => ({
	emTransacao: jest.fn(),
	consultar: jest.fn(async (sql, repl) => {
		const s = sql.replace(/\s+/g, ' ');
		if (/^SELECT M\.codigo, M\.filial, M\.serie.* WHERE M\.codigo = :id/.test(s)) return [{ ...mockDb.mdfe }];
		if (/SELECT AMBIENTE FROM/.test(s)) return [{ AMBIENTE: mockDb.ambiente }];
		if (/SELECT CODIGO FROM teste_principal\.xml_mdfe/.test(s)) return mockDb.xml ? [{ CODIGO: 1 }] : [];
		if (/SELECT XML_NFE AS autorizado/.test(s)) return mockDb.xml ? [{ autorizado: mockDb.xml.XML_NFE, cancelamento: mockDb.xml.XML_PED_CANC }] : [];
		if (/^SELECT FILIAL AS filial, CNPJ AS cnpj FROM/.test(s)) return mockDb.empresas;
		if (/^SELECT E\.FILIAL AS filial/.test(s)) return mockDb.empresas.filter((e) => e.filial === repl.f);
		if (/M\.situacao_mdfe = 'A'/.test(s)) { mockDb.filtro = repl; return mockDb.abertos; }
		if (/M\.chave_mdfe IN \(:chaves\)/.test(s)) return mockDb.gravados.filter((g) => repl.chaves.includes(g.chave_mdfe));
		throw new Error(`consulta não prevista: ${s.slice(0, 120)}`);
	}),
	executar: jest.fn(async (sql, repl) => {
		if (!/SET XML_NFE = :xml WHERE|INSERT INTO teste_principal\.xml_mdfe \(FATUR, XML_NFE\)/.test(sql)) throw new Error(`comando não previsto: ${sql}`);
		mockDb.xml = { ...(mockDb.xml || { XML_PED_CANC: '' }), XML_NFE: repl.xml };
		return 1;
	}),
}));
jest.mock('../../services/fiscal/sysnf/parametros', () => ({ ler: jest.fn(async () => ({ url: 'http://127.0.0.1:1', token: 'a', tokenEmitente: 'b', emite: () => mockDb.usaSysnf })) }));
jest.mock('../../services/fiscal/sysnf/cliente', () => ({ requisitar: jest.fn(), chamadaPermitida: () => true }));

jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarCodificarPk: (v) => `c${v}`, verificarDecodificarPk: (v) => String(v).replace('c', '') }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async (req, f) => Number(f) === 1), condicao: jest.fn(async () => '') }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), escape: (v) => `'${v}'`, transaction: jest.fn() }));

const banco = require('../../services/fiscal/sysnf/banco');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const mdfes = require('../../services/vendas/mdfe');
const controller = require('../../controllers/vendas/mdfe');
const { requisitar } = require('../../services/fiscal/sysnf/cliente');
const { montarChave } = require('../../services/fiscal/sysnf/mdfe_payload');
const { recuperar, analisar } = require('../../services/fiscal/sysnf/mdfe_recuperar');
const { doVeiculo, naSefaz } = require('../../services/fiscal/sysnf/mdfe_abertos');

const NS = 'http://www.portalfiscal.inf.br/mdfe';
const chaveDe = (numero) => montarChave({ emit: { enderEmit: { cMun: '4113700' } }, data_emissao: '2026-12-20T10:00:00-03:00', empresa_cnpj: '11222333000181', serie: '26', numero: String(numero) }, '12345678');
const CHAVE = chaveDe(77);
const PROT = '941260000000009';
const AGORA = new Date('2026-12-23T01:30:00Z'); // 22/12 em Brasília
const erroDe = (p) => p.then(() => { throw new Error('devia falhar'); }, (e) => e);

const par = forge.pki.rsa.generateKeyPair(1024);
const cert = forge.pki.createCertificate();
cert.publicKey = par.publicKey;
cert.serialNumber = '01';
cert.validity.notBefore = new Date('2026-01-01');
cert.validity.notAfter = new Date('2036-01-01');
cert.setSubject([{ name: 'commonName', value: 'Transportes Exemplo' }]);
cert.setIssuer([{ name: 'commonName', value: 'Transportes Exemplo' }]);
cert.sign(par.privateKey, forge.md.sha256.create());

function assinado(chave = CHAVE, nome = 'Motorista José') {
	const s = new SignedXml({ privateKey: forge.pki.privateKeyToPem(par.privateKey), publicCert: forge.pki.certificateToPem(cert) });
	s.signatureAlgorithm = 'http://www.w3.org/2000/09/xmldsig#rsa-sha1';
	s.canonicalizationAlgorithm = 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315';
	s.addReference({ xpath: "//*[local-name(.)='infMDFe']", digestAlgorithm: 'http://www.w3.org/2000/09/xmldsig#sha1', transforms: ['http://www.w3.org/2000/09/xmldsig#enveloped-signature', 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315'] });
	s.computeSignature(`<MDFe xmlns="${NS}"><infMDFe Id="MDFe${chave}" versao="3.00"><ide><tpAmb>1</tpAmb><mod>58</mod></ide><xNome>${nome}</xNome></infMDFe></MDFe>`, { location: { reference: "//*[local-name(.)='MDFe']", action: 'append' } });
	return s.getSignedXml();
}
const MDFE = assinado();
const { digest } = analisar(MDFE);
const prot = (d = digest, chave = CHAVE) => `<protMDFe xmlns="${NS}" versao="3.00"><infProt><tpAmb>1</tpAmb><chMDFe>${chave}</chMDFe><nProt>${PROT}</nProt><digVal>${d}</digVal><cStat>100</cStat></infProt></protMDFe>`;
const proc = (m = MDFE, p = prot()) => `<?xml version="1.0" encoding="UTF-8"?><mdfeProc xmlns="${NS}" versao="3.00">${m}${p}</mdfeProc>`;

/** SysNF: `xml` da rota do XML (null = 404) e `sefaz` da consulta (null = fora do ar). */
function sysnf({ xml = null, sefaz = null } = {}) {
	requisitar.mockImplementation(async (config, { caminho }) => {
		if (/\/xml$/.test(caminho)) {
			if (xml === null) throw Object.assign(new Error('não encontrado'), { status: 404 });
			return { arquivo: { buffer: Buffer.from(xml) } };
		}
		if (!sefaz) throw Object.assign(new Error('fora'), { rede: true });
		return { dados: { sefaz: { cStat: '100', ...sefaz } } };
	});
}
const daSefaz = { digest_value: digest, prot_mdfe_xml: prot() };

beforeEach(() => {
	jest.clearAllMocks();
	jest.spyOn(console, 'error').mockImplementation(() => {});
	Object.assign(mockDb, {
		mdfe: { codigo: 9, filial: 1, situacao_mdfe: 'E', CANCELADA: 'N', chave_mdfe: CHAVE, protocolo_mdfe: PROT, ambiente_mdfe: 1, digest_value_mdfe: '' },
		xml: null, usaSysnf: true, ambiente: 1, abertos: [], gravados: [],
		empresas: [{ filial: 1, cnpj: '11.222.333/0001-81', nome: 'Matriz' }, { filial: 2, cnpj: '11.222.333/0002-62', nome: 'Filial' }, { filial: 3, cnpj: '99.888.777/0001-00', nome: 'Outra' }],
	});
	sysnf();
});
afterEach(() => console.error.mockRestore());

describe('recuperar o XML', () => {
	const nadaGravado = () => expect(banco.executar).not.toHaveBeenCalled();

	test('já guardado e completo: nada muda, nem com arquivo', async () => {
		mockDb.xml = { XML_NFE: proc(), XML_PED_CANC: '' };
		expect(await recuperar(9, { arquivo: 'qualquer' })).toMatchObject({ gravado: false, origem: 'guardado', protocolo: PROT });
		nadaGravado();
	});

	test('do SysNF, em ASCII e sem apagar o XML do cancelamento', async () => {
		mockDb.mdfe.CANCELADA = 'S';
		mockDb.xml = { XML_NFE: '', XML_PED_CANC: '<procEventoMDFe/>' };
		sysnf({ xml: proc() });
		expect(await recuperar(9)).toMatchObject({ gravado: true, origem: 'sysnf', protocolo: PROT });
		expect(mockDb.xml.XML_NFE).toContain('Jos&#233;');
		expect(mockDb.xml.XML_PED_CANC).toBe('<procEventoMDFe/>');
		expect(analisar(mockDb.xml.XML_NFE)).toMatchObject({ completo: true, digest });
	});

	test('sem o SysNF e sem arquivo: 404 que pede o arquivo', async () => {
		expect(await erroDe(recuperar(9))).toMatchObject({ status: 404, codigo: 'xml_nao_encontrado' });
		mockDb.usaSysnf = false;
		expect(await erroDe(recuperar(9))).toMatchObject({ status: 404, codigo: 'xml_nao_encontrado' });
		nadaGravado();
	});

	test('arquivo igual ao da SEFAZ é guardado', async () => {
		sysnf({ sefaz: daSefaz });
		expect(await recuperar(9, { arquivo: `\uFEFF${proc()}` })).toMatchObject({ gravado: true, origem: 'arquivo' });
	});

	test('sem a SEFAZ vale o digest gravado na autorização; sem nenhum, 503', async () => {
		expect(await erroDe(recuperar(9, { arquivo: proc() }))).toMatchObject({ status: 503, codigo: 'conferencia_indisponivel' });
		nadaGravado();
		mockDb.mdfe.digest_value_mdfe = digest;
		expect(await recuperar(9, { arquivo: proc() })).toMatchObject({ gravado: true, origem: 'arquivo' });
	});

	test('arquivo remontado (assinatura íntegra, conteúdo diferente do autorizado) é recusado, mesmo com o digest gravado igual', async () => {
		const outro = assinado(CHAVE, 'Outro motorista');
		const d = analisar(outro).digest;
		mockDb.mdfe.digest_value_mdfe = d;
		sysnf({ sefaz: daSefaz });
		expect(await erroDe(recuperar(9, { arquivo: proc(outro, prot(d)) }))).toMatchObject({ status: 422, codigo: 'arquivo_invalido' });
		nadaGravado();
	});

	test.each([
		['de outro MDF-e', () => proc(assinado(chaveDe(78)), prot(digest, chaveDe(78))), /outro MDF-e/],
		['alterado depois de assinado', () => proc(MDFE.replace('José', 'Pedro')), /assinatura/],
		['sem assinatura', () => proc(MDFE.replace(/<Signature[\s\S]*<\/Signature>/, '')), /assinatura/],
		['que não é XML', () => 'texto', /XML/],
		['com DOCTYPE', () => `<!DOCTYPE a>${MDFE}`, /DOCTYPE/],
	])('arquivo %s é recusado', async (nome, arquivo, motivo) => {
		sysnf({ sefaz: daSefaz });
		const e = await erroDe(recuperar(9, { arquivo: arquivo() }));
		expect(e).toMatchObject({ status: 422, codigo: 'arquivo_invalido' });
		expect(e.message).toMatch(motivo);
		nadaGravado();
	});

	test('sem o protocolo, ele vem da SEFAZ; com a SEFAZ fora, 503', async () => {
		sysnf({ sefaz: daSefaz });
		expect(await recuperar(9, { arquivo: MDFE })).toMatchObject({ gravado: true, origem: 'sefaz', protocolo: PROT });
		expect(analisar(mockDb.xml.XML_NFE).completo).toBe(true);
		mockDb.xml = { XML_NFE: MDFE, XML_PED_CANC: '' };
		expect(await recuperar(9)).toMatchObject({ gravado: true, origem: 'sefaz' });
		mockDb.xml = { XML_NFE: MDFE, XML_PED_CANC: '' };
		sysnf();
		expect(await erroDe(recuperar(9))).toMatchObject({ status: 503, codigo: 'protocolo_indisponivel' });
	});

	test.each(['N', 'R', 'P', 'T', 'D'])('situação %s não tem XML autorizado', async (s) => {
		mockDb.mdfe.situacao_mdfe = s;
		expect(await erroDe(recuperar(9))).toMatchObject({ status: 409, situacao: s });
	});
});

describe('em aberto no MaestriaTech', () => {
	const aberto = (extra = {}) => ({
		codigo: 5, filial: 1, numero_mdfe: 70, serie: '1', empresa: 'Matriz', placa: 'ABC-1D23', tipo_emitente: 1, data_emissao: '2026-12-20', data_transmissao: '2026-12-20',
		uf_carregamento: 'PR', uf_descarregamento: 'SP', ufs_percurso: 0, chave_mdfe: chaveDe(70), ...extra,
	});
	const NOVO = { filial: 1, placa: 'abc1d23', tipo_emitente: '1', uf_carregamento: 'PR', uf_descarregamento: 'SP', ignorar: 9 };
	const opcoes = { filialLiberada: async (f) => [1, 3].includes(Number(f)), agora: AGORA };
	const ver = async (linhas, novo = {}) => { mockDb.abertos = linhas; return doVeiculo({ ...NOVO, ...novo }, opcoes); };

	test.each([
		['611', {}, {}],
		['662', { uf_carregamento: 'SP', uf_descarregamento: 'PR' }, {}],
		['462', { uf_descarregamento: 'MG', data_transmissao: '2026-12-16' }, {}],
		['462', { tipo_emitente: 2, data_transmissao: '2026-12-16' }, {}],
		['686', { placa: 'XYZ-0000', data_transmissao: '2026-11-21' }, {}],
		[null, { uf_descarregamento: 'MG', data_transmissao: '2026-12-17' }, {}],
		[null, { uf_descarregamento: 'MG', data_transmissao: '2026-12-10', ufs_percurso: 3 }, {}],
		[null, {}, { tipo_emitente: '', uf_descarregamento: '' }],
	])('rejeição %s: %j', async (rejeicao, extra, novo) => {
		const r = await ver([aberto(extra)], novo);
		expect(r.total).toBe(1);
		expect(r.mdfes[0]).toMatchObject({ rejeicao, numero: 70, pode_encerrar: true });
		expect(r.mdfes[0].motivo).toBeTruthy();
	});

	test('exatamente 30 dias, de outra placa, não aparece', async () => {
		expect(await ver([aberto({ placa: 'XYZ-0000', data_transmissao: '2026-11-22' })])).toMatchObject({ total: 0, mdfes: [] });
	});

	test('mesmo CNPJ base, sem o próprio MDF-e nem o de outro ambiente; os com recusa vêm primeiro', async () => {
		const r = await ver([aberto({ codigo: 4, uf_descarregamento: 'MG' }), aberto()]);
		expect(mockDb.filtro).toMatchObject({ filiais: [1, 2], ignorar: 9, outro: 2, placa: 'ABC1D23' });
		expect(r.mdfes.map((m) => m.id)).toEqual([5, 4]);
	});

	test('de filial não liberada só se diz que existe', async () => {
		const r = await ver([aberto({ filial: 2, empresa: 'Filial' })]);
		expect(r).toEqual({ total: 1, outras_empresas: 1, mdfes: [] });
	});

	test('sem placa válida 422; empresa não liberada 404', async () => {
		expect(await erroDe(ver([], { placa: '' }))).toMatchObject({ status: 422 });
		expect(await erroDe(ver([], { filial: 2 }))).toMatchObject({ status: 404 });
	});
});

describe('em aberto na SEFAZ', () => {
	const opcoes = { filialLiberada: async (f) => Number(f) === 1, agora: AGORA };
	const gravado = (numero, extra = {}) => ({
		codigo: numero, filial: 1, numero_mdfe: numero, serie: '1', placa: 'ABC-1D23', data_emissao: '2026-12-20', data_transmissao: '2026-12-20', uf_carregamento: 'PR', uf_descarregamento: 'SP',
		situacao_mdfe: 'A', cancelada: 'N', chave_mdfe: chaveDe(numero), protocolo_mdfe: PROT, ...extra,
	});

	test('cruza com o MaestriaTech: aberto, encerrado só no MaestriaTech, de filial não liberada e de outro sistema', async () => {
		mockDb.gravados = [gravado(70), gravado(71, { situacao_mdfe: 'E' }), gravado(72, { filial: 2 })];
		requisitar.mockResolvedValue({ dados: { cStat: '111', mdfes: [70, 71, 72, 73].map((n) => ({ chave_acesso: chaveDe(n), protocolo: PROT })) } });
		const r = await naSefaz(1, opcoes);
		expect(requisitar.mock.calls[0][1].caminho).toBe('/api/v1/mdfe/nao-encerrados?empresa_cnpj=11222333000181&ambiente=producao');
		expect(r).toMatchObject({ filial: 1, ambiente: 'producao', mensagem: expect.stringMatching(/4 MDF-e/) });
		expect(r.mdfes[0]).toMatchObject({ id: 70, no_sax: true, situacao: 'A', dias: 2, pode_encerrar: true });
		expect(r.mdfes[1]).toMatchObject({ id: 71, situacao: 'E', situacao_nome: 'Encerrado', pode_encerrar: false, pode_consultar: true });
		expect(r.mdfes[2]).toMatchObject({ id: null, no_sax: true, sem_acesso: true, placa: null, situacao: null, numero: 72, serie: '26' });
		expect(r.mdfes[3]).toMatchObject({ id: null, no_sax: false, sem_acesso: false, numero: 73 });
	});

	test('nenhum em aberto', async () => {
		requisitar.mockResolvedValue({ dados: { cStat: '112', mdfes: [] } });
		expect(await naSefaz(1, opcoes)).toMatchObject({ mdfes: [], mensagem: expect.stringMatching(/não tem nenhum/) });
	});

	test.each([
		[{ status: 502, codigo: 'consulta_recusada', corpo: { cStat: '656', xMotivo: 'Consumo indevido' } }, 502, /656.*Consumo indevido/],
		[{ status: 503, codigo: 'sefaz_sem_resposta' }, 503, /não respondeu/],
		[{ status: 400, corpo: { erro: 'Chave de acesso inválida' } }, 503, /atualização do SysNF/],
		[{ status: 0, rede: true }, 504, /./],
	])('erro do SysNF %j', async (extra, status, motivo) => {
		requisitar.mockRejectedValue(Object.assign(new Error('falhou'), extra));
		const e = await erroDe(naSefaz(1, opcoes));
		expect(e.status).toBe(status);
		expect(e.message).toMatch(motivo);
	});

	test('empresa não liberada 404 e sem o SysNF 409, sem chamar a SEFAZ', async () => {
		expect(await erroDe(naSefaz(2, opcoes))).toMatchObject({ status: 404 });
		mockDb.usaSysnf = false;
		expect(await erroDe(naSefaz(1, opcoes))).toMatchObject({ status: 409 });
		expect(requisitar).not.toHaveBeenCalled();
	});
});

describe('rotas', () => {
	const chamar = async (acao, req) => {
		const res = { codigo: 200, status(c) { this.codigo = c; return this; }, json(d) { this.dados = d; return this; } };
		await controller[acao]({ params: { id: 'c9' }, query: {}, body: {}, userId: 1, ...req }, res);
		return res;
	};
	const registro = { codigo: 'c9', filial: 1, numero: 77, serie_nome: 'MDFE', xml: { autorizado: false }, tipo_emitente: 1, veiculo: { placa: 'ABC-1D23' }, percurso: { carregamento: { uf: 'PR' }, descarregamento: { uf: 'SP' } } };
	beforeEach(() => {
		helper.verificarPermissao.mockResolvedValue(true);
		jest.spyOn(mdfes, 'ler').mockResolvedValue(registro);
	});

	test('sem a 033.20: 403 em recuperar o XML e nos abertos da SEFAZ; o aviso do veículo não exige', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		for (const acao of ['recuperarXml', 'abertosSefaz']) expect(await chamar(acao, { query: { filial: 1 } })).toMatchObject({ codigo: 403, dados: { permissao: '033.20' } });
		expect(requisitar).not.toHaveBeenCalled();
		expect((await chamar('abertos', { query: { filial: 1, placa: 'ABC1D23', ignorar: 'c9' } })).codigo).toBe(200);
		expect(mockDb.filtro.ignorar).toBe(9);
	});

	test('recuperar grava o histórico; o já guardado, não', async () => {
		sysnf({ xml: proc() });
		expect(await chamar('recuperarXml', {})).toMatchObject({ codigo: 200, dados: { gravado: true, origem: 'sysnf' } });
		expect(auditoria.registrar).toHaveBeenCalledTimes(1);
		expect(await chamar('recuperarXml', {})).toMatchObject({ dados: { gravado: false } });
		expect(auditoria.registrar).toHaveBeenCalledTimes(1);
	});

	test('MDF-e de empresa não liberada: 404', async () => {
		mdfes.ler.mockRejectedValue(new mdfes.ErroMdfe('sem_acesso', 'x'));
		expect((await chamar('recuperarXml', {})).codigo).toBe(404);
	});

	test('abertos da SEFAZ: id codificado e consulta no log', async () => {
		mockDb.gravados = [{ codigo: 70, filial: 1, serie: '1', situacao_mdfe: 'A', chave_mdfe: chaveDe(70) }];
		requisitar.mockResolvedValue({ dados: { mdfes: [70, 73].map((n) => ({ chave_acesso: chaveDe(n), protocolo: PROT })) } });
		expect((await chamar('abertosSefaz', { query: { filial: '1' } })).dados.mdfes.map((m) => m.id)).toEqual(['c70', null]);
		expect(auditoria.logDesktop).toHaveBeenCalledTimes(1);
	});
});
