const crypto = require('crypto');

/*
 * BR Code do PIX (Manual de Padrões para Iniciação do Pix, BACEN, anexo do QR Code): payload EMV-MPM com o CRC16
 * CCITT-FALSE no fim (campo 63). Pura, sem banco.
 *
 *   estatico({ chave, valor, txid, nome, cidade }) → QR estático com a chave PIX da conta e o valor (o "copia e cola")
 *   dinamico({ location, nome, cidade })           → QR dinâmico a partir do location da cobrança (quando o banco não
 *                                                    devolve o pixCopiaECola pronto)
 */

const campo = (id, valor) => {
	const v = String(valor);
	if (v.length > 99) throw new Error(`Campo ${id} do BR Code com mais de 99 caracteres.`);
	return `${id}${String(v.length).padStart(2, '0')}${v}`;
};

/** CRC16 CCITT-FALSE (polinômio 0x1021, início 0xFFFF), em 4 dígitos hexadecimais maiúsculos. */
function crc16(texto) {
	let crc = 0xffff;
	for (const byte of Buffer.from(texto, 'utf8')) {
		crc ^= byte << 8;
		for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
	}
	return crc.toString(16).toUpperCase().padStart(4, '0');
}

/** Texto do BR Code: só letras sem acento, números e alguns sinais, maiúsculo e cortado no tamanho. */
function textoEmv(v, tamanho) {
	return String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9 .,\-/&]/g, ' ')
		.replace(/\s+/g, ' ').trim().toUpperCase().slice(0, tamanho).trim();
}

const digitos = (v) => String(v ?? '').replace(/\D/g, '');

function cpfValido(c) {
	if (!/^\d{11}$/.test(c) || /^(\d)\1+$/.test(c)) return false;
	for (const t of [9, 10]) {
		let s = 0;
		for (let i = 0; i < t; i++) s += Number(c[i]) * (t + 1 - i);
		if (((s * 10) % 11) % 10 !== Number(c[t])) return false;
	}
	return true;
}

function cnpjValido(c) {
	if (!/^\d{14}$/.test(c) || /^(\d)\1+$/.test(c)) return false;
	const dv = (base) => {
		let s = 0;
		let p = base.length - 7;
		for (let i = 0; i < base.length; i++) { s += Number(base[i]) * p--; if (p < 2) p = 9; }
		const r = s % 11;
		return r < 2 ? 0 : 11 - r;
	};
	return dv(c.slice(0, 12)) === Number(c[12]) && dv(c.slice(0, 13)) === Number(c[13]);
}

/**
 * Chave PIX normalizada ({ chave, tipo }) ou null quando não é uma chave válida: CPF ou CNPJ (só os números, dígitos
 * conferidos), e-mail (minúsculo), celular (+55 com DDD; aceita sem o +55) ou chave aleatória (UUID).
 */
function normalizarChave(valor) {
	const v = String(valor ?? '').trim();
	if (!v) return null;
	if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) return { chave: v.toLowerCase(), tipo: 'aleatoria' };
	if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return v.length <= 77 ? { chave: v.toLowerCase(), tipo: 'email' } : null;
	const d = digitos(v);
	if (v.startsWith('+')) return /^55\d{10,11}$/.test(d) ? { chave: `+${d}`, tipo: 'celular' } : null;
	if (/^[\d.\-/ ]+$/.test(v) && cnpjValido(d)) return { chave: d, tipo: 'cnpj' };
	if (/^[\d.\-/ ]+$/.test(v) && cpfValido(d)) return { chave: d, tipo: 'cpf' };
	if (/^[\d()\- ]+$/.test(v) && /^\d{10,11}$/.test(d)) return { chave: `+55${d}`, tipo: 'celular' };
	return null;
}

const ALFANUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
/** txid aleatório só com letras e números (dinâmico: 26 a 35; estático: até 25). */
function novoTxid(tamanho = 32, prefixo = 'PDV') {
	const bytes = crypto.randomBytes(tamanho);
	let s = prefixo;
	for (let i = 0; s.length < tamanho; i++) s += ALFANUM[bytes[i] % ALFANUM.length];
	return s;
}

function montar(conta, { valor = null, nome, cidade, txid = '***', unico = false }) {
	const corpo = [
		campo('00', '01'),
		unico ? campo('01', '12') : '',
		campo('26', conta),
		campo('52', '0000'),
		campo('53', '986'),
		valor !== null && valor !== undefined && Number(valor) > 0 ? campo('54', Number(valor).toFixed(2)) : '',
		campo('58', 'BR'),
		campo('59', textoEmv(nome, 25) || 'RECEBEDOR'),
		campo('60', textoEmv(cidade, 15) || 'BRASIL'),
		campo('62', campo('05', txid || '***')),
	].join('');
	const semCrc = `${corpo}6304`;
	return `${semCrc}${crc16(semCrc)}`;
}

/** QR estático com a chave, o valor e o txid (até 25 letras e números). */
function estatico({ chave, valor, txid, nome, cidade }) {
	const n = normalizarChave(chave);
	if (!n) throw new Error('Chave PIX inválida.');
	const t = String(txid || '***').replace(/[^A-Za-z0-9]/g, '').slice(0, 25) || '***';
	return montar(`${campo('00', 'br.gov.bcb.pix')}${campo('01', n.chave)}`, { valor, nome, cidade, txid: t });
}

/** QR dinâmico pelo location da cobrança (sem https://). */
function dinamico({ location, nome, cidade }) {
	const url = String(location || '').replace(/^https?:\/\//i, '');
	return montar(`${campo('00', 'br.gov.bcb.pix')}${campo('25', url)}`, { nome, cidade, unico: true });
}

/** Lê os campos de primeiro nível de um BR Code (para conferência nos testes). */
function ler(payload) {
	const r = {};
	let i = 0;
	while (i + 4 <= payload.length) {
		const id = payload.slice(i, i + 2);
		const tam = Number(payload.slice(i + 2, i + 4));
		r[id] = payload.slice(i + 4, i + 4 + tam);
		i += 4 + tam;
	}
	return r;
}

module.exports = { estatico, dinamico, crc16, normalizarChave, novoTxid, textoEmv, ler };
