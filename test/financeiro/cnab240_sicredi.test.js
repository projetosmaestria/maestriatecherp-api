/*
 * CNAB 240 de pagamento a fornecedor do Sicredi (services/financeiro/remessa_pagamento): geração da remessa por forma
 * (boleto, PIX, TED, crédito em conta), validação, leitura do retorno, utilidades de boleto e dias úteis.
 * Módulo puro, sem banco. Rodar: npx jest test/financeiro/cnab240_sicredi.test.js
 */
const cnab = require('../../services/financeiro/remessa_pagamento/cnab240_sicredi');
const boleto = require('../../services/financeiro/remessa_pagamento/boleto');
const du = require('../../services/financeiro/remessa_pagamento/dias_uteis');

const { gerarRemessa, lerRetorno, ErroCnab, OCORRENCIAS } = cnab;

// Fatia como no manual: posições 1-based inclusivas
const pos = (linha, ini, fim) => linha.slice(ini - 1, fim);
const linhasDe = (conteudo) => conteudo.split('\r\n').slice(0, -1);

// Código de barras de teste com DV geral calculado (fator do ciclo novo: 1656 = 10/12/2026)
function codigoBarras(banco, fator, valorCentavos, livre) {
	const s = banco + '9' + String(fator).padStart(4, '0') + String(valorCentavos).padStart(10, '0') + livre;
	return s.slice(0, 4) + boleto.dvGeral(s) + s.slice(4);
}
const CB_SICREDI = codigoBarras('748', 1656, 150075, '3112345678901234567890123');
const CB_ITAU = codigoBarras('341', 1656, 99990, '1790010104351004791020150');

const CNPJ_EMPRESA = '11222333000181';
const CNPJ_FORN = '04252011000110';
const CPF_A = '52998224725';
const CPF_B = '11144477735';

const empresa = (x = {}) => ({
	tipoInscricao: 2, documento: CNPJ_EMPRESA, nome: 'Indústria Exemplo Ltda', agencia: '0116', agenciaDv: '', conta: '33333', contaDv: '4',
	convenio: '4ABC', endereco: { logradouro: 'Av. Assis Brasil', numero: '1500', complemento: 'Sala 2', cidade: 'Porto Alegre', cep: '91010-000', uf: 'RS' }, ...x,
});
const DATA_GERACAO = new Date(2026, 10, 9, 14, 30, 5);
const opcoes = (pagamentos, x = {}) => ({ empresa: empresa(), nsa: 12, dataGeracao: DATA_GERACAO, sequenciaDia: 0, pagamentos, ...x });

const pBoleto = (seuNumero, cb = CB_SICREDI, x = {}) => ({
	seuNumero, forma: 'BOLETO', data: '2026-12-10', valor: 1500.75,
	boleto: { codigoBarras: cb, beneficiario: { tipoInscricao: 2, documento: CNPJ_FORN, nome: 'Fornecedor Ação S.A.' }, ...x },
});
const pTed = (seuNumero, x = {}) => ({
	seuNumero, forma: 'TED', data: '2026-11-10', valor: 2500.1, mensagem: 'NF 123',
	favorecido: { nome: 'José da Conceição', tipoInscricao: 1, documento: CPF_A, banco: '001', agencia: '1234', agenciaDv: '5', conta: '987654', contaDv: '3', ...x },
});
const pCredito = (seuNumero, x = {}) => ({
	seuNumero, forma: 'CREDITO', data: '2026-11-10', valor: 10,
	favorecido: { nome: 'Cooperado Um', tipoInscricao: 1, documento: CPF_B, agencia: '0116', conta: '654321', contaDv: '1', ...x },
});
const pPix = (seuNumero, pixTipo, pixChave, x = {}) => ({
	seuNumero, forma: 'PIX', data: '2026-11-10', valor: 0.01,
	favorecido: { nome: 'Favorecido Pix', tipoInscricao: 1, documento: CPF_A, pixTipo, pixChave, ...x },
});

