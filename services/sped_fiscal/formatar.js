/*
 * SPED Fiscal: formatação e validação de um campo conforme o leiaute (Guia Prático 3.2.4, Capítulo II, Seção 3, e NT
 * 2026.001, item 2.2.1).
 *
 *   C (alfanumérico): qualquer caractere imprimível do Latin-1, sem "|" nem caracteres de controle (00 a 31), sem
 *     espaços no início ou no fim; até 255 caracteres, salvo tamanho indicado; tamanho com asterisco = exato.
 *   N (numérico): só algarismos; com decimais, vírgula como separador, sem separador de milhar nem sinal; "não há limite
 *     de caracteres", salvo tamanho indicado (o tamanho conta a vírgula); asterisco = quantidade exata de caracteres.
 *   Datas (DT_*, N 8*): ddmmaaaa. Mês/ano (MES_REF, MES_DOC_REF, N 6*): mmaaaa.
 *
 * Cada função devolve { texto } ou { texto: '', erro: 'mensagem' }; quem chama decide o que fazer com o erro.
 */

const TAM_PADRAO_C = 255;

// Caracteres fora do Latin-1 que aparecem em cadastros (copiados de outros sistemas): troca pelo equivalente.
const TROCAS = { '–': '-', '—': '-', '‘': "'", '’': "'", '“': '"', '”': '"', '…': '...', '•': '-', '€': 'EUR', ' ': ' ' };

/** Texto pronto para o arquivo: sem "|", sem caracteres de controle, só Latin-1, espaços repetidos reduzidos e sem
 *  espaços nas pontas. */
function limparTexto(valor) {
	let t = String(valor ?? '').normalize('NFC');
	t = t.replace(/[–—‘’“”…•€ ]/g, (c) => TROCAS[c]);
	t = t.replace(/\|/g, ' ').replace(/[\u0000-\u001F\u007F-\u009F]/g, ' ');
	// fora do Latin-1: tenta a letra sem o acento; o que sobrar sai
	t = t.replace(/[^\u0000-ÿ]/g, (c) => c.normalize('NFKD').replace(/[^\u0000-ÿ]/g, '').replace(/[̀-ͯ]/g, ''));
	return t.replace(/\s+/g, ' ').trim();
}

const vazio = (v) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');

const doisDig = (n) => String(n).padStart(2, '0');

function partesData(valor) {
	if (valor instanceof Date) {
		if (Number.isNaN(valor.getTime())) return null;
		// UTC: DATE do MySQL chega como meia-noite local (UTC-3 = 03:00Z do mesmo dia) ou meia-noite UTC
		return { a: valor.getUTCFullYear(), m: valor.getUTCMonth() + 1, d: valor.getUTCDate() };
	}
	const t = String(valor).trim();
	let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
	if (m) return { a: +m[1], m: +m[2], d: +m[3] };
	m = t.match(/^(\d{2})\/(\d{2})\/(\d{4})$/) || t.match(/^(\d{2})(\d{2})(\d{4})$/);
	if (m) return { a: +m[3], m: +m[2], d: +m[1] };
	return null;
}

function dataValida({ a, m, d }) {
	const dt = new Date(Date.UTC(a, m - 1, d));
	return dt.getUTCFullYear() === a && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d && a >= 1900 && a <= 2999;
}

/** ddmmaaaa */
function data(valor) {
	const p = partesData(valor);
	if (!p || !dataValida(p)) return { texto: '', erro: `data inválida (${valor instanceof Date ? 'Date inválida' : String(valor)})` };
	return { texto: `${doisDig(p.d)}${doisDig(p.m)}${p.a}` };
}

/** mmaaaa */
function mesAno(valor) {
	if (typeof valor === 'string') {
		const t = valor.trim();
		let m = t.match(/^(\d{4})-(\d{2})$/);
		if (m && +m[2] >= 1 && +m[2] <= 12) return { texto: `${m[2]}${m[1]}` };
		m = t.match(/^(\d{2})(\d{4})$/);
		if (m && +m[1] >= 1 && +m[1] <= 12) return { texto: t };
	}
	const p = partesData(valor);
	if (!p || !dataValida(p)) return { texto: '', erro: `mês/ano inválido (${String(valor)})` };
	return { texto: `${doisDig(p.m)}${p.a}` };
}

