/*
 * Testes do CNAB 240 de cobrança da Caixa (SIGCB) no motor de cobrança registrada, só com dados fictícios:
 *  - nosso número: DV (exemplo do manual e números conferidos no desktop), formato gravado e leitura;
 *  - código de barras: exemplo real citado no levantamento (CIGAM) e validação pelo DV geral;
 *  - remessa: 240 colunas, CRLF, posições-chave, trailers, literal REMESSA-TESTE e opções de compatibilidade com o ACBr;
 *  - retorno: entrada, rejeição com motivo alfanumérico, liquidação com tarifa e data de crédito, baixa e estorno.
 * Rodar: npx jest test/financeiro/cobranca_cnab240_caixa
 */
const caixa = require('../../services/financeiro/cobranca_bancaria/bancos/caixa');
const bancos = require('../../services/financeiro/cobranca_bancaria/bancos');
const { validarCodigoBarras } = require('../../services/financeiro/remessa_pagamento/boleto');

const CRLF = '\r\n';
const pos = (l, ini, fim) => l.slice(ini - 1, fim);

const CONVENIO = { numero_cliente: '123456', conta: { agencia: '0123', numero: '00999-1' } };
const EMPRESA = { nome: 'Empresa Ficticia de Testes Ltda', cnpj: '11.222.333/0001-81' };

const boleto = (x = {}) => ({
	titulo: 10, seuNumero: 'NF 123/1', identificacao: '10', nossoNumero: 501, valor: 150.5, vencimento: '2026-12-20', emissao: '2026-11-30',
	especie: 'DM', aceite: false, juros: { valorDia: 0.05, data: '2026-12-21' }, multa: { percentual: 2, data: '2026-12-21' },
	desconto: null, protesto: null, mensagens: ['Não receber após 30 dias', 'Linha dois'],
	pagador: { documento: '123.456.789-09', nome: 'José da Silva Ação', endereco: 'Rua das Flores, 100', bairro: 'Centro', cidade: 'Cidade Exemplo', cep: '87000-123', uf: 'PR', email: 'a@b.com' },
	...x,
});

describe('Caixa: nosso número', () => {
	test('DV módulo 11: exemplo do manual e números conferidos no desktop', () => {
		expect(caixa.dv('14900000000000352')).toBe(2);
		expect(caixa.dv('14000000000022878')).toBe(3);
		expect(caixa.dv('14000000000022877')).toBe(5);
		expect(caixa.dv('14000000000022881')).toBe(3);
		expect(caixa.dv('14000000000022879')).toBe(1);
	});

	test('formata como o desktop e lê de volta só os 15 dígitos livres', () => {
		expect(caixa.formatarNossoNumero(22878, { agencia: '0123', numeroCliente: '123456' })).toBe('14000000000022878-3');
		expect(caixa.lerNossoNumero('14000000000022878-3')).toBe(22878);
		expect(caixa.lerNossoNumero('14000000000022878')).toBe(22878);
		expect(caixa.lerNossoNumero('22878')).toBe(22878);
		expect(caixa.lerNossoNumero(' 14900000000000352-2 ')).toBe(900000000000352);
		expect(caixa.lerNossoNumero('')).toBeNull();
		expect(caixa.lerNossoNumero('ABC')).toBeNull();
		expect(caixa.lerNossoNumero('99000000000022878-3')).toBeNull();
		expect(caixa.MAX_NOSSO_NUMERO).toBe(999999999999999);
		expect(() => caixa.formatarNossoNumero(0)).toThrow();
	});

	test('registrado no índice de bancos com CNAB 240 e sem API', () => {
		const p = bancos.perfil('104');
		expect(p.nome).toBe('Caixa');
		expect(p.capacidades).toEqual({ api: false, cnab240: true, pix: false });
		expect(p.criarCliente).toBeUndefined();
		expect(bancos.disponiveis().map((b) => b.codigo)).toEqual(expect.arrayContaining(['104', '756']));
	});
});

