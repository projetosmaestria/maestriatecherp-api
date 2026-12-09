/*
 * CNAB 240 de cobrança do Sicoob (services/financeiro/cobranca_bancaria/bancos/sicoob_cnab240.js) e código de barras do
 * boleto emitido pelo beneficiário (bancos/sicoob.js codigoBarras). Só dados fictícios; módulo puro, sem banco.
 * Posições conferidas com docs/manuais/bancos/sicoob/cnab240_cobranca.md (planilha oficial do Sicoob).
 * Rodar: npx jest test/financeiro/cobranca_cnab240_sicoob
 */
const sicoob = require('../../services/financeiro/cobranca_bancaria/bancos/sicoob');
const cnab = require('../../services/financeiro/cobranca_bancaria/bancos/sicoob_cnab240');
const { validarCodigoBarras } = require('../../services/financeiro/remessa_pagamento/boleto');

const pos = (l, ini, fim) => l.slice(ini - 1, fim);
const linhasDe = (conteudo) => conteudo.split('\r\n').slice(0, -1);

const CONVENIO = {
	numero_cliente: '19836', modalidade: 1, conta: { agencia: '4340', numero: '000001837-6' }, conta_corrente: '18376',
	layout_arquivo: '081', layout_lote: '040', arquivo_teste: 'N',
};
const EMPRESA = { nome: 'Empresa Fictícia de Testes Ltda', cnpj: '11222333000181' };
const DATA = new Date(2026, 10, 30, 9, 8, 7);

const boleto = (x = {}) => ({
	titulo: 10, seuNumero: 'NF 123/1', identificacao: '10', nossoNumero: 63296, valor: 150.5, vencimento: '2026-12-10', emissao: '2026-11-30',
	parcela: 2, especie: 'DM', aceite: false, bancoEmite: false, bancoDistribui: false,
	juros: { valorDia: 0.05, data: '2026-12-11' }, multa: { percentual: 2, data: '2026-12-11' }, desconto: { valor: 5, data: '2026-12-05' },
	protesto: { dias: 7, uteis: false }, negativacao: null, mensagens: ['Não receber após 30 dias', '', 'Segunda mensagem'],
	pagador: { documento: '123.456.789-09', nome: 'José da Silva Ação', endereco: 'Rua das Flores, 100', bairro: 'Centro Histórico da Cidade', cidade: 'Maringá', cep: '87000-123', uf: 'PR', email: 'a@b.com' },
	...x,
});

describe('Sicoob: nosso número e código de barras', () => {
	test('DV do exemplo da planilha (cooperativa 0001, cliente 1-9, nº 21 → 21-8) e da Ingá (63296 → 6)', () => {
		expect(sicoob.dv('0001', '19', 21)).toBe(8);
		expect(sicoob.dv('4340', '0000019836', 63296)).toBe(6);
	});

	test('código de barras válido, campo livre do Sicoob e linha digitável com 47 dígitos', () => {
		const r = sicoob.codigoBarras({ convenio: CONVENIO, nossoNumero: 63296, valor: 150.5, vencimento: '2026-12-10', parcela: 1 });
		expect(validarCodigoBarras(r.codigoBarras)).toEqual({ valido: true, mensagem: '' });
		expect(r.codigoBarras.slice(0, 3)).toBe('756');
		expect(r.codigoBarras.slice(9, 19)).toBe('0000015050');
		// carteira 1 + cooperativa 4340 + modalidade 01 + cliente 0019836 + nosso número 0063296 + DV 6 + parcela 001
		expect(r.codigoBarras.slice(19)).toBe('1434001001983600632966001');
		expect(r.linhaDigitavel).toMatch(/^\d{47}$/);
	});

	test('agência com DV e parcela', () => {
		const r = sicoob.codigoBarras({ convenio: { ...CONVENIO, conta: { agencia: '4340-7' } }, nossoNumero: 63296, valor: 10, vencimento: '2026-12-10', parcela: 3 });
		expect(r.codigoBarras.slice(19)).toBe('1434001001983600632966003');
		expect(validarCodigoBarras(r.codigoBarras).valido).toBe(true);
	});

	test('sem cliente ou com nosso número inválido recusa', () => {
		expect(() => sicoob.codigoBarras({ convenio: { conta: { agencia: '4340' } }, nossoNumero: 1, valor: 1, vencimento: '2026-12-10' })).toThrow(/cliente/);
		expect(() => sicoob.codigoBarras({ convenio: CONVENIO, nossoNumero: 0, valor: 1, vencimento: '2026-12-10' })).toThrow(/Nosso número/);
	});

	test('o perfil expõe o CNAB 240', () => {
		expect(typeof sicoob.cnab240.gerarRemessa).toBe('function');
		expect(typeof sicoob.cnab240.lerRetorno).toBe('function');
	});
});

