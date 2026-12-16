/*
 * Testes do CNAB 400 de cobrança (Bradesco e Sicredi) no motor de cobrança registrada, só com dados fictícios e os
 * exemplos dos manuais dos bancos: nosso número, código de barras, remessa (posições), retorno e nosso número com ano.
 * Rodar: npx jest test/financeiro/cobranca_cnab400
 */
const bancos = require('../../services/financeiro/cobranca_bancaria/bancos');
const cnab400 = require('../../services/financeiro/cobranca_bancaria/cnab400');
const comum = require('../../services/financeiro/cobranca_bancaria/comum');
const { arquivoDe } = require('../../services/financeiro/cobranca_bancaria/retorno');
const { validarCodigoBarras } = require('../../services/financeiro/remessa_pagamento/boleto');
const simBradesco = require('../../demo/retorno_simulado/bradesco');
const simSicredi = require('../../demo/retorno_simulado/sicredi');

const bradesco = bancos.perfil('237');
const sicredi = bancos.perfil('748');
const pos = (l, ini, fim) => l.slice(ini - 1, fim);
const linhasDe = (t) => t.split('\r\n').filter(Boolean);

const EMPRESA = { nome: 'Empresa Fictícia de Testes Ltda', cnpj: '11.222.333/0001-81' };
const C_BRADESCO = { banco: '237', numero_cliente: '1234567', carteira: '09', conta_corrente: '123456', conta: { agencia: '1234-5', numero: '0012345-6' } };
const C_SICREDI = { banco: '748', numero_cliente: '00623', carteira: 'A', conta: { agencia: '0165.02', numero: '00623-0' } };
const boleto = (x = {}) => ({
	titulo: 10, seuNumero: 'NE-000012345/01-02', identificacao: '10', nossoNumero: 501, valor: 1150.5, vencimento: '2027-01-20', emissao: '2026-12-16', especie: 'DM', aceite: false,
	juros: { valorDia: 2.3, data: '2027-01-21' }, multa: { percentual: 2, data: '2027-01-21' }, desconto: null, protesto: null, negativacao: null, mensagens: [],
	pagador: { documento: '123.456.789-09', nome: 'José da Silva Ação', endereco: 'Rua das Flores, 100', bairro: 'Centro', cidade: 'Cidade Exemplo', cep: '87000-123', uf: 'PR', email: '' }, ...x,
});
const DATA = new Date(2026, 11, 16, 10, 0, 0);

describe('peças comuns do CNAB 400', () => {
	test('documento em 10 caracteres fica com a nota e a parcela', () => {
		expect(cnab400.documento10('NE-000012345/01-02')).toBe('12345/1-2');
		expect(cnab400.documento10('NF 123/1')).toBe('NF123/1');
		expect(cnab400.documento10('123456789012')).toBe('1234567890');
	});
	test('linha acusa campo fora de posição', () => {
		expect(() => cnab400.linha([[2, 400, 'x'.repeat(399)]])).toThrow(/posição 2/);
		expect(() => cnab400.linha([[1, 400, 'x']])).toThrow(/esperado 400/);
	});
	test('datas inexistentes viram vazio', () => {
		expect(cnab400.campoData6('310226', 1)).toBe('');
		expect(cnab400.campoData6('280227', 1)).toBe('2027-02-28');
		expect(cnab400.campoDataInvertida('00000000', 1)).toBe('');
	});
	test('canal por arquivo e layout do perfil', () => {
		expect(comum.ehArquivo('CNAB400')).toBe(true);
		expect(comum.ehArquivo('API')).toBe(false);
		expect(comum.layoutDe(bradesco, 'CNAB400')).toBe(bradesco.cnab400);
		expect(comum.layoutDe(bradesco, 'CNAB240')).toBeNull();
		expect(comum.layoutDe(bancos.perfil('104'), 'CNAB400')).toBeNull();
	});
});

