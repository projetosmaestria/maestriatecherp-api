// Simulador da SEFAZ (Distribuição DF-e de NF-e e CT-e e recepção de eventos) para o ambiente demo e os testes.
// Dados FICTÍCIOS; nada sai da máquina. Nenhum teste nem o demo chama a SEFAZ de verdade (nem homologação).
// Sobe junto com a API demo (subir.sh), que aponta DFE_URL_* para cá. HTTPS com certificado de servidor autoassinado
// gerado na hora e TLS mútuo: a requisição sem certificado de cliente recebe 403 (como a SEFAZ).
// Sozinho: node demo/sefaz_dfe_simulado.js [porta]   (padrão 3092; a 3095 é do iFood simulado do módulo Food)
// Nos testes: const sim = require('./demo/sefaz_dfe_simulado').criar(); await sim.ouvir(0); sim.url ... sim.fechar()
//
// Rotas imitadas (mensagens SOAP 1.2 da NT 2014.002 / NT 2015.002 e dos leiautes de evento):
//   POST /NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx   distNSU (lotes de até 50; 138 / 137), consChNFe (procNFe só depois de
//                                                       ciência ou confirmação; senão 640), consNSU
//   POST /CTeDistribuicaoDFe/CTeDistribuicaoDFe.asmx   distNSU (procCTe e cancelamento)
//   POST /NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx   envEvento (confere a assinatura de cada evento; 135, 573 duplicidade,
//                                                       595 sem justificativa no 210240, 297 assinatura inválida, 596 fora
//                                                       do prazo — ciência 10 dias e conclusivas 90/180 dias da autorização,
//                                                       NT 2020.001 regra H03 —, 655 ciência depois da conclusiva)
//   POST /CTeRecepcaoEventoV4/CTeRecepcaoEventoV4.asmx eventoCTe 610110 (135; 573; 596 depois de 45 dias da autorização)
//   GET  <qualquer .asmx>?wsdl                         200 (usado pelo "Testar conexão")
// Controle (só do simulador; sem certificado de cliente):
//   GET  /_simulador/estado      configuração, eventos registrados, últimas 50 chamadas e CNPJs atendidos
//   POST /_simulador/config      { bloquear656, falhar500, demorarMs, semDocumentos } (mescla com a configuração atual)
//   POST /_simulador/reiniciar   volta ao estado inicial (documentos gerados de novo a partir de hoje)
// Os documentos de cada CNPJ são gerados na hora, com datas relativas a hoje (documentosDe); não há rota para acrescentar
// documentos. Requisições de controle não exigem certificado (só a SEFAZ imitada exige).
const https = require('https');
const zlib = require('zlib');
const forge = require('node-forge');

const DIA = 86400000;
const NS_NFE = 'http://www.portalfiscal.inf.br/nfe';
const NS_CTE = 'http://www.portalfiscal.inf.br/cte';

