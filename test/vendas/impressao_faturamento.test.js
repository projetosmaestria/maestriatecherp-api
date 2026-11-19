/*
 * Testes da impressão de faturamentos em lote (services/vendas/impressao_faturamento), sem banco: leitor de XML,
 * dados do DANFE a partir de uma NF-e fictícia, desenho do DANFE (PDF com várias folhas), filtros da tela, lista a
 * imprimir, o que o SAX Web imprime de cada nota e o catálogo da grid/filtro avançado.
 * A listagem, a visibilidade e a impressão com marcação foram testadas no banco real só com notas TESTE.
 * Rodar: npx jest test/vendas/impressao_faturamento
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `x_${n}`, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));

const PDFDocument = require('pdfkit');
const xml = require('../../services/vendas/impressao_faturamento/danfe/xml');
const { lerDanfe } = require('../../services/vendas/impressao_faturamento/danfe/leitura');
const { desenharDanfe, numerarFolhas } = require('../../services/vendas/impressao_faturamento/danfe/pdf');
const regras = require('../../services/vendas/impressao_faturamento/regras');
const catalogo = require('../../services/vendas/impressao_faturamento/catalogo');
const { compilar } = require('../../utils/filtro_avancado');

const CHAVE = '41261100000000000191550010000001231000001234';
const item = (n, desc = 'PRODUTO TESTE') => `<det nItem="${n}"><prod><cProd>P${n}</cProd><xProd>${desc}</xProd><NCM>94051010</NCM><CFOP>5102</CFOP><uCom>UN</uCom><qCom>2.5000</qCom><vUnCom>10.1234</vUnCom><vProd>25.31</vProd></prod>
	<imposto><ICMS><ICMS00><orig>0</orig><CST>00</CST><vBC>25.31</vBC><pICMS>12.00</pICMS><vICMS>3.04</vICMS></ICMS00></ICMS><IPI><IPITrib><pIPI>5.00</pIPI><vIPI>1.27</vIPI></IPITrib></IPI></imposto><infAdProd>Lote A &amp; B</infAdProd></det>`;
const NFE = (itens = 1) => `<?xml version="1.0" encoding="UTF-8"?><nfeProc versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe versao="4.00" Id="NFe${CHAVE}">
	<ide><cUF>41</cUF><natOp>VENDA DE MERCADORIA</natOp><mod>55</mod><serie>1</serie><nNF>123</nNF><dhEmi>2026-11-18T10:20:30-03:00</dhEmi><dhSaiEnt>2026-11-18T11:00:00-03:00</dhSaiEnt><tpNF>1</tpNF><tpImp>1</tpImp><tpEmis>1</tpEmis><tpAmb>2</tpAmb></ide>
	<emit><CNPJ>00000000000191</CNPJ><xNome>EMPRESA TESTE LTDA</xNome><enderEmit><xLgr>Rua Um</xLgr><nro>10</nro><xBairro>Centro</xBairro><xMun>Curitiba</xMun><UF>PR</UF><CEP>80000000</CEP><fone>4133334444</fone></enderEmit><IE>1234567890</IE></emit>
	<dest><CPF>12345678909</CPF><xNome>CLIENTE TESTE</xNome><enderDest><xLgr>Rua Dois</xLgr><nro>20</nro><xBairro>Bairro</xBairro><xMun>Londrina</xMun><UF>PR</UF><CEP>86000000</CEP></enderDest></dest>
	${Array.from({ length: itens }, (_, i) => item(i + 1, i % 3 === 0 ? 'PRODUTO TESTE COM UMA DESCRIÇÃO BEM LONGA PARA QUEBRAR EM MAIS DE UMA LINHA NO QUADRO DOS PRODUTOS' : 'PRODUTO TESTE')).join('')}
	<total><ICMSTot><vBC>25.31</vBC><vICMS>3.04</vICMS><vProd>25.31</vProd><vIPI>1.27</vIPI><vNF>26.58</vNF></ICMSTot></total>
	<transp><modFrete>9</modFrete><vol><qVol>1</qVol><esp>CAIXA</esp><pesoB>1.500</pesoB><pesoL>1.200</pesoL></vol></transp>
	<cobr><dup><nDup>001</nDup><dVenc>2026-12-18</dVenc><vDup>26.58</vDup></dup></cobr>
	<infAdic><infCpl>Pedido 555</infCpl></infAdic></infNFe></NFe>
	<protNFe><infProt><chNFe>${CHAVE}</chNFe><dhRecbto>2026-11-18T10:21:00-03:00</dhRecbto><nProt>141260000000001</nProt></infProt></protNFe></nfeProc>`;

describe('leitor de XML', () => {
	test('elementos, atributos, entidades e caminhos', () => {
		const raiz = xml.ler('<a x="1"><b>um &amp; dois</b><c><d>3</d></c><c/></a>');
		expect(raiz.atributos.x).toBe('1');
		expect(xml.valor(raiz, 'b')).toBe('um & dois');
		expect(xml.valor(raiz, 'c/d')).toBe('3');
		expect(xml.todos(raiz, 'c')).toHaveLength(2);
		expect(xml.valor(raiz, 'z/y')).toBe('');
	});
	test('XML malformado lança erro', () => {
		expect(() => xml.ler('<a><b></a>')).toThrow(/malformado/);
		expect(() => xml.ler('')).toThrow(/vazio/);
	});
});

describe('dados do DANFE', () => {
	test('lê a NF-e e formata os campos', () => {
		const d = lerDanfe(NFE());
		expect(d).toMatchObject({ chave: CHAVE, numero: '000.000.123', serie: '001', tipo: '1', homologacao: true, emissao: '18/11/2026', hora_saida: '11:00:00' });
		expect(d.chave_formatada).toBe('4126 1100 0000 0000 0191 5500 1000 0001 2310 0000 1234');
		expect(d.protocolo).toBe('141260000000001 - 18/11/2026 10:21:00');
		expect(d.emitente).toMatchObject({ documento: '00.000.000/0001-91', cep: '80000-000', fone: '(41) 3333-4444' });
		expect(d.destinatario.documento).toBe('123.456.789-09');
		expect(d.itens[0]).toMatchObject({ codigo: 'P1', cst: '000', quantidade: '2,50', unitario: '10,1234', total: '25,31', aliq_icms: '12,00', valor_ipi: '1,27' });
		expect(d.itens[0].descricao).toMatch(/Lote A & B$/);
		expect(d.duplicatas).toEqual([{ numero: '001', vencimento: '18/12/2026', valor: '26,58' }]);
		expect(d.transporte).toMatchObject({ frete: '9-Sem Frete', especie: 'CAIXA', peso_bruto: '1,500' });
		expect(d.totais.nota).toBe('26,58');
	});
	test('XML que não é NF-e', () => {
		expect(() => lerDanfe('<cte><infCte/></cte>')).toThrow(/não é de uma NF-e/);
	});
	test('desenha o DANFE com várias folhas e numera', async () => {
		const doc = new PDFDocument({ size: 'A4', margin: 0, bufferPages: true, autoFirstPage: false });
		const partes = [];
		doc.on('data', (p) => partes.push(p));
		const fim = new Promise((ok) => doc.on('end', ok));
		const pequeno = desenharDanfe(doc, lerDanfe(NFE(1)));
		const grande = desenharDanfe(doc, lerDanfe(NFE(80)));
		numerarFolhas(doc, pequeno);
		numerarFolhas(doc, grande);
		doc.end();
		await fim;
		expect(pequeno.paginas).toHaveLength(1);
		expect(grande.paginas.length).toBeGreaterThan(1);
		expect(Buffer.concat(partes).slice(0, 5).toString()).toBe('%PDF-');
	});
});

describe('filtros', () => {
	test('padrões do desktop: outros filtros, emissão de hoje, só não impressos', () => {
		const f = regras.filtros({}, '2026-11-18');
		expect(f).toMatchObject({ modo: 'filtros', de: '2026-11-18', ate: '2026-11-18', nao_impressos: true, nao_transmitidos: false, ordenar: 'numero', localidade: 'igual' });
	});
	test('lê transação, séries, datas e localidade', () => {
		const f = regras.filtros({ empresa: '2', de: '01/11/2026', ate: '', transacao: '2/15', series: '3,4,3,x', tipo_transacao: 'v', vendedor: '9', cidade: 'Londrina', uf: 'pr', localidade: 'diferente', nao_impressos: 'N', ordenar: 'cliente' }, '2026-11-18');
		expect(f).toMatchObject({ empresa: 2, de: '2026-11-01', ate: '', transacao: { filial: 2, codigo: 15 }, series: [3, 4], tipo_transacao: 'V', vendedor: 9, uf: 'PR', localidade: 'diferente', nao_impressos: false, ordenar: 'cliente' });
	});
	test('ordem de faturamento e expedição exigem o código', () => {
		expect(() => regras.filtros({ modo: 'ordem' })).toThrow(/ordem de faturamento/);
		expect(regras.filtros({ modo: 'ordem', ordem_fatur: '12' })).toMatchObject({ modo: 'ordem', ordem: 12 });
		expect(regras.filtros({ modo: 'expedicao', expedicao: '7', empresa: '3' })).toMatchObject({ modo: 'expedicao', expedicao: 7, empresa: 0, de: '' });
	});
});

describe('notas a imprimir', () => {
	test('lista e limite', () => {
		expect(regras.notas('5,6,5,0,x')).toEqual([5, 6]);
		expect(() => regras.notas([])).toThrow(/ao menos um/);
		expect(() => regras.notas(Array.from({ length: 101 }, (_, i) => i + 1))).toThrow(/no máximo 100/);
	});
	test('o que o SAX Web imprime', () => {
		const nfe = { tipo_impressao: 'DN', origem: 'P', situacao_nfe: 'A', tem_xml: true };
		expect(regras.motivoSemDanfe(nfe)).toBe('');
		expect(regras.motivoSemDanfe({ ...nfe, situacao_nfe: 'C' })).toBe('');
		expect(regras.motivoSemDanfe({ ...nfe, situacao_nfe: 'N' })).toMatch(/não transmitida/);
		expect(regras.motivoSemDanfe({ ...nfe, tem_xml: false })).toMatch(/XML/);
		expect(regras.motivoSemDanfe({ ...nfe, tipo_impressao: 'PE' })).toMatch(/personalizada/);
		expect(regras.motivoSemDanfe({ ...nfe, tipo_impressao: 'DS' })).toMatch(/DANFSe/);
	});
	test('opções: boletos desligados e marcar ligado por padrão', () => {
		expect(regras.opcoesImpressao({})).toEqual({ boletos: false, marcar: true });
		expect(regras.opcoesImpressao({ boletos: 'S', marcar: false })).toEqual({ boletos: true, marcar: false });
	});
});

describe('catálogo', () => {
	test('colunas e filtro avançado compilam', () => {
		expect(catalogo.colunas().numero.fixa).toBe(true);
		const r = compilar(JSON.stringify({ op: 'E', itens: [{ campo: 'vencimento', operador: 'ultimos_dias', valor: 30 }, { campo: 'situacao_nfe', operador: 'em', valor: ['A'] }] }), catalogo.campos(), { permitido: () => true });
		expect(r.sql).toMatch(/x_financeiro\.ct_receb/);
		expect(r.sql).toMatch(/n\.SITUACAO_NFE/);
		for (const a of catalogo.ATALHOS) expect(() => compilar(JSON.stringify(a.definicao), catalogo.campos(), { permitido: () => true })).not.toThrow();
	});
});
