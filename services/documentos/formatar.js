const documentos = require('../../utils/documentos');

/*
 * Modelos de documentos: formatação dos valores pelo tipo da variável do catálogo (services/documentos/catalogo.js).
 * Os provedores de dados entregam os valores "crus" (número, data AAAA-MM-DD, só dígitos) e o motor chama
 * formatar(valor, tipo) na hora de trocar a variável. Tipos:
 *
 *   texto            como está
 *   moeda            1.234,56 (sem o "R$": o modelo escreve o símbolo se quiser)
 *   moeda_rs         R$ 1.234,56
 *   numero           1.234,56 (2 casas)          quantidade   até 4 casas, sem zeros à direita
 *   inteiro          1.234                       percentual   12,5%
 *   data             15/11/2026                  data_extenso 15 de novembro de 2026
 *   hora             14:30
 *   extenso          valor em reais por extenso ("mil duzentos e trinta e quatro reais e cinquenta e seis centavos")
 *   numero_extenso   número inteiro por extenso ("doze")
 *   documento        CPF ou CNPJ com a máscara     telefone   (44) 3000-0000 / (44) 99999-0000     cep  87000-000
 *   imagem           o próprio endereço (data:image/...), usado só no src de <img>
 *
 * Valor vazio (null, undefined, '' ou data zerada do desktop) vira '' em qualquer tipo.
 */

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

const vazio = (v) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
const numero = (v) => {
	if (typeof v === 'number') return v;
	const s = String(v).trim();
	// "1.234,56" (texto já em pt-BR) ou "1234.56"
	if (/^-?[\d.]+,\d+$/.test(s)) return Number(s.replace(/\./g, '').replace(',', '.'));
	return Number(s);
};
const casas = (v, min, max) => numero(v).toLocaleString('pt-BR', { minimumFractionDigits: min, maximumFractionDigits: max });

/** AAAA-MM-DD (aceita Date e "AAAA-MM-DD hh:mm:ss"); '' para data zerada do desktop (1899/1900). */
function dataIso(v) {
	if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
	const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
	if (!m || m[1] <= '1900') return '';
	return `${m[1]}-${m[2]}-${m[3]}`;
}

function dataExtenso(v) {
	const d = dataIso(v);
	if (!d) return '';
	const [a, m, dia] = d.split('-').map(Number);
	return `${dia === 1 ? '1º' : dia} de ${MESES[m - 1]} de ${a}`;
}

// ------------------------------------------------------------------------------------------- por extenso

const UNIDADES = ['zero', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove', 'dez', 'onze', 'doze', 'treze', 'quatorze',
	'quinze', 'dezesseis', 'dezessete', 'dezoito', 'dezenove'];
const DEZENAS = ['', '', 'vinte', 'trinta', 'quarenta', 'cinquenta', 'sessenta', 'setenta', 'oitenta', 'noventa'];
const CENTENAS = ['', 'cento', 'duzentos', 'trezentos', 'quatrocentos', 'quinhentos', 'seiscentos', 'setecentos', 'oitocentos', 'novecentos'];
const ESCALAS = [['', ''], ['mil', 'mil'], ['milhão', 'milhões'], ['bilhão', 'bilhões'], ['trilhão', 'trilhões']];

/** 0 a 999 por extenso. */
function ate999(n) {
	if (n === 0) return '';
	if (n === 100) return 'cem';
	const c = Math.floor(n / 100);
	const resto = n % 100;
	const partes = [];
	if (c) partes.push(CENTENAS[c]);
	if (resto) {
		if (resto < 20) partes.push(UNIDADES[resto]);
		else {
			const d = Math.floor(resto / 10);
			const u = resto % 10;
			partes.push(u ? `${DEZENAS[d]} e ${UNIDADES[u]}` : DEZENAS[d]);
		}
	}
	return partes.join(' e ');
}