describe('Sicoob CNAB 240: remessa de entrada', () => {
	const r = cnab.gerarRemessa({
		convenio: CONVENIO, empresa: EMPRESA, nsa: 123, data: DATA,
		itens: [{ movimento: 'ENTRADA', boleto: boleto() }, { movimento: 'ENTRADA', boleto: boleto({ nossoNumero: 21, valor: 49.5, juros: null, multa: null, desconto: null, protesto: null, mensagens: [], pagador: { ...boleto().pagador, documento: '04.252.011/0001-10' } }) }],
	});
	const ls = linhasDe(r.conteudo);
	const [h, hl, p, q, rr, s, p2, q2, r2, s2, tl, ta] = ls;

	test('240 colunas, CRLF em todas as linhas (inclusive a última), nome e contagem', () => {
		expect(r.conteudo.endsWith('\r\n')).toBe(true);
		expect(r.conteudo.replace(/\r\n/g, '').includes('\n')).toBe(false);
		expect(ls).toHaveLength(12);
		ls.forEach((l) => expect(l).toHaveLength(240));
		expect(r.registros).toBe(12);
		expect(r.nome).toBe('cb301123.rem');
		expect(r.titulos).toBe(2);
		expect(r.valorTotal).toBe(200);
	});

	test('header de arquivo', () => {
		expect(pos(h, 1, 8)).toBe('75600000');
		expect(pos(h, 18, 32)).toBe('211222333000181');
		expect(pos(h, 33, 52)).toBe(' '.repeat(20));
		expect(pos(h, 53, 58)).toBe('043400');
		expect(pos(h, 59, 71)).toBe('0000000018376');
		expect(pos(h, 72, 72)).toBe('0');
		expect(pos(h, 73, 102).trim()).toBe('EMPRESA FICTICIA DE TESTES LTDA'.slice(0, 30).trim());
		expect(pos(h, 103, 132).trim()).toBe('SICOOB');
		expect(pos(h, 143, 166)).toBe('130112026090807000123081');
		expect(pos(h, 167, 171)).toBe('00000');
		expect(pos(h, 192, 211)).toBe(' '.repeat(20));
	});

	test('header de lote', () => {
		expect(pos(hl, 1, 17)).toBe('75600011R01  040 ');
		expect(pos(hl, 18, 33)).toBe('2011222333000181');
		expect(pos(hl, 54, 73)).toBe('0434000000000018376 ');
		expect(pos(hl, 184, 207)).toBe('000001233011202600000000');
	});

	test('segmento P', () => {
		expect(pos(p, 1, 17)).toBe('7560001300001P 01');
		expect(pos(p, 18, 37)).toBe('0434000000000018376 ');
		// nosso número 63296-6 + parcela 02 + modalidade 01 + formulário 4 + 5 brancos
		expect(pos(p, 38, 57)).toBe('0000632966' + '02' + '01' + '4' + '     ');
		expect(pos(p, 58, 62)).toBe('10 22');
		expect(pos(p, 63, 77)).toBe('NF 123/1       ');
		expect(pos(p, 78, 85)).toBe('10122026');
		expect(pos(p, 86, 100)).toBe('000000000015050');
		expect(pos(p, 101, 109)).toBe('00000 02N');
		expect(pos(p, 110, 117)).toBe('30112026');
		expect(pos(p, 118, 141)).toBe('1' + '11122026' + '000000000000005');
		expect(pos(p, 142, 165)).toBe('1' + '05122026' + '000000000000500');
		expect(pos(p, 196, 220)).toBe('10' + ' '.repeat(23));
		expect(pos(p, 221, 240)).toBe('107' + '0   ' + '09' + '0000000000' + ' ');
	});

	test('segmento Q', () => {
		expect(pos(q, 1, 17)).toBe('7560001300002Q 01');
		expect(pos(q, 18, 33)).toBe('1000012345678909');
		expect(pos(q, 34, 73).trim()).toBe('JOSE DA SILVA ACAO');
		expect(pos(q, 114, 128)).toBe('CENTRO HISTORIC');
		expect(pos(q, 129, 136)).toBe('87000123');
		expect(pos(q, 137, 153)).toBe('MARINGA        PR');
		expect(pos(q, 154, 154)).toBe('0');
		expect(pos(q, 210, 212)).toBe('000');
		expect(pos(q2, 18, 33)).toBe('2004252011000110');
	});

	test('segmento R (multa %) e S (mensagens)', () => {
		expect(pos(rr, 1, 17)).toBe('7560001300003R 01');
		expect(pos(rr, 66, 89)).toBe('2' + '11122026' + '000000000000200');
		expect(pos(s, 1, 18)).toBe('7560001300004S 013');
		expect(pos(s, 19, 58).trim()).toBe('NAO RECEBER APOS 30 DIAS');
		expect(pos(s, 59, 98).trim()).toBe('SEGUNDA MENSAGEM');
	});

	test('título sem juros, multa, desconto e protesto vai com os códigos de isento', () => {
		expect(pos(p2, 9, 13)).toBe('00005');
		expect(pos(p2, 38, 47)).toBe(`00000000${21}${sicoob.dv('4340', '19836', 21)}`.slice(-10));
		expect(pos(p2, 118, 141)).toBe('0' + '00000000' + '0'.repeat(15));
		expect(pos(p2, 142, 165)).toBe('0' + '00000000' + '0'.repeat(15));
		expect(pos(p2, 221, 223)).toBe('300');
		expect(pos(r2, 66, 89)).toBe('0' + '00000000' + '0'.repeat(15));
		expect(pos(s2, 19, 218).trim()).toBe('');
	});

	test('trailers: registros do lote, títulos e valor; registros do arquivo', () => {
		expect(pos(tl, 1, 8)).toBe('75600015');
		expect(pos(tl, 18, 23)).toBe('000010'); // header de lote + 8 detalhes + trailer
		expect(pos(tl, 24, 29)).toBe('000002');
		expect(pos(tl, 30, 46)).toBe('00000000000020000');
		expect(pos(ta, 1, 8)).toBe('75699999');
		expect(pos(ta, 18, 29)).toBe('000001000012');
	});
});

