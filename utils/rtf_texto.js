/*
 * Texto simples de um campo gravado pelo SAX desktop num editor de texto rico (TRxDBRichEdit, formato RTF), para as
 * telas do SAX Web mostrarem e editarem a observação. Texto que não é RTF volta como está.
 *
 *   rtfParaTexto('{\\rtf1\\ansi ... Linha 1\\par Linha 2}')  ->  'Linha 1\nLinha 2'
 *
 * Ignora tabelas de fontes, cores, estilos e os grupos "\*" (destinos que o leitor pode pular); \'xx no código de
 * página do Windows (cp1252); \uN com o caractere substituto seguinte pulado (\ucN).
 */

const CP1252 = {
	0x80: 0x20AC, 0x82: 0x201A, 0x83: 0x0192, 0x84: 0x201E, 0x85: 0x2026, 0x86: 0x2020, 0x87: 0x2021, 0x88: 0x02C6, 0x89: 0x2030,
	0x8A: 0x0160, 0x8B: 0x2039, 0x8C: 0x0152, 0x8E: 0x017D, 0x91: 0x2018, 0x92: 0x2019, 0x93: 0x201C, 0x94: 0x201D, 0x95: 0x2022,
	0x96: 0x2013, 0x97: 0x2014, 0x98: 0x02DC, 0x99: 0x2122, 0x9A: 0x0161, 0x9B: 0x203A, 0x9C: 0x0153, 0x9E: 0x017E, 0x9F: 0x0178,
};

// Grupos que não são texto do documento
const DESTINOS = new Set([
	'fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'object', 'header', 'footer', 'headerl', 'headerr', 'footerl', 'footerr',
	'listtable', 'listoverridetable', 'rsidtbl', 'generator', 'xmlnstbl', 'themedata', 'colorschememapping', 'latentstyles',
	'datastore', 'filetbl', 'revtbl', 'pgdsctbl', 'fldinst', 'bkmkstart', 'bkmkend', 'field',
]);
const ESPECIAIS = { par: '\n', line: '\n', sect: '\n', page: '\n', tab: '\t', emdash: '—', endash: '–', bullet: '•', lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”', emspace: ' ', enspace: ' ', qmspace: ' ' };

const ehRtf = (texto) => /^\s*\{\\rtf/.test(String(texto ?? ''));

function rtfParaTexto(rtf) {
	if (rtf === null || rtf === undefined) return '';
	const s = Buffer.isBuffer(rtf) ? rtf.toString('latin1') : String(rtf);
	if (!ehRtf(s)) return s;

	const padrao = /\\([a-z]{1,32})(-?\d{1,10})? ?|\\'([0-9a-f]{2})|\\([^a-z])|([{}])|[\r\n]+|(.)/gis;
	const pilha = [];
	let ignorar = false;
	let uc = 1;
	let pular = 0;
	let saida = '';
	let m;
	while ((m = padrao.exec(s)) !== null) {
		const [, palavra, arg, hexa, simbolo, chave, letra] = m;
		if (chave) {
			pular = 0;
			if (chave === '{') pilha.push({ ignorar, uc });
			else if (pilha.length) ({ ignorar, uc } = pilha.pop());
		} else if (simbolo) {
			pular = 0;
			if (simbolo === '*') ignorar = true;
			else if (!ignorar) {
				if (simbolo === '~') saida += ' ';
				else if (simbolo === '_') saida += '-';
				else if ('{}\\'.includes(simbolo)) saida += simbolo;
			}
		} else if (palavra) {
			pular = 0;
			const p = palavra.toLowerCase();
			if (DESTINOS.has(p)) ignorar = true;
			else if (ignorar) continue;
			else if (ESPECIAIS[p] !== undefined) saida += ESPECIAIS[p];
			else if (p === 'uc') uc = Number(arg) || 0;
			else if (p === 'u') {
				let c = Number(arg) || 0;
				if (c < 0) c += 0x10000;
				saida += String.fromCodePoint(c);
				pular = uc;
			}
		} else if (hexa) {
			if (pular > 0) pular -= 1;
			else if (!ignorar) {
				const b = parseInt(hexa, 16);
				saida += String.fromCodePoint(CP1252[b] || b);
			}
		} else if (letra !== undefined) {
			if (pular > 0) pular -= 1;
			else if (!ignorar) saida += letra;
		}
	}
	return saida.replace(/\u0000/g, '').replace(/[ \t]+\n/g, '\n').replace(/\s+$/, '');
}

module.exports = { rtfParaTexto, ehRtf };