describe('Bradesco', () => {
	test('nosso número: exemplos do manual (carteira 19) e o texto do desktop (carteira 09)', () => {
		expect(bradesco.dv(2, '19')).toBe('8');
		expect(bradesco.dv(1, '19')).toBe('P');
		expect(bradesco.dv(6, '19')).toBe('0');
		const t = bradesco.formatarNossoNumero(3, { carteira: '09' });
		expect(t).toMatch(/^09\/00000000003-[\dP]$/);
		expect(bradesco.lerNossoNumero(t)).toBe(3);
		expect(bradesco.lerNossoNumero('09/00000000001-P')).toBe(1);
		expect(bradesco.lerNossoNumero('ABC')).toBeNull();
	});
	test('código de barras e campo impresso', () => {
		const cb = bradesco.codigoBarras({ convenio: C_BRADESCO, nossoNumero: 501, valor: 1150.5, vencimento: '2027-01-20' });
		expect(cb.codigoBarras.slice(19)).toBe('1234090000000050100123450');
		expect(validarCodigoBarras(cb.codigoBarras).valido).toBe(true);
		expect(bradesco.campoBeneficiario(C_BRADESCO)).toBe('1234-5/0012345-6');
		// DV da conta em letra só existe na conta movimento
		expect(bradesco.contaDe({ conta_corrente: '12345', conta: { numero: '0012345-P' } })).toEqual({ conta: '0012345', dv: 'P' });
		// conta do convênio diferente da conta movimento: vale a do convênio
		expect(bradesco.contaDe({ conta_corrente: '999991', conta: { numero: '0012345-6' } })).toEqual({ conta: '0099999', dv: '1' });
		expect(() => bradesco.agenciaDe({ conta: { agencia: '' } })).toThrow(/agência/);
	});
	test('remessa: 400 colunas, sequência e posições do manual', () => {
		const itens = [
			{ movimento: 'ENTRADA', boleto: boleto({ desconto: { valor: 10, data: '2027-01-18' } }) }, { movimento: 'ENTRADA', boleto: boleto({ nossoNumero: 502, protesto: { dias: 2 } }) },
			{ movimento: 'VENCIMENTO', boleto: boleto({ nossoNumero: 503, protesto: { dias: 5 } }) }, { movimento: 'VALOR', boleto: boleto({ nossoNumero: 504 }) }, { movimento: 'BAIXA', boleto: boleto({ nossoNumero: 505 }) },
		];
		const r = bradesco.cnab400.gerarRemessa({ convenio: { ...C_BRADESCO, dias_baixa: 60 }, empresa: EMPRESA, nsa: 189, data: DATA, itens });
		const ls = linhasDe(r.conteudo);
		expect(r.nome).toBe('CB161289.REM');
		expect(r.registros).toBe(7);
		expect(ls.every((l) => l.length === 400)).toBe(true);
		expect(ls.map((l) => pos(l, 395, 400))).toEqual(['000001', '000002', '000003', '000004', '000005', '000006', '000007']);
		expect(pos(ls[0], 1, 46)).toBe('01REMESSA01COBRANCA       00000000000001234567');
		expect(pos(ls[0], 77, 117)).toBe('237BRADESCO       161226        MX0000189');
		const d = ls[1];
		expect(pos(d, 21, 37)).toBe('00090123400123456');
		expect(pos(d, 66, 82)).toBe(`2020000000000501${bradesco.dv(501)}`);
		expect(pos(d, 93, 94)).toBe('2N');
		expect(pos(d, 109, 139)).toBe('0112345/1-2 2001270000000115050');
		expect(pos(d, 148, 160)).toBe('01N1612261860');
		expect(pos(d, 161, 192)).toBe('00000000002301801270000000001000');
		expect(pos(d, 219, 234)).toBe('0100012345678909');
		expect(pos(d, 235, 252)).toBe('JOSE DA SILVA ACAO');
		expect(pos(d, 327, 334)).toBe('87000123');
		expect(pos(ls[2], 157, 160)).toBe('0603'); // protesto, mínimo de 3 dias
		expect(ls.slice(3, 6).map((l) => `${pos(l, 109, 110)}${pos(l, 157, 160)}`)).toEqual(['060000', '200000', '020000']);
		expect(ls[6].charAt(0)).toBe('9');
		expect(bradesco.cnab400.gerarRemessa({ convenio: { ...C_BRADESCO, arquivo_teste: 'S' }, empresa: EMPRESA, nsa: 1, data: DATA, itens: [itens[0]] }).nome).toBe('CB161201.TST');
	});
	test('retorno: entrada, rejeição, liquidação, baixa, tarifa, protesto e Pix', () => {
		const rem = bradesco.cnab400.gerarRemessa({ convenio: C_BRADESCO, empresa: EMPRESA, nsa: 7, data: DATA, itens: [501, 502].map((nossoNumero) => ({ movimento: 'ENTRADA', boleto: boleto({ nossoNumero }) })) });
		const o = (ocorrencia, x = {}) => ({ nossoNumero: 501, ocorrencia, ...x });
		const texto = simBradesco.gerar({ remessa: rem.conteudo, data: DATA, ocorrencias: [
			o('02', { tarifa: 1.9 }), { nossoNumero: 502, ocorrencia: '03', motivos: ['48', '46'] }, o('06', { valorPago: 1160.5, juros: 10, canal: '035', data: '2027-01-25', dataCredito: '2027-01-26' }),
			o('09', { motivos: ['10'] }), o('10', { motivos: ['16'] }), o('28', { tarifa: 2.5, custas: 3, motivos: ['08'] }), o('28', { tarifa: 2.5, motivos: ['04'] }), o('23'), o('19', { sinal: 'D' }), o('66', { valorPago: 1150.5 }), o('66'),
		] });
		expect(arquivoDe(texto)).toEqual({ banco: '237', canal: 'CNAB400' });
		const r = bradesco.cnab400.lerRetorno(texto);
		expect(r).toMatchObject({ banco: '237', beneficiario: '1234567', nsa: 7, dataGeracao: '2026-12-16', conta: '0012345-6' });
		expect(r.ocorrencias.map((x) => x.tipo)).toEqual(['ENTRADA', 'REJEICAO', 'LIQUIDACAO', 'BAIXA', 'BAIXA', 'TARIFA', 'TARIFA', 'PROTESTO', 'REJEICAO', 'LIQUIDACAO', 'BAIXA']);
		expect(r.ocorrencias[1].descricao).toMatch(/48 CEP inválido; 46 CPF\/CNPJ/);
		expect(r.ocorrencias[2]).toMatchObject({ nossoNumero: 501, valorPago: 1160.5, juros: 10, tarifa: 0, dataOcorrencia: '2027-01-25', dataCredito: '2027-01-26', canal: 'Net Empresa', valorTitulo: 1150.5, vencimento: '2027-01-20' });
		expect(r.ocorrencias[3].canal).toBe('Comandada pelo cliente');
		expect(r.ocorrencias[4].canal).toBe('Decurso de prazo');
		expect(r.ocorrencias[5].tarifa).toBe(5.5);
		expect(r.ocorrencias[5].chave).not.toBe(r.ocorrencias[6].chave);
	});
	test('retorno recusado: remessa, outro banco e linha cortada; brancos finais e 0x1A não atrapalham', () => {
		const rem = bradesco.cnab400.gerarRemessa({ convenio: C_BRADESCO, empresa: EMPRESA, nsa: 7, data: DATA, itens: [{ movimento: 'ENTRADA', boleto: boleto() }] });
		expect(() => arquivoDe(rem.conteudo)).toThrow(/remessa, não um retorno/);
		expect(() => bradesco.cnab400.lerRetorno(rem.conteudo)).toThrow(/remessa/);
		const ret = simBradesco.gerar({ remessa: rem.conteudo, data: DATA });
		expect(() => sicredi.cnab400.lerRetorno(ret)).toThrow(/Sicredi/);
		expect(() => bradesco.cnab400.lerRetorno(ret.split('\r\n').map((l, i) => (i === 1 ? l.slice(0, 200) : l)).join('\r\n'))).toThrow(/400 colunas/);
		expect(bradesco.cnab400.lerRetorno(`${ret}\x1A`).ocorrencias).toHaveLength(1);
		expect(bradesco.cnab400.lerRetorno(ret.split('\r\n').map((l) => l.trimEnd()).join('\n')).ocorrencias).toHaveLength(1);
	});
});