describe('Sicoob CNAB 240: instruções e opções', () => {
	const b = boleto({ vencimento: '2027-01-15', valor: 175 });
	test('baixa (02), prorrogação (06) e valor (47) só com o P por padrão', () => {
		const r = cnab.gerarRemessa({
			convenio: CONVENIO, empresa: EMPRESA, nsa: 7, data: DATA,
			itens: [{ movimento: 'BAIXA', boleto: b }, { movimento: 'VENCIMENTO', boleto: b }, { movimento: 'VALOR', boleto: b }],
		});
		const ls = linhasDe(r.conteudo);
		expect(ls).toHaveLength(7);
		expect(ls.slice(2, 5).map((l) => pos(l, 9, 17))).toEqual(['00001P 02', '00002P 06', '00003P 47']);
		expect(pos(ls[3], 78, 100)).toBe('15012027000000000017500');
		expect(pos(ls[5], 18, 23)).toBe('000005');
		expect(r.nome).toBe('cb301107.rem');
	});

	test('opções: segmentos como o ACBr, valor pelo 31, convênio no header, sem S, arquivo de teste', () => {
		const r = cnab.gerarRemessa({
			convenio: { ...CONVENIO, arquivo_teste: 'S' }, empresa: EMPRESA, nsa: 8, data: DATA,
			opcoes: { segmentosInstrucao: 'PQRS', movimentoValor: '31', convenioNoHeader: true, segmentoS: false },
			itens: [{ movimento: 'ENTRADA', boleto: b }, { movimento: 'VALOR', boleto: b }],
		});
		const ls = linhasDe(r.conteudo);
		expect(ls.map((l) => (l[7] === '3' ? l[13] + l.slice(15, 17) : l[7])).join(',')).toBe('0,1,P01,Q01,R01,P31,Q31,R31,S31,5,9');
		expect(pos(ls[0], 33, 52).trim()).toBe('19836');
		expect(pos(ls[0], 192, 211).trim()).toBe('REMESSA-TESTE');
	});

	test('recusa movimento desconhecido e título sem nosso número', () => {
		expect(() => cnab.gerarRemessa({ convenio: CONVENIO, empresa: EMPRESA, nsa: 1, data: DATA, itens: [{ movimento: 'PROTESTAR', boleto: b }] })).toThrow(/não suportado/);
		expect(() => cnab.gerarRemessa({ convenio: CONVENIO, empresa: EMPRESA, nsa: 1, data: DATA, itens: [{ movimento: 'ENTRADA', boleto: boleto({ nossoNumero: null }) }] })).toThrow(/sem nosso número/);
	});
});

