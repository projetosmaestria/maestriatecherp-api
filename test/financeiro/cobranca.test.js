/*
 * Recebimentos > Cobranças: motor da carta de cobrança (marcadores do desktop) e 2ª via do boleto (sem banco).
 */
const carta = require('../../services/financeiro/cobranca/carta');
const boletoPdf = require('../../services/financeiro/cobranca/boleto_pdf');
const boletoUtil = require('../../services/financeiro/remessa_pagamento/boleto');

const ctx = {
	empresa: { razao_social: 'EMPRESA & CIA', cnpj: '00.000.000/0001-00', endereco: 'Rua A', numero: '10', complemento: 'Sala 2', cidade: 'Maringá', estado: 'PR' },
	cliente: { nome: 'Cliente <Teste>', cpf: '000.000.000-00', email: 'c@x.com' },
	nota: { numero: 55, serie: '1' }, pix: '000201PIX', link: 'https://pague.exemplo/x',
	vencidos: [{ documento: '99', parcela: 1, valor: 10, vencimento: '2026-10-01' }, { documento: '98', parcela: 3, valor: 20, vencimento: '2026-10-05' }],
	aVencer: [{ documento: '97', parcela: 2, valor: 30, vencimento: '2026-12-01' }],
};
const titulo = { codigo: 1, documento: '123', parcela: 2, valor: 1500.5, vencimento: '2026-11-20', filial: 1, cliente: 1 };

describe('carta de cobrança', () => {
	test('decodifica o modelo gravado pelo desktop (latin1, ¤ = aspas, ¥ = barra invertida)', () => {
		expect(carta.decodificar(Buffer.from('a ¤b¤ ¥n »C1[000]', 'latin1'))).toBe('a "b" \\n »C1[000]');
	});

	test('troca os marcadores com rótulo como o desktop, inclusive nota, Pix e link', () => {
		const texto = carta.montar('»C1[000]|»N0[000]|»G1[000]|»G2[000]|»G3[000]|»F1[000]|»G4[000]|»G0[000]|»E4[000]', titulo, ctx);
		expect(texto).toBe('Cliente <Teste>|Documento: 123|Parcela: 2|Valor: 1.500,50|Vencimento: 20/11/2026|1 - 000000055|000201PIX|https://pague.exemplo/x|Rua A, 10 - Sala 2');
	});

	test('marcador com tamanho completa com espaços e corta (como o Espacos do desktop)', () => {
		expect(carta.montar('[»E1[20]]', titulo, ctx)).toBe('[EMPRESA & CIA       ]');
		expect(carta.montar('[»E1[04]]', titulo, ctx)).toBe('[EMPR]');
	});

	test('laços de vencidos e a vencer repetem a linha seguinte (no laço, »G4 é a parcela)', () => {
		const texto = carta.montar('Vencidos:\n»»[LOOPVENCIDAS]\n»N1[000] »G4[000] »G5[000] »G6[000]\nA vencer:\n»»[LOOPAVENCER]\n»N2[000] »G9[000]\nfim', titulo, ctx);
		expect(texto.split('\r\n')).toEqual([
			'Vencidos:', 'Documento: 99 Parcela: 1 Valor: 10,00 Vencimento: 01/10/2026', 'Documento: 98 Parcela: 3 Valor: 20,00 Vencimento: 05/10/2026',
			'A vencer:', 'Documento: 97 Vencimento: 01/12/2026', 'fim',
		]);
	});

	test('no modelo HTML os valores trocados são escapados', () => {
		expect(carta.montar('<b>»C1[000]</b> »E1[000]', titulo, ctx, { html: true })).toBe('<b>Cliente &lt;Teste&gt;</b> EMPRESA &amp; CIA');
	});

	test('marcador desconhecido fica como está', () => {
		expect(carta.montar('»Z9[000]', titulo, ctx)).toBe('»Z9[000]');
	});
});

describe('2ª via do boleto', () => {
	const linha = '74891126280075580718747627561062417790000132000';

	test('linha digitável formatada e banco pelo código de barras', () => {
		expect(boletoPdf.linhaFormatada(linha)).toBe('74891.12628 00755.807187 47627.561062 4 17790000132000');
		const { codigoBarras } = boletoUtil.linhaDigitavelParaCodigoBarras(linha);
		expect(boletoPdf.bancoDoCodigo(codigoBarras)).toEqual({ codigo: '748', nome: 'Sicredi', rotulo: '748-X' });
	});

	test('gera o PDF com um boleto por página', async () => {
		const { codigoBarras } = boletoUtil.linhaDigitavelParaCodigoBarras(linha);
		const b = {
			codigo_barras: codigoBarras, linha_digitavel: linha, valor: 1320, vencimento: '2027-04-12', nosso_numero: '26/200755-8', documento: 'D1',
			data_documento: '2026-11-01', data_processamento: '2026-11-13', carteira: '1', aceite: 'N', agencia_codigo: '0001 / 1', instrucoes: 'Multa de 2%.',
			beneficiario: { nome: 'Empresa Fictícia', documento: '00.000.000/0001-00', endereco: 'Rua A, 1' }, pagador: { nome: 'Cliente', documento: '', endereco: '' },
		};
		const pdf = await boletoPdf.gerar([b, b]);
		expect(pdf.slice(0, 5).toString()).toBe('%PDF-');
		expect((pdf.toString('latin1').match(/\/Type \/Page\b/g) || []).length).toBe(2);
	});
});