/** Inteiro não negativo por extenso ("mil e duzentos", "dois milhões trezentos mil e um"). */
function inteiroExtenso(valor) {
	let n = Math.floor(Math.abs(Number(valor) || 0));
	if (n === 0) return 'zero';
	const grupos = [];
	while (n > 0) { grupos.push(n % 1000); n = Math.floor(n / 1000); }
	const partes = [];
	for (let i = grupos.length - 1; i >= 0; i--) {
		const g = grupos[i];
		if (!g) continue;
		let texto;
		if (i === 1 && g === 1) texto = 'mil';
		else texto = `${ate999(g)}${i ? ` ${ESCALAS[i][g === 1 ? 0 : 1]}` : ''}`;
		partes.push({ texto, g, i });
	}
	// Liga com "e" o último grupo quando ele é menor que 100 ou centena redonda ("mil e cem", "mil e vinte")
	return partes.map((p, k) => {
		if (k === 0) return p.texto;
		const ultimo = k === partes.length - 1;
		const liga = ultimo && (p.g < 100 || p.g % 100 === 0);
		return `${liga ? ' e ' : ' '}${p.texto}`;
	}).join('');
}

/** Valor em reais por extenso: "mil duzentos e trinta e quatro reais e cinquenta e seis centavos". */
function moedaExtenso(valor) {
	const total = Math.round(Math.abs(numero(valor) || 0) * 100);
	const reais = Math.floor(total / 100);
	const centavos = total % 100;
	const partes = [];
	if (reais) {
		const texto = inteiroExtenso(reais);
		// "um milhão de reais", "dois milhões de reais"
		const de = /(milhão|milhões|bilhão|bilhões|trilhão|trilhões)$/.test(texto) ? ' de' : '';
		partes.push(`${texto}${de} ${reais === 1 ? 'real' : 'reais'}`);
	}
	if (centavos) partes.push(`${inteiroExtenso(centavos)} ${centavos === 1 ? 'centavo' : 'centavos'}`);
	if (!partes.length) return 'zero real';
	return `${numero(valor) < 0 ? 'menos ' : ''}${partes.join(' e ')}`;
}

// -------------------------------------------------------------------------------------------- telefone

function telefone(v) {
	const d = String(v || '').replace(/\D/g, '');
	if (/^0+$/.test(d) || !d) return '';
	if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
	if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
	if (d.length === 9) return `${d.slice(0, 5)}-${d.slice(5)}`;
	if (d.length === 8) return `${d.slice(0, 4)}-${d.slice(4)}`;
	return String(v).trim();
}

function cep(v) {
	const d = String(v || '').replace(/\D/g, '');
	return d.length === 8 ? `${d.slice(0, 5)}-${d.slice(5)}` : String(v || '').trim();
}

function documento(v) {
	const s = String(v || '').trim();
	const limpo = documentos.limpar(s);
	if (limpo.length === 11 || limpo.length === 14) return documentos.formatar(limpo);
	return s;
}

const TIPOS = {
	texto: (v) => String(v).replace(/\0/g, '').trim(),
	moeda: (v) => (Number.isFinite(numero(v)) ? casas(v, 2, 2) : String(v)),
	moeda_rs: (v) => (Number.isFinite(numero(v)) ? `R$ ${casas(v, 2, 2)}` : String(v)),
	numero: (v) => (Number.isFinite(numero(v)) ? casas(v, 2, 2) : String(v)),
	quantidade: (v) => (Number.isFinite(numero(v)) ? casas(v, 0, 4) : String(v)),
	inteiro: (v) => (Number.isFinite(numero(v)) ? casas(Math.round(numero(v)), 0, 0) : String(v)),
	percentual: (v) => (Number.isFinite(numero(v)) ? `${casas(v, 0, 2)}%` : String(v)),
	data: (v) => (dataIso(v) ? dataIso(v).split('-').reverse().join('/') : ''),
	data_extenso: dataExtenso,
	hora: (v) => String(v || '').slice(0, 5),
	extenso: moedaExtenso,
	numero_extenso: (v) => (Number.isFinite(numero(v)) ? inteiroExtenso(numero(v)) : ''),
	documento,
	telefone,
	cep,
	imagem: (v) => String(v),
};

/** Valor formatado para o tipo (texto). Tipo desconhecido: como texto. */
function formatar(valor, tipo = 'texto') {
	if (vazio(valor)) return '';
	const f = TIPOS[tipo] || TIPOS.texto;
	const r = f(valor);
	return r === undefined || r === null ? '' : String(r);
}

module.exports = { formatar, TIPOS: Object.keys(TIPOS), dataIso, dataExtenso, moedaExtenso, inteiroExtenso, telefone, cep, documento };