// ------------------------------------------------------------------------------------------- retorno fictício

const v15 = (x) => String(Math.round(x * 100)).padStart(15, '0');
const brancos = (n) => ' '.repeat(n);
/** Monta uma linha de 240 a partir de [posição inicial, texto] sobre brancos. */
function montar(partes) {
	const a = brancos(240).split('');
	for (const [ini, t] of partes) for (let i = 0; i < t.length; i++) a[ini - 1 + i] = t[i];
	return a.join('');
}
let seqRet = 0;
function tu({ oc, nn, dvNn, seu = '', venc = '10122026', valor = 150.5, tarifa = 0, motivos = '', banco = '000', u = {} }) {
	seqRet += 1;
	const t = montar([
		[1, '75600013'], [9, String(seqRet).padStart(5, '0')], [14, 'T'], [16, oc], [18, '0434000000000018376'],
		[38, nn ? `${String(nn).padStart(9, '0')}${dvNn}02014` : ''], [58, '1'], [59, seu], [74, venc], [82, v15(valor)], [97, banco],
		[106, seu], [131, '09'], [133, '1'], [134, '000012345678909'], [149, 'FULANO FICTICIO'], [199, v15(tarifa)], [214, motivos],
	]);
	seqRet += 1;
	const x = { juros: 0, desconto: 0, abatimento: 0, pago: 0, liquido: 0, ocorr: '30112026', credito: '00000000', ...u };
	const lu = montar([
		[1, '75600013'], [9, String(seqRet).padStart(5, '0')], [14, 'U'], [16, oc], [18, v15(x.juros)], [33, v15(x.desconto)], [48, v15(x.abatimento)],
		[63, v15(0)], [78, v15(x.pago)], [93, v15(x.liquido)], [108, v15(0)], [123, v15(0)], [138, x.ocorr], [146, x.credito], [211, '756'],
	]);
	return [t, lu];
}