describe('Caixa: código de barras SIGCB', () => {
	test('confere com o exemplo real do levantamento (beneficiário 409437, nosso número 14900000000000352)', () => {
		// Fator 5947 (base antiga de 07/10/1997), valor 0000303800 (R$ 3.038,00)
		const venc = new Date(Date.UTC(1997, 9, 7) + 5947 * 86400000).toISOString().slice(0, 10);
		const r = caixa.codigoBarras({ convenio: { numero_cliente: '409437' }, nossoNumero: 900000000000352, valor: 3038, vencimento: venc });
		expect(r.codigoBarras).toBe('10496594700003038004094379900100040000003523');
		expect(validarCodigoBarras(r.codigoBarras).valido).toBe(true);
		expect(r.linhaDigitavel).toHaveLength(47);
		expect(caixa.campoLivre({ numero_cliente: '409437' }, 900000000000352)).toBe('4094379900100040000003523');
	});

	test('código de barras válido com dados fictícios e beneficiário de 7 dígitos recusado', () => {
		const r = caixa.codigoBarras({ convenio: CONVENIO, nossoNumero: 22878, valor: 1234.56, vencimento: '2026-12-20' });
		expect(r.codigoBarras.slice(0, 4)).toBe('1049');
		expect(r.codigoBarras.slice(19, 25)).toBe('123456');
		expect(validarCodigoBarras(r.codigoBarras).valido).toBe(true);
		expect(() => caixa.codigoBarras({ convenio: { numero_cliente: '1234567' }, nossoNumero: 1, valor: 1, vencimento: '2026-12-20' })).toThrow(/7 d/);
		expect(caixa.campoBeneficiario({ agencia: '0562', numeroCliente: '409437' })).toBe('0562/409437-9');
	});
});