describe('gerarRemessa: estrutura', () => {
	const r = gerarRemessa(opcoes([pPix('P1', 'EMAIL', 'Fulano@Gmail.com'), pTed('T1'), pBoleto('B31', CB_ITAU), pCredito('C1'), pBoleto('B30')]));
	const linhas = linhasDe(r.conteudo);

	test('todas as linhas com 240 posições, CRLF entre elas e no fim, só ASCII', () => {
		expect(r.conteudo.endsWith('\r\n')).toBe(true);
		expect(r.conteudo.split('\r\n').pop()).toBe('');
		linhas.forEach((l) => expect(l.length).toBe(240));
		expect(/^[\x20-\x7e\r\n]*$/.test(r.conteudo)).toBe(true);
	});

	test('lotes na ordem BOLETO 30, BOLETO 31, CREDITO, TED, PIX', () => {
		expect(r.lotes.map((l) => [l.lote, l.forma, l.formaLancamento, l.qtd])).toEqual([
			[1, 'BOLETO', '30', 1], [2, 'BOLETO', '31', 1], [3, 'CREDITO', '01', 1], [4, 'TED', '41', 1], [5, 'PIX', '45', 1],
		]);
		expect(r.lotes[0].valor).toBe(1500.75);
		expect(r.itens).toContainEqual({ seuNumero: 'P1', lote: 5, forma: 'PIX' });
		const headers = linhas.filter((l) => pos(l, 8, 8) === '1');
		expect(headers.map((l) => pos(l, 10, 16))).toEqual(['0330040', '0331040', '2001045', '2041045', '2045045']);
	});

	test('header de arquivo', () => {
		const h = linhas[0];
		expect(pos(h, 1, 8)).toBe('74800000');
		expect(pos(h, 9, 17)).toBe(' '.repeat(9));
		expect(pos(h, 18, 32)).toBe('2' + CNPJ_EMPRESA);
		expect(pos(h, 33, 36)).toBe('4ABC');
		expect(pos(h, 53, 72)).toBe('00116 000000033333' + '4 ');
		expect(pos(h, 73, 102)).toBe('INDUSTRIA EXEMPLO LTDA'.padEnd(30));
		expect(pos(h, 103, 132).trim()).toBe('SICREDI');
		expect(pos(h, 143, 166)).toBe('1' + '09112026' + '143005' + '000012' + '089');
	});

	test('header de lote com endereço da empresa', () => {
		const h = linhas[1];
		expect(pos(h, 1, 17)).toBe('74800011C0330040 ');
		expect(pos(h, 143, 172).trim()).toBe('AV. ASSIS BRASIL');
		expect(pos(h, 173, 177)).toBe('01500');
		expect(pos(h, 193, 212).trim()).toBe('PORTO ALEGRE');
		expect(pos(h, 213, 222)).toBe('91010000RS');
		expect(pos(h, 223, 224)).toBe('01');
		expect(pos(h, 231, 240)).toBe(' '.repeat(10));
	});

	test('trailers somam registros e valores', () => {
		const trailers = linhas.filter((l) => pos(l, 8, 8) === '5');
		expect(trailers).toHaveLength(5);
		trailers.forEach((t) => expect(pos(t, 18, 23)).toBe('000004'));
		expect(pos(trailers[0], 24, 41)).toBe('000000000000150075');
		expect(pos(trailers[3], 24, 41)).toBe('000000000000250010');
		const ta = linhas[linhas.length - 1];
		expect(pos(ta, 1, 8)).toBe('74899999');
		expect(pos(ta, 18, 35)).toBe('000005' + String(linhas.length).padStart(6, '0') + '000000');
		expect(linhas.length).toBe(22);
	});
});

