// Simulador do Portal GNRE (recepção de lote e resultado, leiaute 2.00) para o ambiente demo e os testes.
// Dados FICTÍCIOS; nada sai da máquina. Nenhum teste nem o demo chama o portal de verdade (nem o de testes).
// HTTPS com certificado autoassinado gerado na hora e TLS mútuo: sem certificado de cliente responde 403.
// Sozinho: node demo/gnre_simulado.js [porta]   (padrão 3108)
// Nos testes: const sim = require('./demo/gnre_simulado').criar({ processarMs: 0 }); await sim.ouvir(0); sim.env() ... sim.fechar()
//
//   POST …/GnreLoteRecepcao   devolve o recibo                POST …/GnreResultadoLote   situação e, com incluirPDFGuias=S, o PDF
// Casos, pelo conteúdo da guia:
//   receita 100099 sem produto   rejeitada no resultado (motivo 213)
//   valor terminado em ,98       recusada na recepção, sem recibo (código 198)
//   valor terminado em ,99       recebe e derruba a conexão, sem resposta
//   demais                       autorizada depois de `processarMs` (antes disso, 401 em processamento)
// Os recibos 2600000001 a 2600000009 (demo/dados/gnre.js) existem mesmo sem envio (o 1 rejeitado, os
// demais autorizados).
const https = require('https');
const forge = require('node-forge');

const DIA = 86400000;
const NS = 'http://www.gnre.pe.gov.br';
const tag = (xml, nome) => { const m = String(xml).match(new RegExp(`<(?:\\w+:)?${nome}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${nome}>`)); return m ? m[1].trim() : ''; };
const envelope = (acao, corpo) => `<?xml version="1.0" encoding="utf-8"?><soapenv:Envelope xmlns:soapenv="http://www.w3.org/2003/05/soap-envelope"><soapenv:Body><gnreRespostaMsg xmlns="${NS}/webservice/${acao}">${corpo}</gnreRespostaMsg></soapenv:Body></soapenv:Envelope>`;

function certificadoServidor() {
	const chaves = forge.pki.rsa.generateKeyPair({ bits: 2048, e: 0x10001 });
	const cert = forge.pki.createCertificate();
	cert.publicKey = chaves.publicKey;
	cert.serialNumber = '01';
	cert.validity.notBefore = new Date(Date.now() - DIA);
	cert.validity.notAfter = new Date(Date.now() + 365 * DIA);
	const nome = [{ name: 'commonName', value: 'localhost' }, { name: 'organizationName', value: 'Simulador Portal GNRE SAX Web' }];
	cert.setSubject(nome);
	cert.setIssuer(nome);
	cert.sign(chaves.privateKey, forge.md.sha256.create());
	return { key: forge.pki.privateKeyToPem(chaves.privateKey), cert: forge.pki.certificateToPem(cert) };
}