describe('Caixa: remessa', () => {
	const data = new Date(2026, 10, 30, 14, 5, 9);
	const gerar = (extra = {}, itens = null) => caixa.cnab240.gerarRemessa({
		convenio: { ...CONVENIO, ...extra }, empresa: EMPRESA, nsa: 123, data,
		itens: itens || [
			{ movimento: 'ENTRADA', boleto: boleto() },
			{ movimento: 'ENTRADA', boleto: boleto({ nossoNumero: 502, valor: 49.5, seuNumero: 'NF 124/1', protesto: { dias: 10 }, multa: null, juros: null }) },
			{ movimento: 'BAIXA', boleto: boleto({ nossoNumero: 400, valor: 10 }) },
			{ movimento: 'VENCIMENTO', boleto: boleto({ nossoNumero: 401, valor: 20, vencimento: '2027-01-15' }) },
			{ movimento: 'VALOR', boleto: boleto({ nossoNumero: 402, valor: 30 }) },
		],
	});

	test('240 colunas, CRLF em todas as linhas, nome cbDDMMnn.rem e contagem', () => {
		const r = gerar();
		expect(r.conteudo.endsWith(CRLF)).toBe(true);
		const ls = r.conteudo.split(CRLF).slice(0, -1);
		expect(ls.every((l) => l.length === 240)).toBe(true);
		expect(r.conteudo.replace(/\r\n/g, '').includes('\n')).toBe(false);
		// header arq + header lote + (P Q R) × 2 + P × 3 + trailer lote + trailer arq
		expect(ls).toHaveLength(2 + 6 + 3 + 2);
		expect(r.registros).toBe(ls.length);
		expect(r.nome).toBe('cb301123.rem');
		expect(ls.map((l) => (l[7] === '3' ? l[13] : l[7])).join('')).toBe('01PQRPQRPPP59');
	});

	test('headers: beneficiário, agência com DV, NSA, versão do layout e literal de produção', () => {
		const [ha, hl] = gerar().conteudo.split(CRLF);
		expect(pos(ha, 1, 8)).toBe('10400000');
		expect(pos(ha, 18, 32)).toBe('211222333000181');
		expect(pos(ha, 53, 57)).toBe('00123');
		expect(pos(ha, 58, 58)).toMatch(/\d/);
		expect(pos(ha, 59, 64)).toBe('123456');
		expect(pos(ha, 65, 72)).toBe('00000000');
		expect(pos(ha, 73, 102)).toBe('EMPRESA FICTICIA DE TESTES LTD'); // 30 posições, corta à direita
		expect(pos(ha, 143, 157)).toBe('130112026140509');
		expect(pos(ha, 158, 163)).toBe('000123');
		expect(pos(ha, 164, 166)).toBe('101');
		expect(pos(ha, 192, 211).trim()).toBe('REMESSA-PRODUCAO');
		expect(pos(hl, 1, 17)).toBe('10400011R0100060 ');
		expect(pos(hl, 34, 39)).toBe('123456');
		expect(pos(hl, 60, 65)).toBe('123456');
		expect(pos(hl, 184, 191)).toBe('00000123');
		expect(pos(hl, 192, 199)).toBe('30112026');
	});

	test('segmentos P, Q e R da entrada com as posições do manual', () => {
		const ls = gerar().conteudo.split(CRLF);
		const [p, q, r] = [ls[2], ls[3], ls[4]];
		expect(pos(p, 9, 17)).toBe('00001P 01');
		expect(pos(p, 24, 29)).toBe('123456');
		expect(pos(p, 30, 40)).toBe('00000000000');
		expect(pos(p, 41, 57)).toBe('14000000000000501');
		expect(pos(p, 58, 62)).toBe('11220');
		expect(pos(p, 63, 73)).toBe('NF 123/1   ');
		expect(pos(p, 78, 85)).toBe('20122026');
		expect(pos(p, 86, 100)).toBe('000000000015050');
		expect(pos(p, 107, 109)).toBe('02N');
		expect(pos(p, 110, 117)).toBe('30112026');
		expect(pos(p, 118, 141)).toBe(`121122026${'000000000000005'}`);
		expect(pos(p, 142, 142)).toBe('0');
		expect(pos(p, 196, 220).trim()).toBe('NF 123/1');
		expect(pos(p, 221, 227)).toBe('3001060');
		expect(pos(p, 228, 240)).toBe('0900000000001');
		expect(pos(q, 9, 17)).toBe('00002Q 01');
		expect(pos(q, 18, 33)).toBe('1000012345678909');
		expect(pos(q, 34, 73).trim()).toBe('JOSE DA SILVA ACAO');
		expect(pos(q, 129, 136)).toBe('87000123');
		expect(pos(q, 152, 153)).toBe('PR');
		expect(pos(q, 210, 212)).toBe('000');
		expect(pos(r, 9, 17)).toBe('00003R 01');
		expect(pos(r, 66, 89)).toBe(`221122026${'000000000000200'}`);
		expect(pos(r, 100, 139).trim()).toBe('NAO RECEBER APOS 30 DIAS');
		expect(pos(r, 140, 179).trim()).toBe('LINHA DOIS');
		expect(pos(r, 180, 229).trim()).toBe('');
	});

	test('protesto, juros isentos e movimentos de instrução (02, 06, 47)', () => {
		const ls = gerar().conteudo.split(CRLF);
		const p2 = ls[5];
		expect(pos(p2, 118, 118)).toBe('3');
		expect(pos(p2, 221, 227)).toBe('1101060'); // protesto em 10 dias; baixa no padrão (60) ≥ protesto
		expect(pos(ls[7], 66, 66)).toBe('0'); // R sem multa
		expect(pos(ls[8], 14, 17)).toBe('P 02');
		expect(pos(ls[8], 43, 57)).toBe('000000000000400');
		expect(pos(ls[9], 14, 17)).toBe('P 06');
		expect(pos(ls[9], 78, 85)).toBe('15012027');
		expect(pos(ls[10], 14, 17)).toBe('P 47');
		expect(pos(ls[10], 86, 100)).toBe('000000000003000');
	});

	test('trailers com os totais', () => {
		const ls = gerar().conteudo.split(CRLF);
		const tl = ls[11];
		const ta = ls[12];
		expect(pos(tl, 1, 8)).toBe('10400015');
		expect(pos(tl, 18, 23)).toBe('000011'); // header + 9 detalhes + trailer
		expect(pos(tl, 24, 29)).toBe('000005');
		expect(pos(tl, 30, 46)).toBe('00000000000026000'); // 150,50 + 49,50 + 10 + 20 + 30
		expect(pos(ta, 1, 8)).toBe('10499999');
		expect(pos(ta, 18, 29)).toBe('000001000013');
	});

	test('REMESSA-TESTE, layout do ACBr, e-mail no R e brancos como o ACBr', () => {
		const r = gerar({ arquivo_teste: 'S', layout_arquivo: '050', layout_lote: '030', email_no_r: true, brancos_acbr: true, dias_baixa: 30 });
		const ls = r.conteudo.split(CRLF);
		expect(pos(ls[0], 192, 211)).toBe('REMESSA-TESTE       ');
		expect(pos(ls[0], 164, 166)).toBe('050');
		expect(pos(ls[1], 14, 16)).toBe('030');
		expect(pos(ls[2], 225, 227)).toBe('030');
		expect(pos(ls[2], 240, 240)).toBe(' ');
		expect(pos(ls[3], 210, 212)).toBe('   ');
		expect(pos(ls[4], 180, 229).trim()).toBe('a@b.com');
	});

	test('recusa NSA inválido, movimento desconhecido e boleto sem nosso número', () => {
		expect(() => caixa.cnab240.gerarRemessa({ convenio: CONVENIO, empresa: EMPRESA, nsa: 0, itens: [{ movimento: 'ENTRADA', boleto: boleto() }] })).toThrow();
		expect(() => gerar({}, [{ movimento: 'XYZ', boleto: boleto() }])).toThrow(/desconhecido/);
		expect(() => gerar({}, [{ movimento: 'ENTRADA', boleto: boleto({ nossoNumero: null }) }])).toThrow(/Nosso n/);
	});
});

