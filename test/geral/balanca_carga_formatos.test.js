const formatos = require('../../services/integracao/balanca_carga/formatos');

/*
 * Layouts da carga das balanças (services/integracao/balanca_carga/formatos.js), conferidos campo a campo com o
 * ACBrCargaBal (Fontes/ACBrDiversos/ACBrCargaBal.pas) e com os valores fixos do desktop (uIntegracaoBalanca.pas:
 * etiqueta 1, validade 0, setor 1 "GERAL").
 */

const produtos = [
	{ codigo: 123, descricao: 'Queijo Mussarela fatiado', preco: 39.9, tipo: 'peso' },
	{ codigo: 45, descricao: 'Pão de queijo', preco: 1234.5, tipo: 'unidade' },
];
const linhas = (arquivo) => arquivo.conteudo.toString('latin1').split('\r\n').filter(Boolean);
const arquivo = (modelo, nome) => formatos.gerar(modelo, produtos).find((a) => a.nome === nome);

describe('carga das balanças: formatos do ACBr', () => {
	test('modelos do desktop (0 a 9) e nomes dos arquivos', () => {
		expect(formatos.MODELOS.map((m) => m.codigo)).toEqual(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9']);
		const nomes = (m) => formatos.gerar(m, produtos).map((a) => a.nome);
		expect(nomes(0)).toEqual(['CADTXT.TXT', 'SETORTXT.TXT']);
		expect(nomes(1)).toEqual(['TXITENS.TXT']);
		expect(nomes(2)).toEqual(['PRODUTOS.TXT']);
		expect(nomes(3)).toEqual(['PRODUTOS.TXT']);
		for (const m of [4, 5, 6, 9]) expect(nomes(m)).toEqual(['ITENSMGV.TXT', 'DEPTO.TXT']);
		expect(nomes(7)).toEqual(['PRODUTOS.TXT']);
		expect(nomes(8)).toEqual(['RAMUZA_ORIGINAL.TXT']);
		expect(() => formatos.gerar(10, produtos)).toThrow(/não reconhecido/);
	});

	test('Filizola: código 6, P/U, descrição 22, preço 7 em centavos, validade 3, 126 brancos e tara 4', () => {
		const [l1, l2] = linhas(arquivo(0, 'CADTXT.TXT'));
		expect(l1).toBe(`000123PQueijo Mussarela fatia0003990000${' '.repeat(126)}0000`);
		expect(l1).toHaveLength(6 + 1 + 22 + 7 + 3 + 126 + 4);
		expect(l2.slice(0, 7)).toBe('000045U');
		expect(l2.slice(29, 36)).toBe('0123450');
		const setores = linhas(arquivo(0, 'SETORTXT.TXT'));
		expect(setores).toEqual(['GERAL       0001230001000', 'GERAL       0000450002000']);
	});

	test('Toledo: setor 2, etiqueta 2, tipo, código 6, preço 6, validade 3, descrição 50 e receita 250', () => {
		const [l1, l2] = linhas(arquivo(1, 'TXITENS.TXT'));
		expect(l1.slice(0, 20)).toBe('01010000123003990000');
		expect(l1).toHaveLength(2 + 2 + 1 + 6 + 6 + 3 + 50 + 250);
		expect(l2.slice(4, 5)).toBe('1');
		expect(l2.slice(11, 17)).toBe('123450');
	});

	test('Toledo MGV5/6/7: ITENSMGV com os campos zerados do desktop e DEPTO "GERAL"', () => {
		for (const m of [4, 5, 6]) {
			const [l1] = linhas(arquivo(m, 'ITENSMGV.TXT'));
			expect(l1.slice(0, 18)).toBe('010000123003990000');
			expect(l1.slice(18, 68)).toBe('Queijo Mussarela fatiado'.padEnd(50));
			expect(l1.slice(68)).toBe('000000' + '0000' + '000000' + '11' + '0000' + '000000000000' + '00000000000' + '0' + '0000' + '0000' + '0000' + '00000000' + '0000' + '000000000000');
			expect(linhas(arquivo(m, 'DEPTO.TXT'))).toEqual([`01${'GERAL'.padEnd(40)}`]);
		}
	});

	test('Toledo MGV5 Ver1: informação extra = código do produto e o final da versão 1', () => {
		const [l1] = linhas(arquivo(9, 'ITENSMGV.TXT'));
		expect(l1.slice(68)).toBe('000123' + '000' + '0000' + '11' + '0000' + '000000000000' + '00000000000' + '0' + '00');
	});

	test('Urano: LF STX, código 5, tipo, descrição 20, preço com vírgula, validade 4, D, soma em hexa e ETX', () => {
		const [l1] = linhas(arquivo(2, 'PRODUTOS.TXT'));
		const corpo = '\x0A\x0200123PQueijo Mussarela fat000039,900000D';
		const soma = [...corpo].reduce((t, c) => t + c.charCodeAt(0), 0).toString(16).toUpperCase().padStart(4, '0');
		expect(l1).toBe(`${corpo}${soma}\x03`);
	});

	test('Urano (S): DLE STX, código 6, descrição 30, preço com ponto, 28 brancos e soma em hexa minúsculo', () => {
		const [l1] = linhas(arquivo(3, 'PRODUTOS.TXT'));
		const inform = `000123PQueijo Mussarela fatiado      000039.900000D0000${' '.repeat(28)}`;
		const soma = [...inform].reduce((t, c) => t + c.charCodeAt(0), 0).toString(16).padStart(4, '0');
		expect(l1).toBe(`\x10\x02${inform}${soma}\x03`);
	});

	test('Urano URF32: código com brancos, *, tipo 0/6, preço com vírgulas em 9 e validade em dias', () => {
		const [l1, l2] = linhas(arquivo(7, 'PRODUTOS.TXT'));
		expect(l1).toBe('   123*0Queijo Mussarela fat    39,90    0D');
		expect(l2).toBe('    45*6Pão de queijo        1,234,50    0D');
	});

	test('Ramuza: PLU sequencial, A0, preço 6, tipo 0/1, etiqueta 01, 12 informações nutricionais e descrição entre ##', () => {
		const [l1, l2] = linhas(arquivo(8, 'RAMUZA_ORIGINAL.TXT'));
		expect(l1.startsWith('0001A0000123003990' + '0' + '000' + '0'.repeat(13) + '00000' + '01')).toBe(true);
		expect(l2.slice(0, 4)).toBe('0002');
		expect(l1.endsWith(`##${'Queijo Mussarela fatiado'.padEnd(24)}####`)).toBe(true);
		expect(l1).toContain('01' + '00000' + '000' + '02' + '00000' + '000');
	});

	test('preço: RoundTo do Delphi (meio exato para o par) e LFill trunca', () => {
		expect(formatos.arredondarCentavos(10.125)).toBe(10.12);
		expect(formatos.arredondarCentavos(10.135)).toBe(10.14);
		expect(formatos.arredondarCentavos(10.1234567)).toBe(10.12);
		expect(formatos._int.lfillValor(0.29, 6)).toBe('000029');
		expect(formatos._int.lfillValor(1.15, 6)).toBe('000115');
	});

	test('ANSI (latin1) com CRLF e corte nos tamanhos', () => {
		const [a] = formatos.gerar(1, [{ codigo: 1, descricao: 'Açaí “especial”', preco: 1, tipo: 'peso' }]);
		const texto = a.conteudo.toString('latin1');
		expect(texto.endsWith('\r\n')).toBe(true);
		expect(texto).toContain('Açaí ?especial?');
		expect(a.conteudo.includes(Buffer.from([0xe7]))).toBe(true); // ç em latin1
		const [b] = formatos.gerar(1, [{ codigo: 12345678, descricao: 'x', preco: 1, tipo: 'peso' }]);
		expect(b.conteudo.toString('latin1').slice(5, 11)).toBe('123456');
	});
});