/** Arredonda com meio para cima (afastando do zero), sem o erro de ponto flutuante de toFixed (1,005 → 1,01). */
function arredondar(valor, casas) {
	const fator = 10 ** casas;
	return Math.round((Math.abs(valor) * fator) + 1e-7) / fator * Math.sign(valor);
}

function paraNumero(valor) {
	if (typeof valor === 'number') return valor;
	if (typeof valor === 'bigint') return Number(valor);
	const t = String(valor).trim();
	// aceita 1234.56 (do banco) e 1234,56; separador de milhar não
	if (/^-?\d+([.,]\d+)?$/.test(t)) return Number(t.replace(',', '.'));
	return NaN;
}

/** Numérico com decimais: vírgula, casas fixas do leiaute, sem sinal. */
function decimal(valor, casas) {
	const n = paraNumero(valor);
	if (!Number.isFinite(n)) return { texto: '', erro: `valor numérico inválido (${String(valor)})` };
	const r = arredondar(n, casas);
	if (r < 0) return { texto: '', erro: `valor negativo não é aceito no arquivo (${String(valor)})` };
	return { texto: r.toFixed(casas).replace('.', ',') };
}

/** Numérico inteiro (códigos, quantidades de linhas, indicadores). Número recebe zeros à esquerda quando o tamanho é
 *  fixo; texto precisa vir com o tamanho certo. */
function inteiro(valor, def) {
	if (typeof valor === 'number' || typeof valor === 'bigint') {
		const n = Number(valor);
		if (!Number.isInteger(n) || n < 0) return { texto: '', erro: `valor inteiro inválido (${String(valor)})` };
		let t = String(n);
		if (def.fixo && def.tam && t.length < def.tam) t = t.padStart(def.tam, '0');
		return { texto: t };
	}
	const t = String(valor).trim();
	if (!/^\d+$/.test(t)) return { texto: '', erro: `só algarismos são aceitos (${t})` };
	return { texto: t };
}

const ehData = (def) => def.tipo === 'N' && def.tam === 8 && def.fixo && /^DT_/.test(def.campo);
const ehMesAno = (def) => def.tipo === 'N' && def.tam === 6 && def.fixo && /^MES_/.test(def.campo);

/** Formata e valida o valor de um campo (sem a obrigatoriedade, que depende do registro). */
function campo(def, valor) {
	if (vazio(valor)) return { texto: '' };
	let r;
	if (def.tipo === 'C') {
		r = { texto: limparTexto(valor) };
		if (r.texto === '') return r;
	} else if (ehData(def)) {
		r = data(valor);
	} else if (ehMesAno(def)) {
		r = mesAno(valor);
	} else if (def.dec) {
		r = decimal(valor, def.dec);
	} else {
		r = inteiro(valor, def);
	}
	if (r.erro) return r;
	const tam = def.tam || (def.tipo === 'C' ? TAM_PADRAO_C : null);
	if (tam && def.fixo && r.texto.length !== tam) return { texto: r.texto, erro: `deve ter exatamente ${tam} caracteres (tem ${r.texto.length}: "${r.texto}")` };
	if (tam && r.texto.length > tam) return { texto: r.texto, erro: `tem ${r.texto.length} caracteres, o máximo é ${tam}` };
	return r;
}

/** Texto cortado no tamanho do campo (para nomes, endereços e descrições que o leiaute limita). */
const cortar = (valor, tamanho) => limparTexto(valor).slice(0, tamanho).trim();

/** Só letras e algarismos, maiúsculas (documentos, inscrições). */
const alfanumerico = (valor) => String(valor ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');

/** Só algarismos. */
const algarismos = (valor) => String(valor ?? '').replace(/\D/g, '');

module.exports = { campo, limparTexto, data, mesAno, decimal, inteiro, arredondar, cortar, alfanumerico, algarismos, vazio, ehData, ehMesAno, TAM_PADRAO_C };