// ------------------------------------------------------------------------------- retorno fictício

/** Linha de 240 a partir de { posição inicial: texto }. */
function montar(campos) {
	const a = Array(240).fill(' ');
	for (const [ini, txt] of Object.entries(campos)) for (let i = 0; i < txt.length; i++) a[Number(ini) - 1 + i] = txt[i];
	return a.join('');
}
const z = (v, t) => String(v).padStart(t, '0');

function segT(seq, mov, nn, { motivos = '', tarifa = 0, seu = 'NF 123/1', valor = 15050 } = {}) {
	const n17 = `14${z(nn, 15)}`;
	return montar({
		1: '10400013', 9: z(seq, 5), 14: 'T', 16: mov, 24: '123456', 39: '0', 40: n17.slice(0, 2), 42: n17.slice(2), 57: String(caixa.dv(n17)), 58: '1',
		59: seu.padEnd(11), 74: '20122026', 82: z(valor, 15), 97: '104', 106: seu.padEnd(25), 131: '09', 149: 'JOSE DA SILVA', 199: z(tarifa, 15),
		214: motivos.padEnd(10),
	});
}
function segU(seq, mov, { juros = 0, desconto = 0, pago = 0, liquido = 0, ocorrencia = '00000000', credito = '00000000' } = {}) {
	return montar({
		1: '10400013', 9: z(seq, 5), 14: 'U', 16: mov, 18: z(juros, 15), 33: z(desconto, 15), 48: z(0, 15), 63: z(0, 15),
		78: z(pago, 15), 93: z(liquido, 15), 108: z(0, 30), 138: ocorrencia, 146: credito,
	});
}

function retornoFicticio() {
	const ls = [
		montar({ 1: '104', 4: '0000', 8: '0', 18: '2', 19: '11222333000181', 53: '00123', 58: '4', 59: '123456', 73: 'EMPRESA FICTICIA', 103: 'C ECON FEDERAL', 143: '2', 144: '01122026', 152: '080000', 158: '000045', 164: '040', 192: 'RETORNO-TESTE' }),
		montar({ 1: '10400011T01', 14: '030', 18: '2', 60: '123456', 184: '00000045', 192: '01122026', 200: '02122026' }),
		segT(1, '02', 501), segU(2, '02', { ocorrencia: '30112026' }),
		segT(3, '03', 502, { motivos: 'VB48' }), segU(4, '03', { ocorrencia: '30112026' }),
		segT(5, '06', 503, { tarifa: 250, motivos: '030100' }), segU(6, '06', { juros: 120, desconto: 0, pago: 15170, liquido: 14920, ocorrencia: '30112026', credito: '01122026' }),
		segT(7, '09', 504, { motivos: '10' }), segU(8, '09', { ocorrencia: '30112026' }),
		segT(9, '44', 505), segU(10, '44', { ocorrencia: '30112026' }),
		segT(11, '28', 506, { tarifa: 180, motivos: '02' }), segU(12, '28', { ocorrencia: '30112026' }),
		montar({ 1: '10400015', 18: z(14, 6) }),
		montar({ 1: '10499999', 18: z(1, 6), 24: z(16, 6) }),
	];
	return ls.join('\n'); // retorno com LF (o leitor aceita LF e CRLF)
}