describe('Sicoob CNAB 240: leitura do retorno', () => {
	seqRet = 0;
	const linhasRet = [
		montar([[1, '75600000'], [18, '211222333000181'], [53, '043400'], [59, '0000000018376'], [72, '0'], [73, 'EMPRESA FICTICIA'], [103, 'SICOOB'],
			[143, '2'], [144, '01122026'], [152, '061500'], [158, '000456'], [164, '08100000']]),
		montar([[1, '75600011T01  044 '], [18, '2011222333000181'], [34, 'CONV123'], [54, '043400000000018376'], [184, '00000456'], [192, '01122026'], [200, '02122026']]),
		...tu({ oc: '02', nn: 63296, dvNn: '6', seu: 'NF 1/1', tarifa: 0 }),
		...tu({ oc: '03', nn: 63297, dvNn: '3', seu: 'NF 2/1', motivos: '4851    ' }),
		...tu({ oc: '06', nn: 63296, dvNn: '6', seu: 'NF 1/1', tarifa: 1.9, motivos: '04', banco: '341', u: { juros: 3.25, pago: 153.75, liquido: 151.85, ocorr: '30112026', credito: '01122026' } }),
		...tu({ oc: '06', nn: 63298, dvNn: '0', seu: 'NF 3/1', motivos: '03', u: { pago: 150.5, liquido: 150.5, ocorr: '30112026', credito: '00000000' } }),
		...tu({ oc: '09', nn: 63299, dvNn: '1', seu: 'NF 4/1', motivos: '10' }),
		...tu({ oc: '25', nn: 63300, dvNn: '2', seu: 'NF 5/1', motivos: '' }),
		...tu({ oc: '28', nn: 63300, dvNn: '2', seu: 'NF 5/1', tarifa: 12.4, motivos: '0408' }),
		...tu({ oc: '14', nn: 63301, dvNn: '5', seu: 'NF 6/1', venc: '20012027' }),
		montar([[1, '75600015'], [18, '000018']]),
		montar([[1, '75699999'], [18, '000001000020']]),
	];
	const r = cnab.lerRetorno(linhasRet.join('\n')); // aceita LF também
	const ev = r.ocorrencias;

	test('cabeçalho', () => {
		expect(r).toMatchObject({
			banco: '756', beneficiario: '11222333000181', convenio: 'CONV123', agencia: '4340', conta: '18376', nsa: 456,
			dataGeracao: '2026-12-01', dataCredito: '2026-12-02', teste: false,
		});
		expect(ev).toHaveLength(8);
	});

	test('entrada confirmada com nosso número sem DV e seu número', () => {
		expect(ev[0]).toMatchObject({ tipo: 'ENTRADA', ocorrencia: '02', nossoNumero: 63296, nossoNumeroDv: '6', parcela: 2, seuNumero: 'NF 1/1', vencimento: '2026-12-10', valorTitulo: 150.5 });
	});

	test('rejeição com os motivos e o texto', () => {
		expect(ev[1]).toMatchObject({ tipo: 'REJEICAO', ocorrencia: '03', motivos: ['48', '51'], nossoNumero: 63297 });
		expect(ev[1].descricao).toMatch(/CEP inválido; CEP incompatível com a UF/);
	});

	test('liquidação com juros, tarifa, data de crédito do U e canal', () => {
		expect(ev[2]).toMatchObject({
			tipo: 'LIQUIDACAO', ocorrencia: '06', nossoNumero: 63296, valorPago: 153.75, juros: 3.25, tarifa: 1.9, valorLiquido: 151.85,
			dataOcorrencia: '2026-11-30', dataCredito: '2026-12-01', canal: 'Compensação eletrônica - banco 341',
		});
		expect(ev[2].chave).toBe('RET:06:63296:2026-11-30:153.75');
	});

	test('liquidação sem data de crédito no U usa a do header de lote', () => {
		expect(ev[3]).toMatchObject({ tipo: 'LIQUIDACAO', dataCredito: '2026-12-02', canal: 'Caixa (dinheiro)', valorPago: 150.5 });
	});

	test('baixa, protesto, tarifa e alteração de vencimento', () => {
		expect(ev[4]).toMatchObject({ tipo: 'BAIXA', ocorrencia: '09', nossoNumero: 63299, canal: 'Comandada pelo cliente (arquivo)' });
		expect(ev[5]).toMatchObject({ tipo: 'PROTESTO', ocorrencia: '25', nossoNumero: 63300 });
		expect(ev[6]).toMatchObject({ tipo: 'TARIFA', ocorrencia: '28', tarifa: 12.4, motivos: ['04', '08'] });
		expect(ev[6].chave).toBe('RET:28:63300:2026-11-30:0.00:04-08:12.40');
		expect(ev[7]).toMatchObject({ tipo: 'ALTERACAO', ocorrencia: '14', vencimento: '2027-01-20' });
	});

	test('chaves únicas e estáveis', () => {
		const chaves = ev.map((e) => e.chave);
		expect(new Set(chaves).size).toBe(chaves.length);
		expect(cnab.lerRetorno(linhasRet.join('\r\n') + '\r\n').ocorrencias.map((e) => e.chave)).toEqual(chaves);
	});

	test('recusa arquivo de outro banco e arquivo de remessa', () => {
		expect(() => cnab.lerRetorno(linhasRet.map((l) => `748${l.slice(3)}`).join('\n'))).toThrow(/banco 748/);
		const remessa = cnab.gerarRemessa({ convenio: CONVENIO, empresa: EMPRESA, nsa: 1, data: DATA, itens: [{ movimento: 'ENTRADA', boleto: boleto() }] });
		expect(() => cnab.lerRetorno(remessa.conteudo)).toThrow(/não é um retorno/);
	});
});

