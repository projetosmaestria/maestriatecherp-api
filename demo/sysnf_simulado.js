// Simulador do SysNF (NFC-e) para o SAX PDV no ambiente demo e nos testes (dados fictícios; nada sai da máquina).
// Inclui a rota nova da NFC-e em contingência offline (especificação em docs/sysnf/nfce_contingencia.md), que confere a
// assinatura do XML feita na estação (digest do infNFe e RSA-SHA1 do SignedInfo com o certificado do próprio XML).
// Sozinho: node demo/sysnf_simulado.js [porta]   (padrão 3049; a empresa do demo usa SYSNF_URL=http://127.0.0.1:3049)
// Nos testes: const sim = require('./demo/sysnf_simulado').criar(); const porta = await sim.ouvir(0); ... sim.fechar()
//
// Rotas imitadas (X-API-Key obrigatório):
//   GET  /api/v1/emitentes/:cnpj/nfce                 { ambiente }
//   GET  /api/v1/emitentes/:cnpj/nfce/contingencia    { qrcode_url, url_chave, resp_tec } (rota nova)
//   POST /api/v1/emitir                               emissão normal (autoriza, rejeita ou fica sem resposta)
//   POST /api/v1/nfce/contingencia                    XML assinado na estação (rota nova; idempotente pela chave)
//   GET  /api/v1/nfce/:chave/xml                      nfeProc
//   GET  /api/v1/{nfe,nfce}/:chave/pdf e /api/v1/nfse/chave/:chave/pdf   PDF de exemplo
//   GET  /api/v1/nfe/:chave/xml e /api/v1/nfse/chave/:chave/xml          o que os testes guardaram em /_simular/xml (404 sem ele)
//   GET  /api/v1/consultar?numero=&serie=&cnpj=       { chave_acesso }
//   GET  /api/v1/consultar-sefaz?chave=               situação na "SEFAZ" (217 quando não consta)
//   POST /api/v1/cancelar/:numero                     cancelamento
//   GET  /api/v1/sefaz/status?uf=&cnpj=&modelo=nfe|nfce   situação da SEFAZ (107, ou o cStat configurado)
//   GET  /api/v1/nfe/:chave/sefaz                     situação e cartas de correção (chave desconhecida = autorizada há 5 dias, sem cartas)
//   POST /api/v1/nfe/:chave/cce                       carta de correção (sequência automática, devolve o procEventoNFe)
//   POST /api/v1/nfe/inutilizar e /api/v1/nfce/inutilizar   inutilização de numeração (homologada, 102; repetida, 563)
// Controle dos testes:
//   POST /_simular/configurar { modo: autorizar|rejeitar|pendente, contingencia: true|false (false = rota nova não existe) }
//   POST /_simular/configurar { sefaz: { nfe: '107'|'108'|'109'|'sem_resposta', nfce: ... }, sysnf_antigo: true }   situação da SEFAZ (antigo = ignora o modelo)
//   POST /_simular/carta { chave, situacao, autorizada_em, cartas: [...], erro: 'recusar'|'sem_resposta'|null }   NF-e da carta de correção
//   GET  /_simular/estado      notas e chamadas
//   POST /_simular/xml { chave, xml }   XML devolvido para a chave
//   POST /_simular/limpar
const http = require('http');
const crypto = require('crypto');

const QR_URL = 'http://www.fazenda.pr.gov.br/nfce/qrcode';
const URL_CHAVE = 'http://www.fazenda.pr.gov.br/nfce/consulta';
const NS_NFE = 'http://www.portalfiscal.inf.br/nfe';
const NS_DSIG = 'http://www.w3.org/2000/09/xmldsig#';

const tag = (xml, nome) => {
	const m = String(xml || '').match(new RegExp(`<${nome}(?:\\s[^>]*)?>([\\s\\S]*?)</${nome}>`));
	return m ? m[1].trim() : '';
};