describe('gerarRemessa: segmentos por forma', () => {
	test('BOLETO: J e J-52', () => {
		const r = gerarRemessa(opcoes([pBoleto('NF 10/1', CB_SICREDI, { valorNominal: 1520, desconto: 30, acrescimo: 10.75, pagador: { tipoInscricao: 2, documento: CNPJ_EMPRESA, nome: 'Indústria Exemplo' } })]));
		const [, , j, j52] = linhasDe(r.conteudo);
		expect(pos(j, 1, 17)).toBe('7480001300001J000');
		expect(pos(j, 18, 61)).toBe(CB_SICREDI);
		expect(pos(j, 62, 91)).toBe('FORNECEDOR ACAO S.A.'.padEnd(30));
		expect(pos(j, 92, 99)).toBe('10122026');
		expect(pos(j, 100, 114)).toBe('000000000152000');
		expect(pos(j, 115, 129)).toBe('000000000003000');
		expect(pos(j, 130, 144)).toBe('000000000001075');
		expect(pos(j, 145, 167)).toBe('10122026' + '000000000150075');
		expect(pos(j, 168, 182)).toBe('0'.repeat(15));
		expect(pos(j, 183, 202)).toBe('NF 10/1'.padEnd(20));
		expect(pos(j, 223, 224)).toBe('09');
		expect(pos(j52, 1, 19)).toBe('7480001300002J 0052');
		expect(pos(j52, 20, 35)).toBe('2' + '0' + CNPJ_EMPRESA);
		expect(pos(j52, 36, 75).trim()).toBe('INDUSTRIA EXEMPLO');
		expect(pos(j52, 76, 91)).toBe('2' + '0' + CNPJ_FORN);
		expect(pos(j52, 92, 131).trim()).toBe('FORNECEDOR ACAO S.A.');
		expect(pos(j52, 132, 147)).toBe('0'.repeat(16));
		expect(pos(j52, 148, 240)).toBe(' '.repeat(93));
	});

	test('BOLETO: nominal e vencimento vêm do código de barras; linha digitável aceita; pagador padrão = empresa', () => {
		const linha = boleto.codigoBarrasParaLinhaDigitavel(CB_ITAU);
		const r = gerarRemessa(opcoes([pBoleto('B1', linha)]));
		const [, h, j, j52] = linhasDe(r.conteudo);
		expect(pos(h, 12, 13)).toBe('31');
		expect(pos(j, 18, 61)).toBe(CB_ITAU);
		expect(pos(j, 92, 114)).toBe('10122026' + '000000000099990');
		expect(pos(j52, 20, 35)).toBe('20' + CNPJ_EMPRESA);
	});

	test('TED: câmara 018, finalidade, DVs e segmento B', () => {
		const r = gerarRemessa(opcoes([pTed('T1', { endereco: { logradouro: 'Rua São João', numero: '45', bairro: 'Centro', cidade: 'Canoas', cep: '92010-000', uf: 'rs' } })]));
		const [, h, a, b] = linhasDe(r.conteudo);
		expect(pos(h, 10, 16)).toBe('2041045');
		expect(pos(a, 1, 20)).toBe('7480001300001A000018');
		expect(pos(a, 21, 43)).toBe('001' + '01234' + '5' + '000000987654' + '3' + ' ');
		expect(pos(a, 44, 73)).toBe('JOSE DA CONCEICAO'.padEnd(30));
		expect(pos(a, 74, 93)).toBe('T1'.padEnd(20));
		expect(pos(a, 94, 134)).toBe('10112026' + 'BRL' + '0'.repeat(15) + '000000000250010');
		expect(pos(a, 135, 177)).toBe(' '.repeat(20) + '0'.repeat(23));
		expect(pos(a, 178, 217).trim()).toBe('NF 123');
		expect(pos(a, 218, 230)).toBe('  ' + '00005' + '     ' + '0');
		expect(pos(b, 1, 17)).toBe('7480001300002B   ');
		expect(pos(b, 18, 32)).toBe('1000' + CPF_A);
		expect(pos(b, 33, 62).trim()).toBe('RUA SAO JOAO');
		expect(pos(b, 63, 67)).toBe('00045');
		expect(pos(b, 83, 97).trim()).toBe('CENTRO');
		expect(pos(b, 118, 127)).toBe('92010000RS');
		expect(pos(b, 128, 150)).toBe('00000000' + '000000000250010');
		expect(pos(b, 151, 210)).toBe('0'.repeat(60));
		expect(pos(b, 211, 240)).toBe(' '.repeat(15) + '0' + '000000' + ' '.repeat(8));
	});

	test('TED com finalidade do convênio', () => {
		const r = gerarRemessa(opcoes([pTed('T1')], { finalidadeTed: '00010' }));
		expect(pos(linhasDe(r.conteudo)[2], 220, 224)).toBe('00010');
	});

	test('CREDITO: câmara 000, banco 748, sem finalidade', () => {
		const r = gerarRemessa(opcoes([pCredito('C1')]));
		const a = linhasDe(r.conteudo)[2];
		expect(pos(a, 15, 43)).toBe('000' + '000' + '748' + '00116' + ' ' + '000000654321' + '1' + ' ');
		expect(pos(a, 220, 224)).toBe('     ');
	});

	test('PIX: B por tipo de chave', () => {
		const r = gerarRemessa(opcoes([
			pPix('TEL', 'TELEFONE', '(51) 99876-5432'),
			pPix('MAIL', 'EMAIL', 'Fulano.Tal@Empresa.com.br'),
			pPix('DOC', 'CPF_CNPJ', '04.252.011/0001-10', { documento: '', tipoInscricao: '' }),
			pPix('ALE', 'ALEATORIA', 'af99b9c1-999f-9d9b-9cc9-d1f9ef0f9c9d'),
			pPix('DB', 'DADOS_BANCARIOS', '', { banco: '748', agencia: '0116', conta: '1234567890', contaDv: '2', ispb: '01181521', tipoConta: 'PP' }),
		]));
		const l = linhasDe(r.conteudo);
		const segB = l.filter((x) => pos(x, 14, 14) === 'B');
		expect(pos(l[2], 18, 43)).toBe('009' + '000' + '00000' + '0' + '000000000000' + '0' + ' ');
		expect(pos(segB[0], 15, 32)).toBe('01 1000' + CPF_A);
		expect(pos(segB[0], 128, 226).trimEnd()).toBe('+5551998765432');
		expect(pos(segB[1], 128, 226).trimEnd()).toBe('fulano.tal@empresa.com.br');
		expect(pos(segB[2], 15, 32)).toBe('03 2' + CNPJ_FORN);
		expect(pos(segB[2], 63, 240)).toBe(' '.repeat(178));
		expect(pos(segB[3], 128, 226).trimEnd()).toBe('af99b9c1-999f-9d9b-9cc9-d1f9ef0f9c9d');
		expect(pos(segB[4], 15, 32)).toBe('05 1000' + CPF_A);
		expect(pos(segB[4], 63, 67)).toBe('     ');
		expect(pos(segB[4], 68, 91)).toBe('000' + CPF_A + '01181521' + '03');
		expect(pos(segB[4], 92, 240)).toBe(' '.repeat(149));
		const aDb = l[l.length - 4];
		expect(pos(aDb, 18, 43)).toBe('009' + '748' + '00116' + ' ' + '001234567890' + '2' + ' ');
		expect(pos(l[l.length - 2], 24, 41)).toBe('000000000000000005');
	});

	test('cancelamento: 999 só no segmento principal', () => {
		const r = gerarRemessa(opcoes([pTed('T1'), pBoleto('B1')], { cancelamento: true }));
		const l = linhasDe(r.conteudo);
		const j = l.find((x) => pos(x, 14, 14) === 'J' && pos(x, 18, 19) !== '52');
		const j52 = l.find((x) => pos(x, 14, 19) === 'J 0052');
		const a = l.find((x) => pos(x, 14, 14) === 'A');
		const b = l.find((x) => pos(x, 14, 14) === 'B');
		expect(pos(j, 15, 17)).toBe('999');
		expect(pos(a, 15, 17)).toBe('999');
		expect(pos(j52, 15, 17)).toBe(' 00');
		expect(pos(b, 15, 17)).toBe('   ');
	});

	test('textos: sem acento, maiúsculas, caracteres fora da lista viram espaço', () => {
		const r = gerarRemessa(opcoes([pTed('Nº 1/ç', { nome: 'Açaí & Cia — "Ltda" ºª' })]));
		const a = linhasDe(r.conteudo)[2];
		expect(pos(a, 44, 73)).toBe('ACAI & CIA    LTDA'.padEnd(30)); // — e aspas viram espaço
		expect(pos(a, 74, 93).trimEnd()).toBe('N  1/C');
	});

	test('valores arredondados ao centavo sem erro de ponto flutuante', () => {
		expect(cnab.centavos(1.005)).toBe(101);
		expect(cnab.centavos(0.1 + 0.2)).toBe(30);
		expect(cnab.centavos(1234.565)).toBe(123457);
		expect(cnab.centavos(19.99)).toBe(1999);
		const r = gerarRemessa(opcoes([pTed('A', {}), { ...pTed('B'), valor: 0.1 + 0.2 }]));
		expect(r.lotes[0].valor).toBe(2500.4);
	});

	test('divide em lotes acima do limite de movimentos e recusa mais de 30 lotes', () => {
		const pags = Array.from({ length: 5 }, (_, i) => pCredito(`C${i}`));
		const r = gerarRemessa(opcoes(pags, { maxPorLote: 2 }));
		expect(r.lotes.map((l) => l.qtd)).toEqual([2, 2, 1]);
		const l = linhasDe(r.conteudo);
		expect(pos(l[l.length - 1], 18, 23)).toBe('000003');
		const muitos = Array.from({ length: 31 }, (_, i) => pCredito(`X${i}`));
		expect(() => gerarRemessa(opcoes(muitos, { maxPorLote: 1 }))).toThrow(ErroCnab);
	});
});