/** PDF de uma página, só com texto. */
function pdf(linhas) {
	const limpar = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[()\\]/g, '');
	const conteudo = `BT /F1 12 Tf 50 780 Td 20 TL ${linhas.map((l) => `(${limpar(l)}) Tj T*`).join(' ')} ET`;
	const objetos = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
		`<< /Length ${conteudo.length} >>\nstream\n${conteudo}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
	let t = '%PDF-1.4\n';
	const posicoes = objetos.map((o, i) => { const p = t.length; t += `${i + 1} 0 obj\n${o}\nendobj\n`; return p; });
	const inicio = t.length;
	t += `xref\n0 6\n0000000000 65535 f \n${posicoes.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${inicio}\n%%EOF`;
	return Buffer.from(t, 'latin1');
}

/** Guia do resultado (com prefixo de namespace, como o portal costuma responder). */
function guiaResultado(g) {
	const rejeitada = g.receita === '100099' && !g.produto;
	const linha = `8583000000${String(Math.round(g.valor * 100)).padStart(7, '0')}0296202612${String(g.identificador).padStart(6, '0')}0000000000000000000`.slice(0, 48);
	return { rejeitada, linha, xml: `<ns1:guia versao="2.00"><ns1:situacaoGuia>${rejeitada ? 1 : 0}</ns1:situacaoGuia>${g.xml}`
		+ (rejeitada ? '<ns1:motivosRejeicao><ns1:motivo><ns1:codigo>213</ns1:codigo><ns1:descricao>Produto obrigatório para a receita informada</ns1:descricao><ns1:campo>produto</ns1:campo></ns1:motivo></ns1:motivosRejeicao>'
			: `<ns1:nossoNumero>${g.recibo}</ns1:nossoNumero><ns1:dataLimitePagamento>${g.vencimento}</ns1:dataLimitePagamento><ns1:linhaDigitavel>${linha}</ns1:linhaDigitavel><ns1:qrcodePayload>00020101021226FICTICIO-GNRE-${g.recibo}5204000053039865802BR6304DEMO</ns1:qrcodePayload>`)
		+ '</ns1:guia>' };
}

function criar({ processarMs = 5000 } = {}) {
	const estado = { processarMs, chamadas: [], lotes: new Map(), sequencia: 2600000100 };
	for (let i = 1; i <= 9; i += 1) estado.lotes.set(`260000000${i}`, { recibo: `260000000${i}`, receita: i === 1 ? '100099' : '100102', produto: '', valor: i === 1 ? 214.6 : 132.43, vencimento: new Date(Date.now() + 5 * DIA).toISOString().slice(0, 10), identificador: String(i), xml: `<ns1:identificadorGuia>${i}</ns1:identificadorGuia>`, quando: 0 });

	function recepcao(corpo, req, res) {
		const dados = tag(corpo, 'TDadosGNRE');
		const valor = Number(tag(dados, 'valorGNRE'));
		const centavos = Math.round(valor * 100) % 100;
		if (centavos === 99) return req.socket.destroy();
		const situacao = (codigo, descricao, recibo) => res.end(envelope('GnreLoteRecepcao', `<ns1:TRetLote_GNRE xmlns:ns1="${NS}"><ns1:ambiente>2</ns1:ambiente><ns1:situacaoRecepcao><ns1:codigo>${codigo}</ns1:codigo><ns1:descricao>${descricao}</ns1:descricao></ns1:situacaoRecepcao>${recibo ? `<ns1:recibo><ns1:numero>${recibo}</ns1:numero><ns1:dataHoraRecibo>${new Date().toISOString().slice(0, 19)}</ns1:dataHoraRecibo><ns1:tempoEstimadoProc>30</ns1:tempoEstimadoProc></ns1:recibo>` : ''}</ns1:TRetLote_GNRE>`));
		if (!dados || centavos === 98) return situacao('198', 'Lote com estrutura inválida (retorno fictício)');
		estado.sequencia += 1;
		const recibo = String(estado.sequencia);
		estado.lotes.set(recibo, { recibo, receita: tag(dados, 'receita'), produto: tag(dados, 'produto'), valor, vencimento: tag(dados, 'dataVencimento'), identificador: tag(dados, 'identificadorGuia'), xml: dados.replace(/<(\/?)(\w)/g, '<$1ns1:$2'), quando: Date.now() });
		return situacao('100', 'Lote recebido com sucesso', recibo);
	}

	function resultado(corpo, res) {
		const recibo = tag(corpo, 'numeroRecibo');
		const responder = (codigo, descricao, conteudo = '') => res.end(envelope('GnreResultadoLote', `<ns1:TResultLote_GNRE xmlns:ns1="${NS}"><ns1:ambiente>${tag(corpo, 'ambiente')}</ns1:ambiente><ns1:numeroRecibo>${recibo}</ns1:numeroRecibo><ns1:situacaoProcess><ns1:codigo>${codigo}</ns1:codigo><ns1:descricao>${descricao}</ns1:descricao></ns1:situacaoProcess>${conteudo}</ns1:TResultLote_GNRE>`));
		const g = estado.lotes.get(recibo);
		if (!g) return responder('602', 'Número do recibo inexistente');
		if (Date.now() - g.quando < estado.processarMs) return responder('401', 'Lote em processamento');
		const r = guiaResultado(g);
		const arquivo = tag(corpo, 'incluirPDFGuias') === 'S' && !r.rejeitada
			? `<ns1:pdfGuias>${pdf(['Guia Nacional de Recolhimento de Tributos Estaduais - GNRE', 'DOCUMENTO FICTICIO DO AMBIENTE DE DEMONSTRACAO', '', `Recibo: ${recibo}`, `Receita: ${g.receita}`, `Valor: R$ ${g.valor.toFixed(2).replace('.', ',')}`, `Vencimento: ${g.vencimento.split('-').reverse().join('/')}`, `Linha digitavel: ${r.linha}`]).toString('base64')}</ns1:pdfGuias>` : '';
		return responder(r.rejeitada ? '403' : '402', r.rejeitada ? 'Processado com pendência' : 'Lote processado com sucesso', `<ns1:resultado>${r.xml}${arquivo}</ns1:resultado>`);
	}

	const servidor = https.createServer({ ...certificadoServidor(), requestCert: true, rejectUnauthorized: false }, (req, res) => {
		const partes = [];
		req.on('data', (p) => partes.push(p));
		req.on('end', () => {
			const corpo = Buffer.concat(partes).toString('utf8');
			const cliente = req.socket.getPeerCertificate && req.socket.getPeerCertificate();
			if (!cliente || !Object.keys(cliente).length) { res.writeHead(403); return res.end('certificado de cliente obrigatório'); }
			estado.chamadas.push({ rota: req.url, corpo });
			res.writeHead(200, { 'Content-Type': 'application/soap+xml; charset=utf-8' });
			return req.url.includes('GnreLoteRecepcao') ? recepcao(corpo, req, res) : resultado(corpo, res);
		});
	});
	return {
		estado, servidor,
		get url() { return `https://127.0.0.1:${servidor.address().port}`; },
		/** Variáveis de ambiente para a API usar este simulador (os dois ambientes). */
		env() {
			return Object.fromEntries(['PRODUCAO', 'HOMOLOGACAO'].flatMap((a) => [[`GNRE_URL_RECEPCAO_${a}`, `${this.url}/GnreLoteRecepcao`], [`GNRE_URL_RESULTADO_${a}`, `${this.url}/GnreResultadoLote`]]));
		},
		ouvir(porta = 3108) { return new Promise((resolve) => { servidor.listen(porta, '127.0.0.1', () => resolve(this)); }); },
		fechar() { return new Promise((resolve) => { servidor.closeAllConnections && servidor.closeAllConnections(); servidor.close(() => resolve()); }); },
	};
}

module.exports = { criar };

if (require.main === module) {
	criar().ouvir(Number(process.argv[2]) || 3108).then((s) => console.log(`Simulador do Portal GNRE em ${s.url} — só dados fictícios`));
}
