/*
 * Validação da inscrição estadual por UF (regras do Sintegra, as mesmas do Cad.IEValida do SAX desktop).
 *
 *   ieValida('123.45678-50', 'PR')   true
 *   ieValida('ISENTO', 'SP')         true (como no desktop)
 *
 * Só os dígitos contam (pontos, traços e barras são ignorados). UF desconhecida ou sem regra: aceita.
 */

const dig = (t) => String(t || '').replace(/\D/g, '');
const soma = (numeros, pesos) => pesos.reduce((s, p, i) => s + Number(numeros[i]) * p, 0);
const seq = (de, ate) => { const l = []; for (let i = de; i >= ate; i--) l.push(i); return l; };
// Resto 0 ou 1 → 0; senão 11 - resto (regra mais comum)
const mod11 = (s) => { const r = s % 11; return r < 2 ? 0 : 11 - r; };
// 11 - resto; 10 e 11 → 0
const mod11b = (s) => { const d = 11 - (s % 11); return d >= 10 ? 0 : d; };

const REGRAS = {
	AC: (n) => n.length === 13 && n.startsWith('01')
		&& mod11b(soma(n, [4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2])) === +n[11]
		&& mod11b(soma(n, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2])) === +n[12],
	AL: (n) => {
		if (n.length !== 9 || !n.startsWith('24')) return false;
		const d = (soma(n, seq(9, 2)) * 10) % 11;
		return (d === 10 ? 0 : d) === +n[8];
	},
	AP: (n) => {
		if (n.length !== 9 || !n.startsWith('03')) return false;
		const num = Number(n.slice(0, 8));
		let p = 0; let d = 0;
		if (num >= 3000001 && num <= 3017000) { p = 5; d = 0; } else if (num >= 3017001 && num <= 3019022) { p = 9; d = 1; }
		let dv = 11 - ((p + soma(n, seq(9, 2))) % 11);
		if (dv === 10) dv = 0; else if (dv === 11) dv = d;
		return dv === +n[8];
	},
	AM: (n) => {
		if (n.length !== 9) return false;
		const s = soma(n, seq(9, 2));
		const dv = s < 11 ? 11 - s : mod11(s);
		return dv === +n[8];
	},
	BA: (n) => {
		if (n.length !== 8 && n.length !== 9) return false;
		const base = n.length - 2;
		const ref = n.length === 8 ? n[0] : n[1];
		const modulo10 = ['0', '1', '2', '3', '4', '5', '8'].includes(ref);
		const calc = (s) => (modulo10 ? (10 - (s % 10)) % 10 : mod11(s));
		const dv2 = calc(soma(n, seq(base + 1, 2)));
		if (dv2 !== +n[n.length - 1]) return false;
		const dv1 = calc(soma(n.slice(0, base) + dv2, seq(base + 2, 2)));
		return dv1 === +n[base];
	},
	CE: (n) => n.length === 9 && mod11b(soma(n, seq(9, 2))) === +n[8],
	DF: (n) => n.length === 13 && n.startsWith('07')
		&& mod11b(soma(n, [4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2])) === +n[11]
		&& mod11b(soma(n, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2])) === +n[12],
	ES: (n) => n.length === 9 && mod11(soma(n, seq(9, 2))) === +n[8],
	GO: (n) => {
		if (n.length !== 9 || !/^(10|11|15|2\d)/.test(n)) return false;
		const r = soma(n, seq(9, 2)) % 11;
		const num = Number(n.slice(0, 8));
		let dv = 11 - r;
		if (r === 0) dv = 0; else if (r === 1) dv = num >= 10103105 && num <= 10119997 ? 1 : 0;
		return dv === +n[8] || n.slice(0, 8) === '11094402';
	},
	MA: (n) => n.length === 9 && n.startsWith('12') && mod11(soma(n, seq(9, 2))) === +n[8],
	MT: (n) => {
		if (n.length > 11 || n.length < 9) return false;
		const t = n.padStart(11, '0');
		return mod11(soma(t, [3, 2, 9, 8, 7, 6, 5, 4, 3, 2])) === +t[10];
	},
	MS: (n) => {
		if (n.length !== 9 || !/^(28|50)/.test(n)) return false;
		const r = soma(n, seq(9, 2)) % 11;
		const dv = r === 0 ? 0 : (11 - r > 9 ? 0 : 11 - r);
		return dv === +n[8];
	},
	MG: (n) => {
		if (n.length !== 13) return false;
		const t = n.slice(0, 3) + '0' + n.slice(3, 11);
		const s1 = t.split('').reduce((s, c, i) => s + String(Number(c) * (i % 2 === 0 ? 1 : 2)).split('').reduce((a, b) => a + Number(b), 0), 0);
		const dv1 = (10 - (s1 % 10)) % 10;
		if (dv1 !== +n[11]) return false;
		return mod11(soma(n, [3, 2, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2])) === +n[12];
	},
	PA: (n) => n.length === 9 && n.startsWith('15') && mod11(soma(n, seq(9, 2))) === +n[8],
	PB: (n) => n.length === 9 && mod11b(soma(n, seq(9, 2))) === +n[8],
	PR: (n) => n.length === 10
		&& mod11(soma(n, [3, 2, 7, 6, 5, 4, 3, 2])) === +n[8]
		&& mod11(soma(n, [4, 3, 2, 7, 6, 5, 4, 3, 2])) === +n[9],
	PE: (n) => {
		if (n.length === 9) return mod11(soma(n, seq(8, 2))) === +n[7] && mod11(soma(n, seq(9, 2))) === +n[8];
		if (n.length === 14) {
			let dv = 11 - (soma(n, [5, 4, 3, 2, 1, 9, 8, 7, 6, 5, 4, 3, 2]) % 11);
			if (dv > 9) dv -= 10;
			return dv === +n[13];
		}
		return false;
	},
	PI: (n) => n.length === 9 && mod11b(soma(n, seq(9, 2))) === +n[8],
	RJ: (n) => n.length === 8 && mod11(soma(n, [2, 7, 6, 5, 4, 3, 2])) === +n[7],
	RN: (n) => {
		if ((n.length !== 9 && n.length !== 10) || !n.startsWith('20')) return false;
		const d = (soma(n, seq(n.length, 2)) * 10) % 11;
		return (d === 10 ? 0 : d) === +n[n.length - 1];
	},
	RS: (n) => n.length === 10 && mod11b(soma(n, [2, 9, 8, 7, 6, 5, 4, 3, 2])) === +n[9],
	RO: (n) => {
		if (n.length === 14) {
			let dv = 11 - (soma(n, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]) % 11);
			if (dv >= 10) dv -= 10;
			return dv === +n[13];
		}
		if (n.length === 9) {
			const t = n.slice(3);
			let dv = 11 - (soma(t, [6, 5, 4, 3, 2]) % 11);
			if (dv >= 10) dv -= 10;
			return dv === +t[5];
		}
		return false;
	},
	RR: (n) => n.length === 9 && n.startsWith('24') && soma(n, [1, 2, 3, 4, 5, 6, 7, 8]) % 9 === +n[8],
	SC: (n) => n.length === 9 && mod11(soma(n, seq(9, 2))) === +n[8],
	SP: (n, original) => {
		if (/^P/i.test(String(original || '').trim())) {
			// Produtor rural: P + 12 dígitos, confere o 9º
			return n.length === 12 && (soma(n, [1, 3, 4, 5, 6, 7, 8, 10]) % 11) % 10 === +n[8];
		}
		return n.length === 12
			&& (soma(n, [1, 3, 4, 5, 6, 7, 8, 10]) % 11) % 10 === +n[8]
			&& (soma(n, [3, 2, 10, 9, 8, 7, 6, 5, 4, 3, 2]) % 11) % 10 === +n[11];
	},
	SE: (n) => n.length === 9 && mod11b(soma(n, seq(9, 2))) === +n[8],
	TO: (n) => {
		let t = n;
		if (n.length === 11) {
			if (!['01', '02', '03', '99'].includes(n.slice(2, 4))) return false;
			t = n.slice(0, 2) + n.slice(4);
		}
		return t.length === 9 && mod11(soma(t, seq(9, 2))) === +t[8];
	},
};

function ieValida(ie, uf) {
	const texto = String(ie || '').trim();
	if (/^isento$/i.test(texto)) return true;
	const regra = REGRAS[String(uf || '').trim().toUpperCase()];
	const numeros = dig(texto);
	if (!numeros || /^0+$/.test(numeros)) return false;
	return regra ? regra(numeros, texto) : true;
}

module.exports = { ieValida };