describe('nome do arquivo', () => {
	test('convênio de 3 dígitos com o mês em 1 caractere', () => {
		const n = (data, seq) => gerarRemessa(opcoes([pCredito('C1')], { empresa: empresa({ convenio: '123' }), dataGeracao: data, sequenciaDia: seq })).nomeArquivo;
		expect(n(new Date(2026, 2, 5), 0)).toBe('123053' + '00.REM');
		expect(n(new Date(2026, 9, 1), 1)).toBe('12301O01.REM');
		expect(n(new Date(2026, 10, 9), 2)).toBe('12309N02.REM');
		expect(n(new Date(2026, 11, 31), 10)).toBe('12331D10.REM');
	});
	test('convênio de 4 dígitos sem o mês', () => {
		expect(gerarRemessa(opcoes([pCredito('C1')], { empresa: empresa({ convenio: '1234' }), sequenciaDia: 3 })).nomeArquivo).toBe('12340903.REM');
	});
	test('convênio com outro tamanho é recusado', () => {
		expect.assertions(2);
		try {
			gerarRemessa(opcoes([pCredito('C1')], { empresa: empresa({ convenio: '12345' }) }));
		} catch (e) {
			expect(e).toBeInstanceOf(ErroCnab);
			expect(e.problemas.map((p) => p.campo)).toContain('empresa.convenio');
		}
	});
});