describe('Caixa: retorno', () => {
	const r = caixa.cnab240.lerRetorno(retornoFicticio());

	test('cabeçalho do arquivo', () => {
		expect(r).toMatchObject({ banco: '104', beneficiario: '123456', agencia: '00123-4', conta: '', nsa: 45, dataGeracao: '2026-12-01', teste: true, preCritica: false });
		expect(r.ocorrencias).toHaveLength(6);
	});

	test('entrada confirmada', () => {
		const e = r.ocorrencias[0];
		expect(e).toMatchObject({ tipo: 'ENTRADA', ocorrencia: '02', nossoNumero: 501, seuNumero: 'NF 123/1', vencimento: '2026-12-20', valorTitulo: 150.5, motivos: [] });
		expect(e.chave).toBe('RET:02:501:2026-11-30:0.00');
	});

	test('rejeição com motivo alfanumérico', () => {
		const e = r.ocorrencias[1];
		expect(e.tipo).toBe('REJEICAO');
		expect(e.motivos).toEqual(['VB', '48']);
		expect(e.descricao).toMatch(/Entrada rejeitada: VB Registro duplicado; 48 CEP inv/);
	});

	test('liquidação com tarifa, juros, canal e data de crédito', () => {
		const e = r.ocorrencias[2];
		expect(e).toMatchObject({
			tipo: 'LIQUIDACAO', ocorrencia: '06', nossoNumero: 503, valorPago: 151.7, valorLiquido: 149.2, juros: 1.2, tarifa: 2.5,
			dataOcorrencia: '2026-11-30', dataCredito: '2026-12-01', canal: 'Agência Caixa (dinheiro)',
		});
		expect(e.chave).toBe('RET:06:503:2026-11-30:151.70');
		expect(caixa.formatarNossoNumero(e.nossoNumero)).toBe('14000000000000503-' + e.dvNossoNumero);
	});

	test('baixa a pedido do beneficiário, estorno e tarifa', () => {
		expect(r.ocorrencias[3]).toMatchObject({ tipo: 'BAIXA', ocorrencia: '09', nossoNumero: 504, canal: 'A pedido do beneficiário (arquivo)' });
		expect(r.ocorrencias[4]).toMatchObject({ tipo: 'OUTRA', ocorrencia: '44' });
		expect(r.ocorrencias[4].descricao).toMatch(/Estorno/);
		expect(r.ocorrencias[5]).toMatchObject({ tipo: 'TARIFA', ocorrencia: '28', tarifa: 1.8, motivos: ['02'] });
		expect(r.ocorrencias[5].descricao).toMatch(/Manutenção de título vencido/);
	});

	test('recusa arquivo de outro banco e remessa', () => {
		expect(() => caixa.cnab240.lerRetorno(montar({ 1: '756', 4: '0000', 8: '0' }))).toThrow(/Caixa/);
		const rem = caixa.cnab240.gerarRemessa({ convenio: CONVENIO, empresa: EMPRESA, nsa: 1, itens: [{ movimento: 'BAIXA', boleto: boleto() }] });
		expect(() => caixa.cnab240.lerRetorno(rem.conteudo)).toThrow(/remessa/);
	});

	test('a remessa gerada é lida pelas mesmas posições do retorno no nosso número', () => {
		const rem = caixa.cnab240.gerarRemessa({ convenio: CONVENIO, empresa: EMPRESA, nsa: 1, itens: [{ movimento: 'ENTRADA', boleto: boleto({ nossoNumero: 22878 }) }] });
		const p = rem.conteudo.split(CRLF)[2];
		expect(caixa.lerNossoNumero(`${pos(p, 41, 57)}-${caixa.dv(pos(p, 41, 57))}`)).toBe(22878);
	});
});

