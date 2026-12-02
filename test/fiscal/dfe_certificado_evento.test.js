/*
 * Documentos fiscais recebidos — certificado A1 e assinatura dos eventos, com um certificado AUTOASSINADO gerado no
 * próprio teste (nunca um certificado real): leitura do .pfx (titular, CNPJ, validade), senha errada, arquivo inválido,
 * conferência do CNPJ da empresa, cifra por empresa (o valor copiado para outra empresa não abre), XML dos eventos da
 * NF-e (210200/210210/210220/210240) e do CT-e (610110) assinados (XMLDSig), assinatura que não confere quando o XML
 * muda, justificativa de 15 a 255 caracteres e o leitor dos documentos da distribuição. Sem banco e sem rede.
 * Rodar: npx jest test/fiscal/dfe_certificado_evento
 */
const certificado = require('../../services/fiscal/dfe/certificado');
const cofre = require('../../services/fiscal/dfe/cofre');
const evento = require('../../services/fiscal/dfe/evento');
const documentos = require('../../services/fiscal/dfe/documentos');
const sim = require('../../demo/sefaz_dfe_simulado');

const CNPJ = '11222333000181';
const CHAVE_NFE = '41261114807050000190550010000010001123456785';
const CHAVE_CTE = '41261154321098000108570010000005001123456788';
let ficticio;
let aberto;

beforeAll(() => {
	ficticio = certificado.gerarFicticio({ razao: 'EMPRESA DE TESTE LTDA', cnpj: CNPJ, senha: 'segredo-teste', bits: 2048 });
	aberto = certificado.abrir(ficticio.pfx, 'segredo-teste');
});