describe('validação', () => {
	test('reúne todos os problemas antes de gerar', () => {
		const pags = [
			pTed('T1', { documento: '12345678900' }),
			pTed('T1', { nome: '', banco: 'ab', conta: '12.345' }),
			{ ...pBoleto('B1', CB_SICREDI.slice(0, 4) + ((Number(CB_SICREDI[4]) + 1) % 10) + CB_SICREDI.slice(5)), valor: 0 },
			{ ...pCredito('C1', { conta: '1234567' }), data: '2026-02-30' },
			pPix('P1', 'TELEFONE', '5133334444'),
			pPix('P2', 'EMAIL', 'semarroba.com'),
			pPix('P3', 'ALEATORIA', 'zz99b9c1-999f-9d9b-9cc9-d1f9ef0f9c9d'),
			pPix('P4', 'CPF_CNPJ', '11111111111'),
			pPix('P5', 'DADOS_BANCARIOS', '', { banco: '748', agencia: '116', conta: '123', contaDv: '1', ispb: '1181521' }),
			pBoleto('B2', '8' + '1'.repeat(47)),
			{ seuNumero: 'X', forma: 'DOC', data: '2026-11-10', valor: 1 },
		];
		let erro;
		try {
			gerarRemessa(opcoes(pags, { empresa: empresa({ documento: '11222333000100' }) }));
		} catch (e) {
			erro = e;
		}
		expect(erro).toBeInstanceOf(ErroCnab);
		const achou = (seuNumero, campo) => erro.problemas.some((p) => p.seuNumero === seuNumero && p.campo === campo);
		expect(achou(null, 'empresa.documento')).toBe(true);
		expect(achou('T1', 'favorecido.documento')).toBe(true);
		expect(achou('T1', 'seuNumero')).toBe(true);
		expect(achou('T1', 'favorecido.nome')).toBe(true);
		expect(achou('T1', 'favorecido.banco')).toBe(true);
		expect(achou('T1', 'favorecido.conta')).toBe(true);
		expect(achou('B1', 'boleto.codigoBarras')).toBe(true);
		expect(achou('B1', 'valor')).toBe(true);
		expect(achou('C1', 'data')).toBe(true);
		const conta = erro.problemas.find((p) => p.seuNumero === 'C1' && p.campo === 'favorecido.conta');
		expect(conta.mensagem).toMatch(/PIX dados bancários/);
		expect(achou('P1', 'favorecido.pixChave')).toBe(true);
		expect(achou('P2', 'favorecido.pixChave')).toBe(true);
		expect(achou('P3', 'favorecido.pixChave')).toBe(true);
		expect(achou('P4', 'favorecido.pixChave')).toBe(true);
		expect(achou('P5', 'favorecido.ispb')).toBe(true);
		expect(erro.problemas.find((p) => p.seuNumero === 'B2').mensagem).toMatch(/conta de consumo\/tributo ainda não é paga pela remessa/);
		expect(achou('X', 'forma')).toBe(true);
		expect(erro.message).toMatch(/problema\(s\)/);
	});

	test('e-mail PIX acima de 77 caracteres é recusado', () => {
		expect(cnab.validarChavePix('EMAIL', `${'a'.repeat(70)}@exemplo.com`)).toMatch(/77/);
		expect(cnab.validarChavePix('EMAIL', 'a@b.com')).toBe('');
		expect(cnab.validarChavePix('TELEFONE', '+5551998765432')).toBe('');
	});
});