/** Elemento inteiro (da abertura ao fechamento), como está no texto. */
const elemento = (xml, nome) => {
	const m = String(xml || '').match(new RegExp(`<${nome}[\\s>][\\s\\S]*?</${nome}>`));
	return m ? m[0] : '';
};

/** Forma canônica (C14N) de um elemento já escrito sem espaços entre tags: declara o namespace herdado, se faltar. */
function canonico(el, ns) {
	if (!el) return '';
	return el.replace(/^<([A-Za-z]+)((?:\s[^>]*)?)>/, (m, nome, attrs) => {
		if (/\sxmlns=/.test(attrs)) return m;
		const lista = [...attrs.matchAll(/\s([A-Za-z:]+)="([^"]*)"/g)].map((a) => [a[1], a[2]]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
		return `<${nome} xmlns="${ns}"${lista.map(([k, v]) => ` ${k}="${v}"`).join('')}>`;
	});
}

/**
 * Confere a assinatura da NFC-e como a SEFAZ: o DigestValue é o SHA-1 do infNFe canônico e o SignatureValue é o RSA-SHA1
 * do SignedInfo canônico com a chave do certificado que vai no próprio XML. Devolve a lista de problemas (vazia = válida).
 */
function conferirAssinatura(xml) {
	const erros = [];
	const inf = elemento(xml, 'infNFe');
	const sig = elemento(xml, 'Signature');
	if (!inf || !sig) return ['XML sem infNFe ou sem assinatura'];
	const digest = crypto.createHash('sha1').update(canonico(inf, NS_NFE), 'utf8').digest('base64');
	if (digest !== tag(sig, 'DigestValue')) erros.push(`DigestValue não confere (calculado ${digest})`);
	const signedInfo = canonico(elemento(sig, 'SignedInfo'), NS_DSIG);
	const cert = tag(sig, 'X509Certificate').replace(/\s+/g, '');
	try {
		const pem = `-----BEGIN CERTIFICATE-----\n${cert.match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`;
		const ok = crypto.createVerify('RSA-SHA1').update(signedInfo, 'utf8').verify(pem, tag(sig, 'SignatureValue').replace(/\s+/g, ''), 'base64');
		if (!ok) erros.push('SignatureValue não confere com o certificado');
	} catch (e) { erros.push(`certificado ilegível: ${e.message}`); }
	return erros;
}

/** PDF mínimo de uma página com um texto. */
function pdfExemplo(texto) {
	const desenho = `BT /F1 12 Tf 50 780 Td (${String(texto).replace(/[()\\]/g, '')}) Tj ET`;
	const objetos = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>',
		`<</Length ${desenho.length}>>stream\n${desenho}\nendstream`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];
	let pdf = '%PDF-1.4\n';
	const posicoes = objetos.map((o, i) => { const p = pdf.length; pdf += `${i + 1} 0 obj${o}endobj\n`; return p; });
	const inicio = pdf.length;
	pdf += `xref\n0 6\n0000000000 65535 f \n${posicoes.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${inicio}\n%%EOF`;
	return Buffer.from(pdf, 'latin1');
}