describe('certificado A1', () => {
	test('lê titular, CNPJ, emissor e validade', () => {
		expect(aberto.titular).toBe('EMPRESA DE TESTE LTDA');
		expect(aberto.cnpj).toBe(CNPJ);
		expect(aberto.emissor).toMatch(/FICTICIA/);
		expect(aberto.validade.getTime()).toBeGreaterThan(Date.now());
		expect(aberto.chavePem).toMatch(/PRIVATE KEY/);
	});

	test('senha errada e arquivo que não é PKCS#12 dão mensagem clara', () => {
		expect(() => certificado.abrir(ficticio.pfx, 'errada')).toThrow('A senha do certificado não confere.');
		expect(() => certificado.abrir(Buffer.from('nao e um pfx'), 'x')).toThrow(/não é um certificado A1/);
		expect(() => certificado.abrir(Buffer.alloc(0), 'x')).toThrow(/Envie o arquivo/);
	});

	test('confere a raiz do CNPJ da empresa (filial da mesma raiz serve) e a validade', () => {
		expect(certificado.conferir(aberto, '11.222.333/0002-62')).toEqual([]);
		expect(certificado.conferir(aberto, '99222333000100')[0]).toMatch(/outro CNPJ/);
		expect(certificado.conferir(aberto, CNPJ, new Date(Date.now() + 400 * 86400000))).toContain('O certificado está vencido.');
	});

	test('cifra por empresa: abre na mesma empresa, não abre em outra, e exige a chave do servidor', () => {
		const env = { DFE_CHAVE_CRIPTOGRAFIA: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef' };
		const c = cofre.cifrar(1, ficticio.pfx, 'segredo-teste', env);
		expect(c.pfx).not.toContain(ficticio.pfx.toString('base64').slice(0, 20));
		expect(c.senha).not.toContain('segredo');
		const d = cofre.decifrar(1, c.pfx, c.senha, env);
		expect(d.senha).toBe('segredo-teste');
		expect(Buffer.compare(d.pfx, ficticio.pfx)).toBe(0);
		expect(() => cofre.decifrar(2, c.pfx, c.senha, env)).toThrow(/Envie o certificado de novo/);
		expect(() => cofre.cifrar(1, ficticio.pfx, 'x', {})).toThrow(/DFE_CHAVE_CRIPTOGRAFIA/);
	});
});

describe('eventos assinados', () => {
	test('NF-e: Id com 2 dígitos de sequência, cOrgao 91, assinatura válida', () => {
		const e = evento.eventoNFe({ evento: 210210, chave: CHAVE_NFE, cnpj: CNPJ, ambiente: 2, certificado: aberto });
		expect(e.id).toBe(`ID210210${CHAVE_NFE}01`);
		expect(e.xml).toContain('<cOrgao>91</cOrgao>');
		expect(e.xml).toContain('<descEvento>Ciencia da Operacao</descEvento>');
		expect(e.xml).toMatch(/<Signature xmlns="http:\/\/www.w3.org\/2000\/09\/xmldsig#">/);
		expect(e.xml).toContain(`URI="#${e.id}"`);
		expect(evento.assinaturaValida(e.xml, aberto.certPem)).toBe(true);
	});

	test('a assinatura não confere quando o XML muda', () => {
		const e = evento.eventoNFe({ evento: 210200, chave: CHAVE_NFE, cnpj: CNPJ, ambiente: 2, certificado: aberto });
		expect(evento.assinaturaValida(e.xml.replace('<tpAmb>2</tpAmb>', '<tpAmb>1</tpAmb>'), aberto.certPem)).toBe(false);
	});

	test('operação não realizada exige justificativa de 15 a 255 caracteres (sem quebras de linha)', () => {
		expect(() => evento.eventoNFe({ evento: 210240, chave: CHAVE_NFE, cnpj: CNPJ, ambiente: 2, justificativa: 'curta', certificado: aberto })).toThrow(/15 a 255/);
		expect(() => evento.eventoNFe({ evento: 210240, chave: CHAVE_NFE, cnpj: CNPJ, ambiente: 2, justificativa: 'x'.repeat(256), certificado: aberto })).toThrow(/15 a 255/);
		const e = evento.eventoNFe({ evento: 210240, chave: CHAVE_NFE, cnpj: CNPJ, ambiente: 2, justificativa: '  Mercadoria\n não   chegou ao destino ', certificado: aberto });
		expect(e.justificativa).toBe('Mercadoria não chegou ao destino');
		expect(e.xml).toContain('<xJust>Mercadoria não chegou ao destino</xJust>');
	});

	test('CT-e 610110: cOrgao da UF da chave, Id com 3 dígitos, xObs e assinatura válida', () => {
		const e = evento.eventoCTe({ chave: CHAVE_CTE, cnpj: CNPJ, ambiente: 2, justificativa: 'Valor do frete diferente do combinado', certificado: aberto });
		expect(e.id).toBe(`ID610110${CHAVE_CTE}001`);
		expect(e.xml).toContain('<cOrgao>41</cOrgao>');
		expect(e.xml).toContain('<indDesacordoOper>1</indDesacordoOper>');
		expect(evento.assinaturaValida(e.xml, aberto.certPem)).toBe(true);
	});

	test('chave inválida e evento que não é de manifestação são recusados', () => {
		expect(() => evento.eventoNFe({ evento: 210210, chave: '123', cnpj: CNPJ, ambiente: 2, certificado: aberto })).toThrow(/Chave/);
		expect(() => evento.eventoNFe({ evento: 110111, chave: CHAVE_NFE, cnpj: CNPJ, ambiente: 2, certificado: aberto })).toThrow(/não é de manifestação/);
	});

	test('data e hora do evento com o fuso', () => {
		expect(evento.dataHoraComFuso(new Date())).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
	});
});

describe('leitura dos documentos da distribuição', () => {
	// A mesma data fixa nas duas pontas: a chave leva o ano e o mês da emissão (com a data de hoje o teste quebrava na virada do mês)
	const DATA = new Date('2026-11-29T10:00:00');
	const docs = sim.documentosDe(CNPJ, DATA);
	const fila = (tipo) => sim.criar({ hoje: () => DATA }).destinatario(CNPJ).filas[tipo];

	test('resNFe, procNFe e o cancelamento (resEvento 110111)', () => {
		const itens = fila('NFE').map((f) => documentos.interpretar(f.xml(), f.schema));
		const completo = itens[0];
		expect(completo).toMatchObject({ tipo: 'NFE', especie: 'completo', chave: docs.nfe[0].chave, emitenteDoc: docs.nfe[0].emit.cnpj, situacao: 'A', numero: '1000' });
		const resumo = itens[2];
		expect(resumo).toMatchObject({ especie: 'resumo', entSai: 'S', situacao: 'A' });
		expect(resumo.autorizacao).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
		const cancelamento = itens.find((x) => x.especie === 'evento');
		expect(cancelamento).toMatchObject({ tpEvento: 110111, cStat: 135 });
		expect(itens.find((x) => x.especie === 'resumo' && x.situacao === 'C')).toBeTruthy();
	});

	test('procCTe com tomador, ICMS e as NF-e transportadas; cancelamento do CT-e', () => {
		const itens = fila('CTE').map((f) => documentos.interpretar(f.xml(), f.schema));
		expect(itens[0]).toMatchObject({ tipo: 'CTE', especie: 'completo', tomador: '3', destinatarioDoc: CNPJ, cst: '00' });
		expect(itens[0].documentos).toHaveLength(2);
		expect(itens[0].valorIcms).toBeCloseTo(14.4);
		expect(itens.find((x) => x.especie === 'evento')).toMatchObject({ tipo: 'CTE', tpEvento: 110111, cStat: 135 });
	});

	test('XML ilegível ou de schema desconhecido é ignorado com o motivo', () => {
		expect(documentos.interpretar('<a><b></a>')).toMatchObject({ ignorado: true });
		expect(documentos.interpretar('<outro/>', 'outro_v1.xsd')).toMatchObject({ ignorado: true, motivo: expect.stringMatching(/não tratado/) });
	});
});