describe('exemplo do lote PIX 20/45 (manual p. 13)', () => {
	// Mesmos valores do exemplo; CPFs válidos no lugar de 999.999.999-99, DDD 51 no lugar de "DD" e e-mail fictício
	const fav = (n, pixTipo, pixChave, x = {}) => ({
		seuNumero: `PIX ${['TEL 01', 'EMAIL 02', 'CPF 03', 'ALEAT 04', 'CC 05'][n - 1]}`, forma: 'PIX', data: '2021-06-14', valor: 0.01, txid: 'ENDERECO',
		favorecido: { nome: `FAVORECIDO ${n}`, tipoInscricao: 1, documento: CPF_A, banco: '748', agencia: '00116', agenciaDv: '0', conta: '65432', contaDv: '1', pixTipo, pixChave, ...x },
	});
	const r = gerarRemessa({
		empresa: empresa({ nome: 'EMPRESA CONVENIADA', convenio: 'WWWW' }), nsa: 1, dataGeracao: new Date(2021, 5, 14, 13, 37, 51), versaoLote: '012',
		pagamentos: [
			fav(1, 'TELEFONE', '+5551999999999'), fav(2, 'EMAIL', 'xxxxxxx@gmail.com'), fav(3, 'CPF_CNPJ', CPF_A),
			fav(4, 'ALEATORIA', 'af99b9c1-999f-9d9b-9cc9-d1f9ef0f9c9d'), fav(5, 'DADOS_BANCARIOS', '', { ispb: '01181521', tipoConta: 'CC' }),
		],
	});
	const l = linhasDe(r.conteudo);
	const cpf14 = `000${CPF_A}`;

	test('14 registros, como no exemplo', () => {
		expect(l).toHaveLength(14);
		expect(pos(l[0], 1, 18)).toBe('74800000         2');
		expect(pos(l[1], 1, 18)).toBe('74800011C2045012 2');
		expect(pos(l[1], 73, 102).trim()).toBe('EMPRESA CONVENIADA');
	});

	test('segmentos A e B campo a campo', () => {
		[1, 2, 3, 4, 5].forEach((n) => {
			const a = l[2 * n];
			const b = l[2 * n + 1];
			const seqA = String(2 * n - 1).padStart(5, '0');
			const seqB = String(2 * n).padStart(5, '0');
			// movimento 0/00, câmara 009, banco 748, agência 00116, DV 0, conta 65432, DV 1
			expect(pos(a, 1, 43)).toBe(`74800013${seqA}A` + '000' + '009' + '748' + '00116' + '0' + '000000065432' + '1' + ' ');
			expect(pos(a, 44, 73)).toBe(`FAVORECIDO ${n}`.padEnd(30));
			expect(pos(a, 74, 93).trim()).toBe(['PIX TEL 01', 'PIX EMAIL 02', 'PIX CPF 03', 'PIX ALEAT 04', 'PIX CC 05'][n - 1]);
			expect(pos(a, 94, 134)).toBe('14062021BRL' + '0'.repeat(15) + '000000000000001');
			expect(pos(b, 1, 40)).toBe(`74800013${seqB}B0${n} 1${cpf14}ENDERECO`);
		});
		expect(pos(l[3], 128, 226).trimEnd()).toBe('+5551999999999');
		expect(pos(l[5], 128, 226).trimEnd()).toBe('xxxxxxx@gmail.com');
		expect(pos(l[7], 128, 226).trim()).toBe('');
		expect(pos(l[9], 128, 226).trimEnd()).toBe('af99b9c1-999f-9d9b-9cc9-d1f9ef0f9c9d');
		expect(pos(l[11], 68, 91)).toBe(`${cpf14}0118152101`);
	});

	test('trailers do exemplo', () => {
		expect(pos(l[12], 1, 41)).toBe('74800015         000012000000000000000005');
		// O exemplo mostra 000012 em 18–23 do trailer de arquivo; o layout manda a quantidade de lotes (1)
		expect(pos(l[13], 1, 29)).toBe('74899999         000001000014');
	});
});