describe('Sicredi', () => {
	const opc = { agencia: '0165.02', numeroCliente: '00623' };
	test('nosso número e campo livre: exemplo do manual', () => {
		expect(sicredi.formatarNossoNumero('07200003', opc)).toBe('07/200003-1');
		expect(sicredi.campoLivre(C_SICREDI, '07200003')).toBe('1107200003101650200623108');
		expect(sicredi.lerNossoNumero('26/203679-7')).toBe(26203679);
		expect(sicredi.lerNossoNumero('262036797')).toBe(26203679);
		expect(sicredi.lerNossoNumero('203679')).toBeNull();
		expect(sicredi.campoBeneficiario(C_SICREDI)).toBe('0165.02.00623');
		expect(sicredi.agenciaDe('016502')).toEqual({ cooperativa: '0165', posto: '02' });
		expect(() => sicredi.agenciaDe('0165')).toThrow(/cooperativa.posto/);
	});
	test('a sequência do tipo vira número com ano e byte', () => {
		expect(sicredi.numeroDaSequencia(3680, { dia: '2026-12-16' })).toBe(26203680);
		expect(sicredi.numeroDaSequencia(1, { byte: '3', dia: '2027-01-02' })).toBe(27300001);
		expect(sicredi.sequenciaDoNumero(26203680, { dia: '2026-12-16' })).toBe(3680);
		expect(sicredi.sequenciaDoNumero(25299999, { dia: '2026-12-16' })).toBe(0);
	});
	test('remessa: posições do manual, nome do arquivo e sem alteração de valor', () => {
		const itens = [
			{ movimento: 'ENTRADA', boleto: boleto({ nossoNumero: 26200501, protesto: { dias: 10 }, negativacao: { dias: 20 } }) }, { movimento: 'VENCIMENTO', boleto: boleto({ nossoNumero: 26200502 }) },
			{ movimento: 'BAIXA', boleto: boleto({ nossoNumero: 26200503 }) },
		];
		const r = sicredi.cnab400.gerarRemessa({ convenio: C_SICREDI, empresa: EMPRESA, nsa: 163, data: DATA, itens });
		const ls = linhasDe(r.conteudo);
		expect(r.nome).toBe('00623D16.163');
		expect(ls.every((l) => l.length === 400)).toBe(true);
		expect(pos(ls[0], 1, 45)).toBe('01REMESSA01COBRANCA       0062311222333000181');
		expect(pos(ls[0], 77, 117)).toBe('748SICREDI        20261216        0000163');
		expect(pos(ls[0], 391, 400)).toBe('2.00000001');
		const d = ls[1];
		expect(pos(d, 1, 36)).toBe('1AAA            AAAB2027012120270121');
		expect(pos(d, 48, 56)).toBe(`26200501${sicredi.dv(26200501, opc)}`);
		expect(pos(d, 63, 74)).toBe('20261216 N B');
		expect(pos(d, 93, 139)).toBe('02000000000000000112345/1-2 2001270000000115050');
		expect(pos(d, 149, 160)).toBe('AN1612260610');
		expect(pos(d, 193, 196)).toBe('0000'); // protesto e negativação não vão juntos
		expect(pos(d, 219, 234)).toBe('1000012345678909');
		expect(pos(d, 327, 334)).toBe('87000123');
		expect(ls.slice(2, 4).map((l) => pos(l, 109, 110))).toEqual(['06', '02']);
		expect(pos(ls[4], 1, 10)).toBe('9174800623');
		expect(sicredi.cnab400.nomeArquivo('00623', '2026-05-07', 1000)).toBe('00623507.000');
		expect(sicredi.capacidades.alterarValor).toBe(false);
		expect(() => sicredi.cnab400.gerarRemessa({ convenio: C_SICREDI, empresa: EMPRESA, nsa: 1, data: DATA, itens: [{ movimento: 'VALOR', boleto: boleto({ nossoNumero: 26200501 }) }] })).toThrow(/não altera o valor/);
	});
	test('retorno: liquidação com juros e multa, intenção de pagamento não baixa, baixa, tarifa e registro híbrido', () => {
		const rem = sicredi.cnab400.gerarRemessa({ convenio: C_SICREDI, empresa: EMPRESA, nsa: 9, data: DATA, itens: [{ movimento: 'ENTRADA', boleto: boleto({ nossoNumero: 26200501 }) }] });
		const o = (ocorrencia, x = {}) => ({ nossoNumero: 26200501, ocorrencia, ...x });
		const texto = simSicredi.gerar({ remessa: rem.conteudo, data: DATA, ocorrencias: [
			o('02', { motivos: ['P2'] }), o('07', { motivos: ['H5'] }), o('06', { juros: 4, multa: 23.01, canal: 'COMPE', data: '2027-01-25', dataCredito: '2027-01-26' }), o('06', { motivos: ['PX'] }),
			o('10', { motivos: ['14'] }), o('09'), o('28', { tarifa: 2, motivos: ['B3'] }), o('32', { motivos: ['C6'] }),
		] }).replace('\r\n9', `\r\n8${'0'.repeat(399)}\r\n9`);
		expect(arquivoDe(texto)).toEqual({ banco: '748', canal: 'CNAB400' });
		const r = sicredi.cnab400.lerRetorno(texto);
		expect(r).toMatchObject({ banco: '748', beneficiario: '623', nsa: 9, dataGeracao: '2026-12-16' });
		expect(r.ocorrencias.map((x) => x.tipo)).toEqual(['ENTRADA', 'OUTRA', 'LIQUIDACAO', 'LIQUIDACAO', 'BAIXA', 'BAIXA', 'TARIFA', 'REJEICAO']);
		expect(r.ocorrencias[2]).toMatchObject({ nossoNumero: 26200501, valorPago: 1177.51, juros: 27.01, canal: 'Compensação', dataCredito: '2027-01-26' });
		expect(r.ocorrencias[3].canal).toBe('Pix');
		expect(r.ocorrencias[4].canal).toBe('Protestado');
		expect(r.ocorrencias[6]).toMatchObject({ tarifa: 2, descricao: 'Tarifa: B3 Registro de entrada do título' });
		expect(new Set(r.ocorrencias.map((x) => x.chave)).size).toBe(8);
	});
});
