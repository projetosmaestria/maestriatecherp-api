const fs = require('fs');
const path = require('path');
const cont = require('../../services/vendas/pdv/contingencia');
const r = require('../../services/vendas/pdv/regras');
const simulador = require('../../demo/sysnf_simulado');

// NFC-e em contingência offline (etapa 7b do SAX PDV). O XML de exemplo foi montado e assinado pelo SAX PDV
// (test/pdv_contingencia_test.dart) com um certificado FICTÍCIO e autoassinado (EMPRESA DEMO LTDA, CNPJ 11.222.333/0001-81).
const xml = fs.readFileSync(path.join(__dirname, 'dados', 'nfce_contingencia_ficticia.xml'), 'utf8');
const chave = xml.match(/Id="NFe(\d{44})"/)[1];
const nfce = { numero: 19, chave, xml, dhCont: '2026-12-19 13:50:00' };
const emitente = { cnpj: '11222333000181', serieNumero: 1, total: 122.36, ambiente: 2 };

const erro = (fn) => { try { fn(); } catch (e) { return e; } throw new Error('não lançou'); };

describe('MaestriaTech PDV: NFC-e em contingência', () => {
	test('dígito verificador da chave (módulo 11)', () => {
		expect(cont.digitoDaChave(chave.slice(0, 43))).toBe(Number(chave[43]));
		expect(cont.digitoDaChave('0'.repeat(43))).toBe(0);
	});

	test('assinatura do XML feito na estação confere (digest e RSA-SHA1)', () => {
		expect(simulador.conferirAssinatura(xml)).toEqual([]);
		expect(simulador.conferirAssinatura(xml.replace('<vNF>122.36</vNF>', '<vNF>1.00</vNF>'))).toEqual([expect.stringMatching(/DigestValue não confere/)]);
	});

	test('conferência da NFC-e recebida com a venda', () => {
		expect(() => cont.conferirNfce(nfce, emitente)).not.toThrow();
		const e = erro(() => cont.conferirNfce({ ...nfce, numero: 20 }, { ...emitente, cnpj: '99888777000166', serieNumero: 2, total: 10, ambiente: 1 }));
		expect(e.status).toBe(422);
		const erros = e.dados.erros.join(' | ');
		expect(erros).toMatch(/outro CNPJ/);
		expect(erros).toMatch(/série da chave/);
		expect(erros).toMatch(/número da chave/);
		expect(erros).toMatch(/ambiente do XML/);
	});

	test('endereços do QR Code e responsável técnico tirados de uma NFC-e autorizada', () => {
		const d = cont.dadosDoXmlAutorizado(xml);
		expect(d.qrcode_url).toBe('http://www.fazenda.pr.gov.br/nfce/qrcode');
		expect(d.url_chave).toBe('http://www.fazenda.pr.gov.br/nfce/consulta');
		expect(cont.dadosDoXmlAutorizado('<NFe></NFe>')).toBeNull();
	});

	test('tributação calculada sem conexão: só os casos simples', () => {
		const base = { ncm: '25232910', cfop: '5102', icms: { trat: '102', diferimento: 0 }, pis: { cst: '49' }, cofins: { cst: '49' } };
		expect(cont.problemaDaTributacao(base, '1')).toBeNull();
		expect(cont.problemaDaTributacao({ ...base, ncm: '2523' }, '1')).toMatch(/NCM/);
		expect(cont.problemaDaTributacao(base, '3')).toMatch(/CSOSN 102 em empresa de Regime Normal/);
		expect(cont.problemaDaTributacao({ ...base, icms: { trat: '10', diferimento: 0 } }, '3')).toMatch(/tratamento 10/);
		expect(cont.problemaDaTributacao({ ...base, icms: { trat: '00', diferimento: 0 }, pis: { cst: '01' }, cofins: { cst: '01' } }, '3')).toBeNull();
		expect(cont.problemaDaTributacao({ ...base, icms: { trat: '51', diferimento: 100 } }, '3')).toMatch(/tratamento 51/);
		expect(cont.problemaDaTributacao({ ...base, pis: { cst: '75' } }, '1')).toMatch(/PIS\/COFINS/);
	});

	test('venda offline com a NFC-e: normalização e erros', () => {
		const venda = { chave: '1b4e28ba-2fa1-11d2-883f-0016d3cca427', itens: [{ produto: 1, quantidade: 1, valor_unitario: 10 }], total: 10, pagamentos: { dinheiro: 10 }, offline: true, vendida_em: '2026-12-19 14:05:09' };
		const v = r.normalizarVenda({ ...venda, nfce: { numero: '19', chave, xml, dh_cont: '2026-12-19T13:50:00-03:00' } });
		expect(v.nfce).toMatchObject({ numero: 19, chave, dhCont: '2026-12-19 13:50:00' });
		expect(r.normalizarVenda({ ...venda, offline: false, vendida_em: undefined, nfce_offline_ate: '25' }).nfceOfflineAte).toBe(25);
		const e = erro(() => r.normalizarVenda({ ...venda, offline: false, nfce: { numero: 1, chave: '123', xml: '' } }));
		expect(e.status).toBe(422);
		expect(e.dados.erros.length).toBeGreaterThanOrEqual(2);
	});
});

describe('SysNF simulado: rota da contingência', () => {
	let sim;
	let url;
	beforeAll(async () => { sim = simulador.criar(); url = `http://127.0.0.1:${await sim.ouvir(0)}`; });
	afterAll(() => sim.fechar());

	const enviar = (corpo, chaveApi = 'k') => fetch(`${url}/api/v1/nfce/contingencia`, {
		method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': chaveApi }, body: JSON.stringify(corpo),
	}).then(async (x) => ({ status: x.status, json: await x.json() }));

	test('autoriza, repete sem duplicar e recusa número já usado ou XML adulterado', async () => {
		const corpo = { empresa_cnpj: '11222333000181', numero: 19, serie: 1, chave_acesso: chave, xml };
		const a = await enviar(corpo);
		expect(a.status).toBe(200);
		expect(a.json).toMatchObject({ situacao: 'autorizada', chave_acesso: chave });
		expect(a.json.xml).toContain('<protNFe');
		const b = await enviar(corpo);
		expect(b.json.reenvio_idempotente).toBe(true);
		const outraChave = `${chave.slice(0, 35)}00000000`;
		const c = await enviar({ ...corpo, chave_acesso: outraChave });
		expect(c.status).toBe(409);
		const d = await enviar({ ...corpo, numero: 20, chave_acesso: outraChave, xml: xml.replace(chave, outraChave) });
		expect(d.status).toBe(422);
		expect(d.json.erros.map((x) => x.codigo)).toContain('assinatura_invalida');
	});

	test('SysNF sem a rota nova responde 404', async () => {
		sim.conf.contingencia = false;
		const x = await enviar({ chave_acesso: chave, xml });
		expect(x.status).toBe(404);
		sim.conf.contingencia = true;
	});
});