function criar() {
	const notas = new Map(); // chave → { chave, numero, serie, cnpj, situacao, xml, contingencia }
	const chamadas = [];
	const inutilizadas = new Set();
	const cartas = new Map(); // chave → { situacao, autorizada_em, cartas, erro }
	const xmls = new Map(); // chave → XML informado pelo teste
	const conf = { modo: 'autorizar', contingencia: true };
	let protocolo = 141260000012345;

	const nfeProc = (n) => {
		if (n.xml) {
			const nfe = elemento(n.xml, 'NFe');
			return `<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="${NS_NFE}" versao="4.00">${nfe}<protNFe versao="4.00"><infProt><tpAmb>2</tpAmb><chNFe>${n.chave}</chNFe><dhRecbto>${new Date().toISOString()}</dhRecbto><nProt>${n.protocolo}</nProt><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo></infProt></protNFe></nfeProc>`;
		}
		return `<?xml version="1.0"?><nfeProc><NFe><infNFe><ide><tpEmis>1</tpEmis><dhEmi>${new Date().toISOString()}</dhEmi></ide><total><ICMSTot><vTotTrib>0.00</vTotTrib></ICMSTot></total></infNFe><infNFeSupl><qrCode><![CDATA[${QR_URL}?p=${n.chave}|2|2|1|ABCDEF]]></qrCode><urlChave>${URL_CHAVE}</urlChave></infNFeSupl></NFe><protNFe><infProt><dhRecbto>${new Date().toISOString()}</dhRecbto><nProt>${n.protocolo}</nProt></infProt></protNFe></nfeProc>`;
	};
	const chaveNormal = (cnpj, serie, numero) => {
		const k = `412612${String(cnpj).padStart(14, '0')}65${String(serie).padStart(3, '0')}${String(numero).padStart(9, '0')}1${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
		let soma = 0; let peso = 2;
		for (let i = k.length - 1; i >= 0; i -= 1) { soma += Number(k[i]) * peso; peso = peso === 9 ? 2 : peso + 1; }
		const resto = soma % 11;
		return k + (resto < 2 ? 0 : 11 - resto);
	};

	const notaDaCarta = (chave) => cartas.get(chave) || { situacao: 'autorizada', autorizada_em: new Date(Date.now() - 5 * 86400000).toISOString(), cartas: [], erro: null };
	const semAspas = (t) => String(t || '').replace(/[&<>]/g, ' ');

	const servidor = http.createServer((req, res) => {
		let corpo = '';
		req.on('data', (d) => { corpo += d; });
		req.on('end', () => {
			const u = new URL(req.url, 'http://x');
			const p = u.pathname;
			let j = {};
			try { j = corpo ? JSON.parse(corpo) : {}; } catch (e) { j = {}; }
			chamadas.push({ metodo: req.method, caminho: req.url, quando: new Date().toISOString() });
			const json = (st, o) => { res.writeHead(st, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
			let m;
			if (p === '/_simular/configurar') { Object.assign(conf, j); return json(200, conf); }
			if (p === '/_simular/estado') return json(200, { conf, notas: [...notas.values()].map(({ xml, ...n }) => n), chamadas });
			if (p === '/_simular/limpar') { notas.clear(); inutilizadas.clear(); xmls.clear(); cartas.clear(); chamadas.length = 0; return json(200, {}); }
			if (p === '/_simular/xml') { xmls.set(String(j.chave), String(j.xml || '')); return json(200, {}); }
			if (p === '/_simular/carta') { cartas.set(String(j.chave), { ...notaDaCarta(String(j.chave)), ...j }); return json(200, {}); }
			if (!req.headers['x-api-key']) return json(401, { sucesso: false, erro: 'X-API-Key ausente' });

			if ((m = p.match(/^\/api\/v1\/emitentes\/(\d+)\/nfce$/))) return json(200, { sucesso: true, ambiente: 'homologacao' });
			if ((m = p.match(/^\/api\/v1\/emitentes\/(\d+)\/nfce\/contingencia$/))) {
				if (!conf.contingencia) return json(404, { erro: 'Rota não encontrada', sucesso: false });
				return json(200, { sucesso: true, ambiente: 'homologacao', tp_amb: '2', uf: 'PR', qrcode_url: QR_URL, url_chave: URL_CHAVE, versao_qrcode: '2', resp_tec: { cnpj: '11222333000181', contato: 'Suporte Demo', email: 'suporte@demo.com.br', fone: '4433334444' } });
			}
			if ((m = p.match(/^\/api\/v1\/nfe\/(\d{44})\/(sefaz|cce)$/)) && !conf.sysnf_antigo) {
				const chave = m[1];
				const n = notaDaCarta(chave);
				if (n.situacao === 'nao_consta') return json(404, { sucesso: false, codigo: 'nao_consta', erro: 'A SEFAZ não tem uma NF-e com esta chave.', cStat: '217' });
				if (n.situacao === 'sem_resposta') return json(503, { sucesso: false, codigo: 'sefaz_sem_resposta', erro: 'Tempo esgotado ao falar com a SEFAZ' });
				const proxima = 1 + Math.max(0, ...n.cartas.map((c) => c.sequencia));
				if (m[2] === 'sefaz') return json(200, { sucesso: true, chave_acesso: chave, ambiente: 'homologacao', situacao: n.situacao, cStat: '100', protocolo: '141260000000010', data_autorizacao: n.autorizada_em, cartas: n.cartas, proxima_sequencia: proxima });
				if (n.situacao !== 'autorizada') return json(409, { sucesso: false, codigo: 'situacao_invalida', erro: `NF-e ${chave} está '${n.situacao}'.` });
				if (n.erro === 'recusar') return json(400, { sucesso: false, codigo: 'cce_recusada', erro: '501 - Rejeicao: Prazo de envio da carta de correcao superior ao previsto', cStat: '501' });
				if (n.erro === 'repetida') return json(400, { sucesso: false, codigo: 'cce_recusada', erro: '573 - Rejeicao: Duplicidade de Evento', cStat: '573' });
				if (n.erro === 'sem_resposta') return json(400, { sucesso: false, codigo: 'cce_recusada', erro: 'Tempo esgotado ao falar com a SEFAZ' });
				const c = { sequencia: proxima, correcao: j.correcao, protocolo: String(protocolo += 1), data: new Date().toISOString() };
				cartas.set(chave, { ...n, cartas: [...n.cartas, c] });
				const xml = `<?xml version="1.0" encoding="UTF-8"?><procEventoNFe xmlns="${NS_NFE}" versao="1.00"><evento versao="1.00"><infEvento Id="ID110110${chave}${String(proxima).padStart(2, '0')}"><tpAmb>2</tpAmb><chNFe>${chave}</chNFe><dhEvento>${c.data}</dhEvento><tpEvento>110110</tpEvento><nSeqEvento>${proxima}</nSeqEvento><detEvento versao="1.00"><descEvento>Carta de Correcao</descEvento><xCorrecao>${semAspas(j.correcao)}</xCorrecao></detEvento></infEvento></evento><retEvento versao="1.00"><infEvento><tpAmb>2</tpAmb><cStat>135</cStat><chNFe>${chave}</chNFe><nSeqEvento>${proxima}</nSeqEvento><dhRegEvento>${c.data}</dhRegEvento><nProt>${c.protocolo}</nProt></infEvento></retEvento></procEventoNFe>`;
				return json(200, { sucesso: true, chave_acesso: chave, sequencia: proxima, protocolo: c.protocolo, cStat: '135', mensagem: '135 - Evento registrado e vinculado a NF-e', ambiente: 'homologacao', xml });
			}
			if ((m = p.match(/^\/api\/v1\/(nfe|nfce)\/inutilizar$/)) && req.method === 'POST') {
				if (conf.modo === 'pendente') { res.destroy(); return undefined; }
				if (conf.modo === 'rejeitar') return json(400, { sucesso: false, codigo: 'inutilizacao_recusada', erro: '241 - Rejeicao: Um numero da faixa ja foi utilizado', cStat: '241' });
				const nove = (n) => String(n).padStart(9, '0');
				const id = `ID41${String(j.ano || new Date().getFullYear()).slice(-2)}${j.empresa_cnpj}${m[1] === 'nfe' ? '55' : '65'}${String(j.serie).padStart(3, '0')}${nove(j.numero_inicial)}${nove(j.numero_final)}`;
				if (inutilizadas.has(id)) return json(400, { sucesso: false, codigo: 'inutilizacao_recusada', erro: '563 - Rejeicao: Ja existe pedido de Inutilizacao com a mesma faixa de inutilizacao', cStat: '563' });
				inutilizadas.add(id);
				const nProt = String(protocolo += 1);
				const xml = `<?xml version="1.0" encoding="UTF-8"?><ProcInutNFe xmlns="${NS_NFE}" versao="4.00"><inutNFe versao="4.00"><infInut Id="${id}"><xJust>${String(j.justificativa || '').replace(/[&<>]/g, ' ')}</xJust></infInut></inutNFe><retInutNFe versao="4.00"><infInut><cStat>102</cStat><nProt>${nProt}</nProt></infInut></retInutNFe></ProcInutNFe>`;
				return json(200, { sucesso: true, cStat: '102', mensagem: '102 - Inutilizacao de numero homologado', protocolo: nProt, ambiente: 'homologacao', id_inutilizacao: id, xml });
			}
			if (p === '/api/v1/sefaz/status') {
				const modelo = conf.sysnf_antigo ? 'nfce' : u.searchParams.get('modelo') || 'nfce';
				const uf = u.searchParams.get('uf');
				const cStat = (conf.sefaz || {})[modelo] || '107';
				const base = { uf, emitente_cnpj: u.searchParams.get('cnpj'), ...(conf.sysnf_antigo ? {} : { modelo, ambiente: 'homologacao' }) };
				if (cStat === 'sem_resposta') return json(503, { sucesso: false, ...base, mensagem: 'Tempo esgotado ao falar com a SEFAZ', dados: { uf } });
				const xMotivo = { 107: 'Servico em Operacao', 108: 'Servico Paralisado Momentaneamente (curto prazo)', 109: 'Servico Paralisado sem Previsao' }[cStat] || 'Rejeicao: teste do simulador';
				return json(cStat === '107' ? 200 : 503, { sucesso: cStat === '107', ...base, mensagem: `${cStat} - ${xMotivo}`, dados: { uf, autorizador: uf, ambiente: 'homologacao', cStat, xMotivo, previsao_retorno: cStat === '107' ? null : conf.previsao_retorno || null, observacao: null } });
			}
			if (p === '/api/v1/emitir' && req.method === 'POST') {
				const chave = chaveNormal(j.empresa_cnpj || '0', j.serie || 1, j.numero || 1);
				const n = { chave, numero: Number(j.numero), serie: Number(j.serie), cnpj: j.empresa_cnpj, protocolo: String(protocolo += 1) };
				if (conf.modo === 'rejeitar') { n.situacao = 'nao_consta'; notas.set(chave, n); return json(200, { situacao: 'rejeitada', chave_acesso: chave, cStat: '702', mensagem: 'Rejeição: teste do simulador' }); }
				if (conf.modo === 'pendente') { n.situacao = 'autorizada'; notas.set(chave, n); res.destroy(); return undefined; }
				n.situacao = 'autorizada'; notas.set(chave, n);
				return json(200, { sucesso: true, situacao: 'autorizada', chave_acesso: chave, protocolo: n.protocolo });
			}
			if (p === '/api/v1/nfce/contingencia' && req.method === 'POST') {
				if (!conf.contingencia) return json(404, { erro: 'Rota não encontrada', sucesso: false });
				const chave = String(j.chave_acesso || '');
				const ja = notas.get(chave);
				if (ja) return json(200, { sucesso: true, situacao: ja.situacao === 'nao_consta' ? 'rejeitada' : ja.situacao, chave_acesso: chave, protocolo: ja.protocolo, reenvio_idempotente: true });
				const outra = [...notas.values()].find((n) => n.numero === Number(j.numero) && n.serie === Number(j.serie) && n.cnpj === j.empresa_cnpj);
				if (outra) return json(409, { sucesso: false, codigo: 'numero_ja_utilizado', erro: 'Número já utilizado', chave_acesso: outra.chave });
				const xml = String(j.xml || '');
				const erros = [];
				if (!xml.includes(`Id="NFe${chave}"`)) erros.push({ codigo: 'chave_divergente', descricao: 'A chave do XML não é a informada' });
				if (tag(xml, 'tpEmis') !== '9') erros.push({ codigo: 'tpemis', descricao: 'O XML não é de contingência offline (tpEmis 9)' });
				for (const e of conferirAssinatura(xml)) erros.push({ codigo: 'assinatura_invalida', descricao: e });
				if (erros.length) return json(422, { sucesso: false, codigo: 'xml_invalido', erro: 'XML recusado', erros });
				const n = { chave, numero: Number(j.numero), serie: Number(j.serie), cnpj: j.empresa_cnpj, contingencia: true, xml, protocolo: String(protocolo += 1) };
				if (conf.modo === 'rejeitar') { n.situacao = 'nao_consta'; notas.set(chave, n); return json(200, { sucesso: true, situacao: 'rejeitada', chave_acesso: chave, cStat: '702', mensagem: 'Rejeição: teste do simulador' }); }
				if (conf.modo === 'pendente') { n.situacao = 'pendente'; notas.set(chave, n); return json(202, { sucesso: true, situacao: 'pendente', chave_acesso: chave }); }
				n.situacao = 'autorizada'; notas.set(chave, n);
				return json(200, { sucesso: true, situacao: 'autorizada', chave_acesso: chave, protocolo: n.protocolo, cStat: '100', mensagem: 'Autorizado o uso da NF-e', xml: nfeProc(n) });
			}
			if ((m = p.match(/^\/api\/v1\/(?:nfe|nfce|nfse\/chave)\/(\d{44}|\d{50})\/pdf$/))) {
				res.writeHead(200, { 'content-type': 'application/pdf' });
				return res.end(pdfExemplo(`Documento de exemplo ${m[1]}`));
			}
			if ((m = p.match(/^\/api\/v1\/(?:nfe|nfce|nfse\/chave)\/(\d{44}|\d{50})\/xml$/)) && (xmls.has(m[1]) || !p.includes('/nfce/'))) {
				if (!xmls.get(m[1])) return json(404, { sucesso: false, codigo: 'nao_encontrada', erro: 'Documento não encontrado' });
				res.writeHead(200, { 'content-type': 'application/xml' });
				return res.end(xmls.get(m[1]));
			}
			if ((m = p.match(/^\/api\/v1\/nfce\/(\d{44})\/xml$/))) {
				const n = notas.get(m[1]);
				if (!n || n.situacao === 'nao_consta') return json(404, { sucesso: false, erro: 'não encontrada' });
				res.writeHead(200, { 'content-type': 'application/xml' });
				return res.end(nfeProc(n));
			}
			if (p === '/api/v1/consultar') {
				const n = [...notas.values()].find((x) => String(x.numero) === u.searchParams.get('numero'));
				return n ? json(200, { sucesso: true, chave_acesso: n.chave }) : json(404, { sucesso: false, erro: 'não encontrada' });
			}
			if (p === '/api/v1/consultar-sefaz') {
				const n = notas.get(u.searchParams.get('chave'));
				if (!n || n.situacao === 'nao_consta') return json(404, { sucesso: false, situacao: 'nao_consta', sefaz: { cStat: '217', xMotivo: 'NF-e não consta na base' } });
				return json(200, { sucesso: true, situacao: n.situacao, protocolo: n.protocolo, sefaz: { cStat: n.situacao === 'cancelada' ? '101' : '100' } });
			}
			if ((m = p.match(/^\/api\/v1\/cancelar\/(\d+)$/))) {
				const n = [...notas.values()].find((x) => String(x.numero) === m[1]);
				if (!n) return json(404, { sucesso: false, erro: 'não encontrada' });
				n.situacao = 'cancelada';
				return json(200, { sucesso: true, situacao: 'cancelada', protocolo: String(protocolo += 1) });
			}
			return json(404, { erro: 'Rota não encontrada', sucesso: false });
		});
	});

	return {
		notas, chamadas, conf,
		ouvir: (porta = 3049) => new Promise((ok) => { servidor.listen(porta, '127.0.0.1', () => ok(servidor.address().port)); }),
		fechar: () => new Promise((ok) => servidor.close(() => ok())),
	};
}

module.exports = { criar, conferirAssinatura, canonico };

if (require.main === module) {
	const porta = Number(process.argv[2]) || 3049;
	criar().ouvir(porta).then((p) => console.log(`SysNF simulado em http://127.0.0.1:${p}`));
}