describe('lerRetorno', () => {
	// Monta um retorno a partir de uma remessa: header 2, ocorrências por registro e segmentos Z
	function retornoSintetico() {
		const r = gerarRemessa(opcoes([pBoleto('B1'), pTed('T1'), pTed('T2'), pPix('P1', 'EMAIL', 'a@b.com')]));
		const l = linhasDe(r.conteudo);
		const oc = (linha, cod) => linha.slice(0, 230) + cod.padEnd(10);
		const saida = [];
		for (const linha of l) {
			const tipo = pos(linha, 8, 8);
			const seg = pos(linha, 14, 14);
			if (tipo === '0') {
				saida.push(linha.slice(0, 142) + '2' + linha.slice(143, 151) + '      ' + linha.slice(157));
			} else if (tipo === '1' && pos(linha, 12, 13) === '30') {
				saida.push(oc(linha.slice(0, 9) + '01' + linha.slice(11), ''));
			} else if (tipo === '3' && seg === 'J' && pos(linha, 18, 19) !== '52') {
				saida.push(oc(linha, '00'));
			} else if (tipo === '3' && seg === 'J') {
				saida.push(linha.trimEnd());
				saida.push(`7480001300003Z${'AUT123456789'.padEnd(64)}${'PROT-0001'.padEnd(25)}${' '.repeat(127)}00        `);
			} else if (tipo === '3' && seg === 'A' && pos(linha, 74, 93).trim() === 'T1') {
				saida.push(oc(linha.slice(0, 154) + '11112026' + '000000000250010' + linha.slice(177), 'BD'));
			} else if (tipo === '3' && seg === 'A' && pos(linha, 74, 93).trim() === 'T2') {
				saida.push(oc(linha, 'AGAN'));
			} else if (tipo === '3' && seg === 'A') {
				saida.push(oc(linha.slice(0, 14) + '999' + linha.slice(17), 'BF'));
			} else {
				saida.push(linha);
			}
		}
		return saida.join('\n') + '\n\n';
	}

	const ret = lerRetorno(retornoSintetico());

	test('header e lotes', () => {
		expect(ret).toMatchObject({ banco: '748', convenio: '4ABC', nsa: 12, dataGeracao: '2026-11-09', tipo: 'retorno' });
		expect(ret.lotes.map((l) => l.formaLancamento)).toEqual(['30', '41', '45']);
		expect(ret.lotes[0].tipoServico).toBe('01');
		expect(ret.avisos).toEqual([]);
	});

	test('pago com autenticação do Z, agendado, erro e cancelado', () => {
		const item = (sn) => ret.itens.find((i) => i.seuNumero === sn);
		expect(ret.itens).toHaveLength(4);
		expect(item('B1')).toMatchObject({ segmento: 'J', forma: 'BOLETO', situacao: 'PG', autenticacao: 'AUT123456789', protocolo: 'PROT-0001', valor: 1500.75, data: '2026-12-10', codigoBarras: CB_SICREDI, movimento: 'I' });
		expect(item('B1').ocorrencias).toEqual([{ codigo: '00', descricao: OCORRENCIAS['00'] }]);
		expect(item('T1')).toMatchObject({ segmento: 'A', forma: 'TED', situacao: 'AG', dataReal: '2026-11-11', valorReal: 2500.1 });
		expect(item('T2').situacao).toBe('ER');
		expect(item('T2').ocorrencias.map((o) => o.codigo)).toEqual(['AG', 'AN']);
		expect(item('T2').ocorrencias[1].descricao).toBe('Conta corrente/DV do favorecido inválido');
		expect(item('P1')).toMatchObject({ forma: 'PIX', movimento: 'C', situacao: 'CA' });
	});

	test('CRLF, linhas vazias e linhas com tamanho errado', () => {
		const r = gerarRemessa(opcoes([pCredito('C1')]));
		const l = linhasDe(r.conteudo);
		const texto = [l[0], '', l[1], `${l[2]}XX`, l[3], 'abc', l[4], l[5]].join('\r\n');
		const lido = lerRetorno(texto);
		expect(lido.tipo).toBe('remessa');
		expect(lido.avisos).toHaveLength(2);
		expect(lido.itens).toHaveLength(0);
		expect(lerRetorno(r.conteudo).itens[0]).toMatchObject({ seuNumero: 'C1', forma: 'CREDITO', situacao: null, valor: 10 });
	});

	test('erro do lote sem ocorrência no pagamento', () => {
		const r = gerarRemessa(opcoes([pCredito('C1')]));
		const l = linhasDe(r.conteudo);
		l[1] = l[1].slice(0, 230) + 'HA        ';
		expect(lerRetorno(l.join('\n')).itens[0].situacao).toBe('ER');
	});
});