describe('Caixa: remessa → retorno simulado → lerRetorno', () => {
	const simulador = require('../../demo/retorno_simulado/caixa');
	const rem = caixa.cnab240.gerarRemessa({
		convenio: { ...CONVENIO, conta: { ...CONVENIO.conta, dv_agencia: '7' }, dias_baixa: 15 }, empresa: EMPRESA, nsa: 7, data: new Date(2026, 10, 30),
		itens: [{ movimento: 'ENTRADA', boleto: boleto({ nossoNumero: 22878 }) }, { movimento: 'ENTRADA', boleto: boleto({ nossoNumero: 22879, valor: 80, seuNumero: 'NF 9' }) }],
	});

	test('convênio: dv_agencia e dias_baixa (0 usa o padrão)', () => {
		const p = rem.conteudo.split(CRLF)[2];
		expect(pos(p, 23, 23)).toBe('7');
		expect(pos(p, 225, 227)).toBe('015');
		const zero = caixa.cnab240.gerarRemessa({ convenio: { ...CONVENIO, dias_baixa: 0 }, empresa: EMPRESA, nsa: 1, itens: [{ movimento: 'ENTRADA', boleto: boleto() }] });
		expect(pos(zero.conteudo.split(CRLF)[2], 225, 227)).toBe('060');
	});

	test('sem ocorrências: entrada confirmada para cada título', () => {
		const texto = simulador.gerar({ remessa: rem.conteudo, data: new Date(2026, 11, 1) });
		expect(texto.split(CRLF).slice(0, -1).every((l) => l.length === 240)).toBe(true);
		const r = caixa.cnab240.lerRetorno(texto);
		expect(r).toMatchObject({ banco: '104', beneficiario: '123456', agencia: '00123-7', teste: false });
		expect(r.ocorrencias.map((e) => [e.tipo, e.nossoNumero, e.seuNumero])).toEqual([['ENTRADA', 22878, 'NF 123/1'], ['ENTRADA', 22879, 'NF 9']]);
		expect(r.ocorrencias[0]).toMatchObject({ valorTitulo: 150.5, vencimento: '2026-12-20' });
	});

	test('liquidação, rejeição, baixa e título antigo do desktop', () => {
		const texto = simulador.gerar({
			remessa: rem.conteudo, data: new Date(2026, 11, 2),
			ocorrencias: [
				{ nossoNumero: 22878, ocorrencia: '06', juros: 1.2, tarifa: 2.5, data: '2026-12-02', dataCredito: '2026-12-03', canal: '03', forma: '01' },
				{ nossoNumero: 22879, ocorrencia: '03', motivos: ['VB', '48'] },
				{ nossoNumero: 22881, ocorrencia: '09', canal: '10', valorTitulo: 99.9, vencimento: '2026-10-10', seuNumero: 'ANTIGO 1' },
			],
		});
		const [liq, rej, bx] = caixa.cnab240.lerRetorno(texto).ocorrencias;
		expect(liq).toMatchObject({ tipo: 'LIQUIDACAO', valorPago: 151.7, valorLiquido: 149.2, juros: 1.2, tarifa: 2.5, dataOcorrencia: '2026-12-02', dataCredito: '2026-12-03', canal: 'Agência Caixa (dinheiro)' });
		expect(liq.chave).toBe('RET:06:22878:2026-12-02:151.70');
		expect(caixa.formatarNossoNumero(liq.nossoNumero)).toBe(`14000000000022878-${liq.dvNossoNumero}`);
		expect(rej).toMatchObject({ tipo: 'REJEICAO', motivos: ['VB', '48'] });
		expect(bx).toMatchObject({ tipo: 'BAIXA', nossoNumero: 22881, seuNumero: 'ANTIGO 1', valorTitulo: 99.9, canal: 'A pedido do beneficiário (arquivo)' });
	});
});