describe('Sicoob CNAB 240: remessa → retorno simulado (demo/retorno_simulado/sicoob.js) → lerRetorno', () => {
	const { gerar } = require('../../demo/retorno_simulado/sicoob');
	const remessa = cnab.gerarRemessa({
		convenio: CONVENIO, empresa: EMPRESA, nsa: 9, data: DATA,
		itens: [{ movimento: 'ENTRADA', boleto: boleto() }, { movimento: 'ENTRADA', boleto: boleto({ nossoNumero: 63297, seuNumero: 'NF 2/1', identificacao: '11', valor: 80 }) }],
	}).conteudo;

	test('sem ocorrências: entrada confirmada de cada título da remessa', () => {
		const texto = gerar({ remessa, data: new Date(2026, 11, 1, 8, 0, 0) });
		linhasDe(texto).forEach((l) => expect(l).toHaveLength(240));
		expect(texto.endsWith('\r\n')).toBe(true);
		const r = cnab.lerRetorno(texto);
		expect(r).toMatchObject({ banco: '756', beneficiario: '11222333000181', agencia: '4340', conta: '18376', nsa: 9, dataGeracao: '2026-12-01' });
		expect(r.ocorrencias.map((e) => [e.tipo, e.nossoNumero, e.nossoNumeroDv, e.seuNumero, e.identificacao, e.valorTitulo, e.vencimento, e.parcela])).toEqual([
			['ENTRADA', 63296, '6', 'NF 123/1', '10', 150.5, '2026-12-10', 2],
			['ENTRADA', 63297, '3', 'NF 2/1', '11', 80, '2026-12-10', 2],
		]);
		expect(r.ocorrencias[0].pagador).toEqual({ documento: '12345678909', nome: 'JOSE DA SILVA ACAO' });
	});

	test('rejeição, liquidação, tarifa e baixa de boleto antigo (fora da remessa)', () => {
		const r = cnab.lerRetorno(gerar({
			remessa, data: new Date(2026, 11, 2),
			ocorrencias: [
				{ nossoNumero: 63297, ocorrencia: '03', motivos: ['48'] },
				{ nossoNumero: 63296, ocorrencia: '06', motivos: '04', valorPago: 153.75, juros: 3.25, tarifa: 1.9, data: '2026-12-01', dataCredito: '2026-12-02' },
				{ nossoNumero: 63296, ocorrencia: '28', motivos: ['13'], tarifa: 1.9, data: '2026-12-01' },
				{ nossoNumero: 1500, ocorrencia: '09', motivos: '10', valorTitulo: 99.9, vencimento: '2026-10-05', seuNumero: 'DESK 77' },
			],
		}));
		const ev = r.ocorrencias;
		expect(ev.map((e) => e.tipo)).toEqual(['REJEICAO', 'LIQUIDACAO', 'TARIFA', 'BAIXA']);
		expect(ev[0]).toMatchObject({ nossoNumero: 63297, motivos: ['48'] });
		expect(ev[0].descricao).toMatch(/CEP inválido/);
		expect(ev[1]).toMatchObject({ nossoNumero: 63296, valorPago: 153.75, juros: 3.25, tarifa: 1.9, valorLiquido: 151.85, dataOcorrencia: '2026-12-01', dataCredito: '2026-12-02', valorTitulo: 150.5 });
		expect(ev[1].chave).toBe('RET:06:63296:2026-12-01:153.75');
		expect(ev[2]).toMatchObject({ tarifa: 1.9, motivos: ['13'] });
		expect(ev[3]).toMatchObject({ nossoNumero: 1500, seuNumero: 'DESK 77', valorTitulo: 99.9, vencimento: '2026-10-05', canal: 'Comandada pelo cliente (arquivo)' });
	});
});
