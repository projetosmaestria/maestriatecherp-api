const fiscal = require('../../services/vendas/pdv/fiscal');

// Dados do cupom (DANFCE) tirados do XML autorizado da NFC-e (etapa 4 do SAX PDV)
describe('MaestriaTech PDV: leitura do XML da NFC-e', () => {
	const xml = `<?xml version="1.0"?><nfeProc><NFe><infNFe><ide><tpEmis>1</tpEmis><dhEmi>2026-12-19T10:00:00-03:00</dhEmi></ide>
		<total><ICMSTot><vTotTrib>3.21</vTotTrib></ICMSTot></total></infNFe>
		<infNFeSupl><qrCode><![CDATA[https://www.fazenda.pr.gov.br/nfce/qrcode?p=4126|2|2|1|AB&amp;C]]></qrCode><urlChave>http://www.fazenda.pr.gov.br/nfce/consulta</urlChave></infNFeSupl>
		</NFe><protNFe><infProt><dhRecbto>2026-12-19T10:00:01-03:00</dhRecbto></infProt></protNFe></nfeProc>`;

	test('lê QR Code, URL de consulta, datas e tributos', () => {
		const d = fiscal.lerXml(xml);
		expect(d.qrcode).toBe('https://www.fazenda.pr.gov.br/nfce/qrcode?p=4126|2|2|1|AB&C');
		expect(d.url_consulta).toBe('http://www.fazenda.pr.gov.br/nfce/consulta');
		expect(d.emitida_em).toBe('2026-12-19T10:00:00-03:00');
		expect(d.recebida_em).toBe('2026-12-19T10:00:01-03:00');
		expect(d.tributos).toBe(3.21);
		expect(d.contingencia).toBe(false);
	});

	test('contingência offline (tpEmis 9)', () => {
		expect(fiscal.lerXml(xml.replace('<tpEmis>1</tpEmis>', '<tpEmis>9</tpEmis>')).contingencia).toBe(true);
	});

	test('sem XML: tudo vazio', () => {
		expect(fiscal.lerXml(null)).toEqual({ qrcode: null, url_consulta: null, recebida_em: null, emitida_em: null, tributos: null, contingencia: false });
	});
});