const pad = (v, n) => String(v).padStart(n, '0');
const dv11 = (base) => { let peso = 2; let soma = 0; for (let i = base.length - 1; i >= 0; i -= 1) { soma += Number(base[i]) * peso; peso = peso === 9 ? 2 : peso + 1; } const r = soma % 11; return r < 2 ? 0 : 11 - r; };
const cnpjFicticio = (raiz, filial = 1) => {
	const base = `${pad(raiz, 8)}${pad(filial, 4)}`;
	const d1 = (() => { const p = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]; const s = base.split('').reduce((a, d, i) => a + Number(d) * p[i], 0); const r = s % 11; return r < 2 ? 0 : 11 - r; })();
	const d2 = (() => { const p = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]; const s = `${base}${d1}`.split('').reduce((a, d, i) => a + Number(d) * p[i], 0); const r = s % 11; return r < 2 ? 0 : 11 - r; })();
	return `${base}${d1}${d2}`;
};
function chave({ uf = 41, data = new Date(), cnpj, modelo = 55, serie = 1, numero, codigo = 12345678 }) {
	const base = `${pad(uf, 2)}${String(data.getFullYear()).slice(2)}${pad(data.getMonth() + 1, 2)}${pad(cnpj, 14)}${pad(modelo, 2)}${pad(serie, 3)}${pad(numero, 9)}1${pad(codigo, 8)}`;
	return `${base}${dv11(base)}`;
}
const fuso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1, 2)}-${pad(d.getDate(), 2)}T${pad(d.getHours(), 2)}:${pad(d.getMinutes(), 2)}:${pad(d.getSeconds(), 2)}-03:00`;
const esc = (t) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const gz64 = (xml) => zlib.gzipSync(Buffer.from(xml, 'utf8')).toString('base64');
const tag = (xml, nome) => { const m = String(xml).match(new RegExp(`<(?:\\w+:)?${nome}[^>]*>([\\s\\S]*?)</(?:\\w+:)?${nome}>`)); return m ? m[1].trim() : ''; };

// Emitentes fictícios (fornecedores de exemplo; o primeiro também existe no cadastro de fornecedores do demo)
const EMITENTES = [
	{ cnpj: '14807050000190', nome: 'Brilho Materiais Elétricos Ltda', ie: '9012345678', uf: 41 }, // fornecedor 4 do demo
	{ cnpj: cnpjFicticio(87654321), nome: 'Metalúrgica Vale Verde S.A.', ie: '1234567890', uf: 35 },
	{ cnpj: cnpjFicticio(76543210), nome: 'Papelaria Central do Sul Ltda', ie: '5566778899', uf: 42 },
	{ cnpj: cnpjFicticio(65432109), nome: 'Combustíveis Estrada Real Ltda', ie: '1122334455', uf: 31 },
];
const TRANSPORTADORAS = [
	{ cnpj: cnpjFicticio(54321098), nome: 'Transportes Rota Segura Ltda', ie: '4455667788', uf: 41, sigla: 'PR' },
	{ cnpj: cnpjFicticio(43210987), nome: 'Expresso Litoral Cargas Ltda', ie: '3344556677', uf: 35, sigla: 'SP' },
];
const PRODUTOS = [
	{ cProd: 'CAB-2.5', cEAN: 'SEM GTIN', xProd: 'Cabo flexível 2,5 mm azul (rolo 100 m)', NCM: '85444900', uCom: 'RL', vUn: 189.9 },
	{ cProd: '7891234560012', cEAN: '7891234560012', xProd: 'Disjuntor bipolar 32 A', NCM: '85362000', uCom: 'UN', vUn: 54.3 },
	{ cProd: 'TOM-10A', cEAN: 'SEM GTIN', xProd: 'Tomada 2P+T 10 A branca', NCM: '85366910', uCom: 'UN', vUn: 8.75 },
	{ cProd: 'PAP-A4', cEAN: '7899988877766', xProd: 'Papel sulfite A4 75 g (caixa com 10)', NCM: '48025610', uCom: 'CX', vUn: 239.0 },
];

function resNFe(d) {
	return `<resNFe xmlns="${NS_NFE}" versao="1.01"><chNFe>${d.chave}</chNFe><CNPJ>${d.emit.cnpj}</CNPJ><xNome>${esc(d.emit.nome)}</xNome><IE>${d.emit.ie}</IE><dhEmi>${fuso(d.emissao)}</dhEmi><tpNF>1</tpNF><vNF>${d.valor.toFixed(2)}</vNF><digVal>ZmljdGljaW8=</digVal><dhRecbto>${fuso(d.autorizacao)}</dhRecbto><nProt>${d.protocolo}</nProt><cSitNFe>${d.cancelada ? 3 : 1}</cSitNFe></resNFe>`;
}

function procNFe(d, dest) {
	const itens = d.itens.map((p, i) => `<det nItem="${i + 1}"><prod><cProd>${esc(p.cProd)}</cProd><cEAN>${p.cEAN}</cEAN><xProd>${esc(p.xProd)}</xProd><NCM>${p.NCM}</NCM><CFOP>5102</CFOP><uCom>${p.uCom}</uCom><qCom>${p.q.toFixed(4)}</qCom><vUnCom>${p.vUn.toFixed(2)}</vUnCom><vProd>${(p.q * p.vUn).toFixed(2)}</vProd><cEANTrib>${p.cEAN}</cEANTrib><uTrib>${p.uCom}</uTrib><qTrib>${p.q.toFixed(4)}</qTrib><vUnTrib>${p.vUn.toFixed(2)}</vUnTrib><indTot>1</indTot></prod><imposto><ICMS><ICMS00><orig>0</orig><CST>00</CST><modBC>3</modBC><vBC>${(p.q * p.vUn).toFixed(2)}</vBC><pICMS>12.00</pICMS><vICMS>${(p.q * p.vUn * 0.12).toFixed(2)}</vICMS></ICMS00></ICMS></imposto></det>`).join('');
	const total = d.valor.toFixed(2);
	return `<nfeProc xmlns="${NS_NFE}" versao="4.00"><NFe xmlns="${NS_NFE}"><infNFe Id="NFe${d.chave}" versao="4.00"><ide><cUF>${d.emit.uf}</cUF><cNF>12345678</cNF><natOp>Venda de mercadoria</natOp><mod>55</mod><serie>1</serie><nNF>${d.numero}</nNF><dhEmi>${fuso(d.emissao)}</dhEmi><tpNF>1</tpNF><idDest>1</idDest><cMunFG>4106902</cMunFG><tpImp>1</tpImp><tpEmis>1</tpEmis><cDV>${d.chave.slice(-1)}</cDV><tpAmb>2</tpAmb><finNFe>1</finNFe><indFinal>0</indFinal><indPres>1</indPres><procEmi>0</procEmi><verProc>SIMULADOR</verProc></ide>`
		+ `<emit><CNPJ>${d.emit.cnpj}</CNPJ><xNome>${esc(d.emit.nome)}</xNome><enderEmit><xLgr>Rua das Indústrias</xLgr><nro>100</nro><xBairro>Distrito Industrial</xBairro><cMun>4106902</cMun><xMun>Curitiba</xMun><UF>PR</UF><CEP>81000000</CEP></enderEmit><IE>${d.emit.ie}</IE><CRT>3</CRT></emit>`
		+ `<dest><CNPJ>${dest}</CNPJ><xNome>NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL</xNome><enderDest><xLgr>Avenida Exemplo</xLgr><nro>200</nro><xBairro>Centro</xBairro><cMun>4106902</cMun><xMun>Curitiba</xMun><UF>PR</UF><CEP>80000000</CEP></enderDest><indIEDest>1</indIEDest><IE>1010101010</IE></dest>`
		+ `${itens}<total><ICMSTot><vBC>${total}</vBC><vICMS>${(d.valor * 0.12).toFixed(2)}</vICMS><vICMSDeson>0.00</vICMSDeson><vFCP>0.00</vFCP><vBCST>0.00</vBCST><vST>0.00</vST><vFCPST>0.00</vFCPST><vFCPSTRet>0.00</vFCPSTRet><vProd>${total}</vProd><vFrete>0.00</vFrete><vSeg>0.00</vSeg><vDesc>0.00</vDesc><vII>0.00</vII><vIPI>0.00</vIPI><vIPIDevol>0.00</vIPIDevol><vPIS>0.00</vPIS><vCOFINS>0.00</vCOFINS><vOutro>0.00</vOutro><vNF>${total}</vNF></ICMSTot></total>`
		+ `<transp><modFrete>0</modFrete></transp><pag><detPag><tPag>15</tPag><vPag>${total}</vPag></detPag></pag><infAdic><infCpl>Documento ficticio gerado pelo simulador do SAX Web.</infCpl></infAdic></infNFe></NFe>`
		+ `<protNFe versao="4.00"><infProt><tpAmb>2</tpAmb><verAplic>SIMULADOR</verAplic><chNFe>${d.chave}</chNFe><dhRecbto>${fuso(d.autorizacao)}</dhRecbto><nProt>${d.protocolo}</nProt><digVal>ZmljdGljaW8=</digVal><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo></infProt></protNFe></nfeProc>`;
}

function resEventoCancelamento(d) {
	return `<resEvento xmlns="${NS_NFE}" versao="1.01"><cOrgao>${d.emit.uf}</cOrgao><CNPJ>${d.emit.cnpj}</CNPJ><chNFe>${d.chave}</chNFe><dhEvento>${fuso(d.canceladaEm)}</dhEvento><tpEvento>110111</tpEvento><nSeqEvento>1</nSeqEvento><xEvento>Cancelamento</xEvento><dhRecbto>${fuso(d.canceladaEm)}</dhRecbto><nProt>1${d.protocolo.slice(1)}</nProt></resEvento>`;
}

function procCTe(d, tomador) {
	const docs = d.nfes.map((c) => `<infNFe><chave>${c}</chave></infNFe>`).join('');
	return `<cteProc xmlns="${NS_CTE}" versao="4.00"><CTe xmlns="${NS_CTE}"><infCte Id="CTe${d.chave}" versao="4.00"><ide><cUF>${d.emit.uf}</cUF><cCT>12345678</cCT><CFOP>5353</CFOP><natOp>Prestação de serviço de transporte</natOp><mod>57</mod><serie>1</serie><nCT>${d.numero}</nCT><dhEmi>${fuso(d.emissao)}</dhEmi><tpImp>1</tpImp><tpEmis>1</tpEmis><cDV>${d.chave.slice(-1)}</cDV><tpAmb>2</tpAmb><tpCTe>0</tpCTe><procEmi>0</procEmi><verProc>SIMULADOR</verProc><cMunEnv>4106902</cMunEnv><xMunEnv>Curitiba</xMunEnv><UFEnv>PR</UFEnv><modal>01</modal><tpServ>0</tpServ><cMunIni>3550308</cMunIni><xMunIni>São Paulo</xMunIni><UFIni>SP</UFIni><cMunFim>4106902</cMunFim><xMunFim>Curitiba</xMunFim><UFFim>PR</UFFim><retira>1</retira><indIEToma>1</indIEToma><toma3><toma>3</toma></toma3></ide>`
		+ `<emit><CNPJ>${d.emit.cnpj}</CNPJ><IE>${d.emit.ie}</IE><xNome>${esc(d.emit.nome)}</xNome><enderEmit><xLgr>Rodovia BR 116</xLgr><nro>5000</nro><xBairro>Industrial</xBairro><cMun>4106902</cMun><xMun>Curitiba</xMun><UF>${d.emit.sigla}</UF></enderEmit><CRT>3</CRT></emit>`
		+ `<rem><CNPJ>${d.rem.cnpj}</CNPJ><IE>${d.rem.ie}</IE><xNome>${esc(d.rem.nome)}</xNome></rem><dest><CNPJ>${tomador}</CNPJ><IE>1010101010</IE><xNome>CT-E EMITIDO EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL</xNome></dest>`
		+ `<vPrest><vTPrest>${d.valor.toFixed(2)}</vTPrest><vRec>${d.valor.toFixed(2)}</vRec><Comp><xNome>FRETE PESO</xNome><vComp>${(d.valor - 20).toFixed(2)}</vComp></Comp><Comp><xNome>PEDAGIO</xNome><vComp>20.00</vComp></Comp></vPrest><imp><ICMS><ICMS00><CST>00</CST><vBC>${d.valor.toFixed(2)}</vBC><pICMS>12.00</pICMS><vICMS>${(d.valor * 0.12).toFixed(2)}</vICMS></ICMS00></ICMS></imp>`
		+ `<infCTeNorm><infCarga><vCarga>${(d.valor * 20).toFixed(2)}</vCarga><proPred>Materiais elétricos</proPred><infQ><cUnid>01</cUnid><tpMed>PESO REAL</tpMed><qCarga>${(d.valor / 5).toFixed(4)}</qCarga></infQ></infCarga><infDoc>${docs}</infDoc></infCTeNorm></infCte></CTe>`
		+ `<protCTe versao="4.00"><infProt><tpAmb>2</tpAmb><verAplic>SIMULADOR</verAplic><chCTe>${d.chave}</chCTe><dhRecbto>${fuso(d.autorizacao)}</dhRecbto><nProt>${d.protocolo}</nProt><cStat>100</cStat><xMotivo>Autorizado o uso do CT-e</xMotivo></infProt></protCTe></cteProc>`;
}

function procEventoCteCancelamento(d) {
	return `<procEventoCTe xmlns="${NS_CTE}" versao="4.00"><eventoCTe versao="4.00"><infEvento Id="ID110111${d.chave}001"><cOrgao>${d.emit.uf}</cOrgao><tpAmb>2</tpAmb><CNPJ>${d.emit.cnpj}</CNPJ><chCTe>${d.chave}</chCTe><dhEvento>${fuso(d.canceladaEm)}</dhEvento><tpEvento>110111</tpEvento><nSeqEvento>1</nSeqEvento><detEvento versaoEvento="4.00"><evCancCTe><descEvento>Cancelamento</descEvento><nProt>${d.protocolo}</nProt><xJust>Cancelado pelo simulador</xJust></evCancCTe></detEvento></infEvento></eventoCTe><retEventoCTe versao="4.00"><infEvento><tpAmb>2</tpAmb><cStat>135</cStat><xMotivo>Evento registrado e vinculado ao CT-e</xMotivo><chCTe>${d.chave}</chCTe><tpEvento>110111</tpEvento><nProt>1${d.protocolo.slice(1)}</nProt></infEvento></retEventoCTe></procEventoCTe>`;
}

/** Documentos fictícios de um destinatário (CNPJ). Datas relativas a hoje, com prazos perto de vencer. */
function documentosDe(cnpj, hoje = new Date()) {
	const dias = (n) => new Date(hoje.getTime() - n * DIA);
	const nfe = [];
	const ofsNfe = [1, 2, 3, 5, 6, 8, 12, 20, 40, 78, 85, 3, 15];
	ofsNfe.forEach((o, i) => {
		const emit = EMITENTES[i % EMITENTES.length];
		const itens = [PRODUTOS[i % 4], PRODUTOS[(i + 1) % 4]].map((p, k) => ({ ...p, q: 2 + ((i + k) % 5) }));
		const valor = Math.round(itens.reduce((s, p) => s + p.q * p.vUn, 0) * 100) / 100;
		const numero = 1000 + i;
		const d = { tipo: 'NFE', emit, numero, emissao: dias(o), autorizacao: new Date(dias(o).getTime() + 3600000), valor, itens, protocolo: `14126${pad(numero, 10)}`,
			chave: chave({ uf: emit.uf, data: dias(o), cnpj: emit.cnpj, numero }) };
		if (i === 11) { d.cancelada = true; d.canceladaEm = new Date(d.autorizacao.getTime() + 7200000); }
		nfe.push(d);
	});
	const cte = [];
	[1, 2, 4, 9, 30, 44].forEach((o, i) => {
		const emit = TRANSPORTADORAS[i % 2];
		const numero = 500 + i;
		const d = { tipo: 'CTE', emit, rem: EMITENTES[i % EMITENTES.length], numero, emissao: dias(o), autorizacao: new Date(dias(o).getTime() + 1800000), valor: 120 + i * 37.5,
			protocolo: `24126${pad(numero, 10)}`, chave: chave({ uf: emit.uf, data: dias(o), cnpj: emit.cnpj, modelo: 57, numero }), nfes: nfe.slice(i, i + 2).map((n) => n.chave) };
		if (i === 4) { d.cancelada = true; d.canceladaEm = new Date(d.autorizacao.getTime() + 7200000); }
		cte.push(d);
	});
	return { nfe, cte, cnpj };
}

/** Itens da fila de distribuição (NSU sequencial por CNPJ e tipo). */
function montarFila(docs, tipo) {
	const fila = [];
	if (tipo === 'NFE') {
		docs.nfe.forEach((d, i) => {
			// Duas notas já chegam completas (o emitente mandou o XML ao destinatário)
			if (i < 2) fila.push({ schema: 'procNFe_v4.00.xsd', xml: () => procNFe(d, docs.cnpj), chave: d.chave });
			else fila.push({ schema: 'resNFe_v1.01.xsd', xml: () => resNFe(d), chave: d.chave });
			if (d.cancelada) fila.push({ schema: 'resEvento_v1.01.xsd', xml: () => resEventoCancelamento(d), chave: d.chave });
		});
	} else {
		docs.cte.forEach((d) => {
			fila.push({ schema: 'procCTe_v4.00.xsd', xml: () => procCTe(d, docs.cnpj), chave: d.chave });
			if (d.cancelada) fila.push({ schema: 'procEventoCTe_v4.00.xsd', xml: () => procEventoCteCancelamento(d), chave: d.chave });
		});
	}
	return fila.map((f, i) => ({ ...f, nsu: i + 1 }));
}

function envelope(corpo) {
	return `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body>${corpo}</soap:Body></soap:Envelope>`;
}

function certificadoServidor() {
	const chaves = forge.pki.rsa.generateKeyPair({ bits: 2048, e: 0x10001 });
	const cert = forge.pki.createCertificate();
	cert.publicKey = chaves.publicKey;
	cert.serialNumber = '01';
	cert.validity.notBefore = new Date(Date.now() - DIA);
	cert.validity.notAfter = new Date(Date.now() + 365 * DIA);
	const nome = [{ name: 'commonName', value: 'localhost' }, { name: 'organizationName', value: 'Simulador SEFAZ SAX Web' }];
	cert.setSubject(nome);
	cert.setIssuer(nome);
	cert.sign(chaves.privateKey, forge.md.sha256.create());
	return { key: forge.pki.privateKeyToPem(chaves.privateKey), cert: forge.pki.certificateToPem(cert) };
}

function criar({ hoje = () => new Date() } = {}) {
	const estado = { config: {}, destinatarios: new Map(), eventos: [], chamadas: [] };
	const reiniciar = () => { estado.config = {}; estado.destinatarios = new Map(); estado.eventos = []; estado.chamadas = []; };

	function destinatario(cnpj) {
		const chaveCnpj = String(cnpj);
		if (!estado.destinatarios.has(chaveCnpj)) {
			const docs = documentosDe(chaveCnpj, hoje());
			estado.destinatarios.set(chaveCnpj, { docs, filas: { NFE: montarFila(docs, 'NFE'), CTE: montarFila(docs, 'CTE') }, manifestacoes: new Map() });
		}
		return estado.destinatarios.get(chaveCnpj);
	}

	function distribuicao(tipo, corpo, res) {
		const ns = tipo === 'NFE' ? NS_NFE : NS_CTE;
		const raiz = tipo === 'NFE' ? 'nfeDistDFeInteresseResponse' : 'cteDistDFeInteresseResponse';
		const resultado = tipo === 'NFE' ? 'nfeDistDFeInteresseResult' : 'cteDistDFeInteresseResult';
		const cnpj = tag(corpo, 'CNPJ');
		const tpAmb = tag(corpo, 'tpAmb') || '2';
		const d = destinatario(cnpj);
		const fila = estado.config.semDocumentos ? [] : d.filas[tipo];
		const max = fila.length ? fila[fila.length - 1].nsu : 0;
		const ret = (cStat, xMotivo, ult, docs = []) => envelope(`<${raiz} xmlns="http://www.portalfiscal.inf.br/${tipo === 'NFE' ? 'nfe' : 'cte'}/wsdl/${tipo === 'NFE' ? 'NFe' : 'CTe'}DistribuicaoDFe"><${resultado}><retDistDFeInt xmlns="${ns}" versao="1.01"><tpAmb>${tpAmb}</tpAmb><verAplic>SIMULADOR</verAplic><cStat>${cStat}</cStat><xMotivo>${xMotivo}</xMotivo><dhResp>${fuso(hoje())}</dhResp><ultNSU>${pad(ult, 15)}</ultNSU><maxNSU>${pad(max, 15)}</maxNSU>${docs.length ? `<loteDistDFeInt>${docs.map((x) => `<docZip NSU="${pad(x.nsu, 15)}" schema="${x.schema}">${gz64(typeof x.xml === 'function' ? x.xml() : x.xml)}</docZip>`).join('')}</loteDistDFeInt>` : ''}</retDistDFeInt></${resultado}></${raiz}>`);
		if (estado.config.bloquear656) return res.end(ret(656, 'Rejeição: Consumo Indevido', Number(tag(corpo, 'ultNSU')) || 0));
		const chaveNfe = tag(corpo, 'chNFe');
		if (chaveNfe) {
			const doc = d.docs.nfe.find((x) => x.chave === chaveNfe);
			if (!doc) return res.end(ret(632, 'Rejeição: Solicitação fora de prazo, a NF-e não está mais disponível para download', 0));
			const m = d.manifestacoes.get(chaveNfe) || [];
			if (!m.includes(210210) && !m.includes(210200)) return res.end(ret(640, 'Rejeição: CNPJ/CPF do interessado não possui permissão para consultar esta NF-e', 0));
			return res.end(ret(138, 'Documento localizado', 0, [{ nsu: 0, schema: 'procNFe_v4.00.xsd', xml: procNFe(doc, cnpj) }]));
		}
		const nsuConsulta = tag(corpo, 'NSU');
		if (nsuConsulta) {
			const item = fila.find((x) => x.nsu === Number(nsuConsulta));
			return res.end(item ? ret(138, 'Documento localizado', item.nsu, [item]) : ret(137, 'Nenhum documento localizado', Number(nsuConsulta)));
		}
		const ult = Number(tag(corpo, 'ultNSU')) || 0;
		const proximos = fila.filter((x) => x.nsu > ult).slice(0, 50);
		if (!proximos.length) return res.end(ret(137, 'Nenhum documento localizado', max));
		return res.end(ret(138, 'Documento(s) localizado(s)', proximos[proximos.length - 1].nsu, proximos));
	}

	function conferirAssinatura(xmlEvento) {
		try {
			const { SignedXml } = require('xml-crypto');
			const { DOMParser } = require('@xmldom/xmldom');
			const certB64 = tag(xmlEvento, 'X509Certificate').replace(/\s+/g, '');
			const pem = `-----BEGIN CERTIFICATE-----\n${certB64.match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`;
			const doc = new DOMParser().parseFromString(xmlEvento, 'text/xml');
			const sigNo = doc.getElementsByTagNameNS('http://www.w3.org/2000/09/xmldsig#', 'Signature')[0];
			const sig = new SignedXml({ publicCert: pem });
			sig.loadSignature(sigNo);
			return sig.checkSignature(xmlEvento);
		} catch (e) {
			return false;
		}
	}

	function eventoNfe(corpo, res) {
		const eventos = String(corpo).match(/<evento[\s\S]*?<\/evento>/g) || [];
		const rets = eventos.map((ev) => {
			const ch = tag(ev, 'chNFe');
			const tp = Number(tag(ev, 'tpEvento'));
			const cnpj = tag(ev, 'CNPJ');
			const r = (cStat, xMotivo, nProt = '') => `<retEvento versao="1.00"><infEvento><tpAmb>${tag(ev, 'tpAmb')}</tpAmb><verAplic>SIMULADOR</verAplic><cOrgao>91</cOrgao><cStat>${cStat}</cStat><xMotivo>${xMotivo}</xMotivo><chNFe>${ch}</chNFe><tpEvento>${tp}</tpEvento><nSeqEvento>1</nSeqEvento>${nProt ? `<dhRegEvento>${fuso(hoje())}</dhRegEvento><nProt>${nProt}</nProt>` : ''}</infEvento></retEvento>`;
			if (!conferirAssinatura(ev)) return r(297, 'Rejeição: Assinatura difere do calculado');
			if (tp === 210240 && tag(ev, 'xJust').length < 15) return r(595, 'Rejeição: Obrigatória a informação da justificativa do evento');
			const d = destinatario(cnpj);
			const doc = d.docs.nfe.find((x) => x.chave === ch);
			if (!doc) return r(650, 'Rejeição: Evento de "Ciência da Operação" para NF-e inexistente');
			if (doc.cancelada) return r(650, 'Rejeição: NF-e cancelada');
			const m = d.manifestacoes.get(ch) || [];
			if (m.includes(tp)) return r(573, 'Rejeição: Duplicidade de evento');
			if (tp === 210210 && m.some((x) => x !== 210210)) return r(655, 'Rejeição: Evento de Ciência da Emissão informado após a manifestação final do destinatário');
			const prazo = tp === 210210 ? 10 : (doc.autorizacao < new Date('2026-06-01T00:00:00-03:00') ? 180 : 90);
			if (hoje().getTime() - doc.autorizacao.getTime() > prazo * DIA) return r(596, `Rejeição: Evento apresentado fora do prazo: ${prazo} dias`);
			m.push(tp);
			d.manifestacoes.set(ch, m);
			const nProt = `9${pad(estado.eventos.length + 1, 14)}`;
			estado.eventos.push({ tipo: 'NFE', chave: ch, tpEvento: tp, nProt, justificativa: tag(ev, 'xJust') });
			return r(135, 'Evento registrado e vinculado a NF-e', nProt);
		});
		res.end(envelope(`<nfeResultMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeRecepcaoEvento4"><retEnvEvento xmlns="${NS_NFE}" versao="1.00"><idLote>${tag(corpo, 'idLote')}</idLote><tpAmb>2</tpAmb><verAplic>SIMULADOR</verAplic><cOrgao>91</cOrgao><cStat>128</cStat><xMotivo>Lote de evento processado</xMotivo>${rets.join('')}</retEnvEvento></nfeResultMsg>`));
	}

	function eventoCte(corpo, res) {
		const ev = (String(corpo).match(/<eventoCTe[\s\S]*?<\/eventoCTe>/) || [''])[0];
		const ch = tag(ev, 'chCTe');
		const tp = Number(tag(ev, 'tpEvento'));
		const r = (cStat, xMotivo, nProt = '') => envelope(`<cteRecepcaoEventoResult xmlns="http://www.portalfiscal.inf.br/cte/wsdl/CTeRecepcaoEventoV4"><retEventoCTe xmlns="${NS_CTE}" versao="4.00"><infEvento><tpAmb>2</tpAmb><verAplic>SIMULADOR</verAplic><cOrgao>${tag(ev, 'cOrgao')}</cOrgao><cStat>${cStat}</cStat><xMotivo>${xMotivo}</xMotivo><chCTe>${ch}</chCTe><tpEvento>${tp}</tpEvento><nSeqEvento>1</nSeqEvento>${nProt ? `<dhRegEvento>${fuso(hoje())}</dhRegEvento><nProt>${nProt}</nProt>` : ''}</infEvento></retEventoCTe></cteRecepcaoEventoResult>`);
		if (!conferirAssinatura(ev)) return res.end(r(297, 'Rejeição: Assinatura difere do calculado'));
		if (tp !== 610110) return res.end(r(491, 'Rejeição: O tpEvento informado inválido'));
		const xObs = tag(ev, 'xObs');
		if (xObs.length < 15) return res.end(r(595, 'Rejeição: Obrigatória a informação da observação do evento'));
		const d = destinatario(tag(ev, 'CNPJ'));
		const doc = d.docs.cte.find((x) => x.chave === ch);
		if (!doc) return res.end(r(217, 'Rejeição: CT-e não consta na base de dados da SEFAZ'));
		const m = d.manifestacoes.get(ch) || [];
		if (m.includes(tp)) return res.end(r(573, 'Rejeição: Duplicidade de evento'));
		if (hoje().getTime() - doc.autorizacao.getTime() > 45 * DIA) return res.end(r(596, 'Rejeição: Evento apresentado fora do prazo: 45 dias'));
		m.push(tp);
		d.manifestacoes.set(ch, m);
		const nProt = `8${pad(estado.eventos.length + 1, 14)}`;
		estado.eventos.push({ tipo: 'CTE', chave: ch, tpEvento: tp, nProt, justificativa: xObs });
		return res.end(r(135, 'Evento registrado e vinculado ao CT-e', nProt));
	}

	const { key, cert } = certificadoServidor();
	const servidor = https.createServer({ key, cert, requestCert: true, rejectUnauthorized: false }, (req, res) => {
		const partes = [];
		req.on('data', (p) => partes.push(p));
		req.on('end', () => {
			const corpo = Buffer.concat(partes).toString('utf8');
			const url = new URL(req.url, 'https://localhost');
			const json = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
			if (url.pathname.startsWith('/_simulador/')) {
				if (url.pathname === '/_simulador/estado') return json(200, { config: estado.config, eventos: estado.eventos, chamadas: estado.chamadas.slice(-50), destinatarios: [...estado.destinatarios.keys()] });
				if (url.pathname === '/_simulador/config') { estado.config = { ...estado.config, ...(JSON.parse(corpo || '{}')) }; return json(200, estado.config); }
				if (url.pathname === '/_simulador/reiniciar') { reiniciar(); return json(200, { ok: true }); }
				return json(404, { erro: 'rota do simulador desconhecida' });
			}
			const certCliente = req.socket.getPeerCertificate && req.socket.getPeerCertificate();
			if (!certCliente || !Object.keys(certCliente).length) { res.writeHead(403, { 'Content-Type': 'text/html' }); return res.end('<html><body>403 - Certificado de cliente obrigatório</body></html>'); }
			estado.chamadas.push({ quando: new Date().toISOString(), metodo: req.method, rota: url.pathname, cliente: certCliente.subject && certCliente.subject.CN });
			const responder = () => {
				if (req.method === 'GET' && url.search.toLowerCase().includes('wsdl')) { res.writeHead(200, { 'Content-Type': 'text/xml' }); return res.end('<?xml version="1.0"?><definitions name="SimuladorSefaz"/>'); }
				if (estado.config.falhar500) { res.writeHead(500, { 'Content-Type': 'text/plain' }); return res.end('erro simulado'); }
				res.writeHead(200, { 'Content-Type': 'application/soap+xml; charset=utf-8' });
				if (url.pathname.includes('NFeDistribuicaoDFe')) return distribuicao('NFE', corpo, res);
				if (url.pathname.includes('CTeDistribuicaoDFe')) return distribuicao('CTE', corpo, res);
				if (url.pathname.includes('NFeRecepcaoEvento')) return eventoNfe(corpo, res);
				if (url.pathname.includes('CTeRecepcaoEvento')) return eventoCte(corpo, res);
				res.writeHead(404);
				return res.end();
			};
			if (estado.config.demorarMs) setTimeout(responder, Number(estado.config.demorarMs));
			else responder();
		});
	});

	return {
		estado, reiniciar, destinatario, servidor,
		get url() { const a = servidor.address(); return `https://127.0.0.1:${a.port}`; },
		urls() {
			const base = this.url;
			return {
				NFE_DIST: `${base}/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx`, NFE_EVENTO: `${base}/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx`,
				CTE_DIST: `${base}/CTeDistribuicaoDFe/CTeDistribuicaoDFe.asmx`, CTE_EVENTO: `${base}/CTeRecepcaoEventoV4/CTeRecepcaoEventoV4.asmx`,
			};
		},
		/** Variáveis de ambiente para a API usar este simulador (os dois ambientes). */
		env() {
			const u = this.urls();
			const r = {};
			['PRODUCAO', 'HOMOLOGACAO'].forEach((a) => {
				r[`DFE_URL_NFE_DIST_${a}`] = u.NFE_DIST; r[`DFE_URL_NFE_EVENTO_${a}`] = u.NFE_EVENTO; r[`DFE_URL_CTE_DIST_${a}`] = u.CTE_DIST; r[`DFE_URL_CTE_EVENTO_${a}`] = u.CTE_EVENTO;
			});
			return r;
		},
		ouvir(porta = 3092) { return new Promise((resolve) => servidor.listen(porta, '127.0.0.1', () => resolve(this))); },
		fechar() { return new Promise((resolve) => servidor.close(() => resolve())); },
	};
}

module.exports = { criar, documentosDe, cnpjFicticio, chave, resNFe, procNFe, procCTe, EMITENTES, TRANSPORTADORAS, PRODUTOS };

if (require.main === module) {
	const porta = Number(process.argv[2]) || 3092;
	criar().ouvir(porta).then((s) => console.log(`Simulador da SEFAZ (DF-e) em ${s.url} — só dados fictícios`));
}