describe('boleto', () => {
	test('linha digitável pública do Banco do Brasil → código de barras', () => {
		const { codigoBarras } = boleto.linhaDigitavelParaCodigoBarras('00190.00009 02819.136009 66281.313172 7 94420000017832');
		expect(codigoBarras).toBe('00197944200000178320000002819136006628131317');
		expect(boleto.validarCodigoBarras(codigoBarras)).toEqual({ valido: true, mensagem: '' });
		expect(boleto.dadosDoCodigoBarras(codigoBarras, new Date(2026, 10, 9))).toEqual({ banco: '001', moeda: '9', valor: 178.32, vencimento: '2023-08-14' });
		expect(boleto.codigoBarrasParaLinhaDigitavel(codigoBarras)).toBe('00190000090281913600966281313172794420000017832');
	});

	test('DVs errados são recusados com mensagem amigável', () => {
		expect(() => boleto.linhaDigitavelParaCodigoBarras('23793.38128 60082.677135 77000.063304 9 84410000013000')).toThrow(/2º campo/);
		expect(() => boleto.linhaDigitavelParaCodigoBarras('00190.00009 02819.136009 66281.313172 8 94420000017832')).toThrow(/dígito verificador geral/);
		expect(() => boleto.linhaDigitavelParaCodigoBarras('00190.00008 02819.136009 66281.313172 7 94420000017832')).toThrow(/1º campo/);
		expect(boleto.validarCodigoBarras('123').valido).toBe(false);
	});

	test('fator de vencimento: reinício em 22/02/2025', () => {
		const ref = new Date(2026, 10, 9);
		expect(boleto.vencimentoDoFator(1000, ref)).toBe('2025-02-22');
		expect(boleto.vencimentoDoFator(1656, ref)).toBe('2026-12-10');
		expect(boleto.vencimentoDoFator(9999, new Date(2025, 1, 1))).toBe('2025-02-21');
		expect(boleto.vencimentoDoFator(1000, new Date(2000, 6, 1))).toBe('2000-07-03');
		expect(boleto.vencimentoDoFator(0, ref)).toBeNull();
		expect(boleto.dadosDoCodigoBarras(codigoBarras('237', 0, 5000, '1'.repeat(25))).vencimento).toBeNull();
	});

	test('normalizarCodigo aceita 47 ou 44 e recusa conta de consumo', () => {
		expect(boleto.normalizarCodigo(boleto.codigoBarrasParaLinhaDigitavel(CB_SICREDI))).toBe(CB_SICREDI);
		expect(boleto.normalizarCodigo(CB_ITAU)).toBe(CB_ITAU);
		expect(() => boleto.normalizarCodigo('83640000001-1 33120138000-2 81243802132-8 51200021412-3')).toThrow(/conta de consumo\/tributo ainda não é paga pela remessa/);
		expect(() => boleto.normalizarCodigo('123')).toThrow(/47\) ou o código de barras \(44/);
	});
});

describe('dias úteis', () => {
	test('feriados de 2026', () => {
		const datas = du.feriadosNacionais(2026).map((f) => f.data);
		expect(datas).toEqual(expect.arrayContaining(['2026-02-16', '2026-02-17', '2026-04-03', '2026-06-04', '2026-11-20', '2026-01-01', '2026-12-25']));
		expect(du.feriadosNacionais(2023).map((f) => f.data)).not.toContain('2023-11-20');
	});

	test('ehDiaUtil e proximoDiaUtil', () => {
		expect(du.ehDiaUtil('2026-02-16')).toBe(false);
		expect(du.ehDiaUtil('2026-02-18')).toBe(true);
		expect(du.ehDiaUtil('2026-11-14')).toBe(false); // sábado
		expect(du.ehDiaUtil('2026-11-10', ['2026-11-10'])).toBe(false);
		expect(du.proximoDiaUtil('2026-02-14')).toBe('2026-02-18');
		expect(du.proximoDiaUtil('2026-04-03')).toBe('2026-04-06');
		expect(du.proximoDiaUtil('2026-06-04')).toBe('2026-06-05');
		expect(du.proximoDiaUtil('2026-11-20')).toBe('2026-11-23');
		expect(du.proximoDiaUtil('2026-11-10')).toBe('2026-11-10');
		expect(du.proximoDiaUtil('2026-11-10', ['2026-11-10'])).toBe('2026-11-11');
		expect(() => du.ehDiaUtil('2026-02-30')).toThrow();
	});

	test('separarDv e apenasDigitos', () => {
		expect(du.separarDv('0406-5')).toEqual({ numero: '0406', dv: '5' });
		expect(du.separarDv('20.623-7')).toEqual({ numero: '20623', dv: '7' });
		expect(du.separarDv('4541')).toEqual({ numero: '4541', dv: '' });
		expect(du.separarDv('013009070-8')).toEqual({ numero: '013009070', dv: '8' });
		expect(du.separarDv('1234-x')).toEqual({ numero: '1234', dv: 'X' });
		expect(du.separarDv('45981-36')).toEqual({ numero: '45981', dv: '3' });
		expect(du.apenasDigitos('11.222.333/0001-81')).toBe('11222333000181');
		expect(du.apenasDigitos(null)).toBe('');
	});
});
