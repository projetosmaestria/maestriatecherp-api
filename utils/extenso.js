/** Valor em reais por extenso, em minúsculas (recibos e impressão de cheques): 1234.5 → "mil duzentos e trinta e quatro reais e cinquenta centavos". */
function extenso(valor) {
	const u = ['', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove', 'dez', 'onze', 'doze', 'treze', 'quatorze', 'quinze', 'dezesseis', 'dezessete', 'dezoito', 'dezenove'];
	const d = ['', '', 'vinte', 'trinta', 'quarenta', 'cinquenta', 'sessenta', 'setenta', 'oitenta', 'noventa'];
	const c = ['', 'cento', 'duzentos', 'trezentos', 'quatrocentos', 'quinhentos', 'seiscentos', 'setecentos', 'oitocentos', 'novecentos'];
	const ate999 = (x) => {
		if (x === 100) return 'cem';
		const partes = [];
		if (x >= 100) partes.push(c[Math.floor(x / 100)]);
		const r = x % 100;
		if (r >= 20) { partes.push(d[Math.floor(r / 10)]); if (r % 10) partes.push(u[r % 10]); } else if (r) partes.push(u[r]);
		return partes.join(' e ');
	};
	const total = Math.round((Number(valor) || 0) * 100);
	const inteiro = Math.floor(total / 100);
	const centavos = total % 100;
	const grupos = [[1e9, 'bilhão', 'bilhões'], [1e6, 'milhão', 'milhões'], [1e3, 'mil', 'mil'], [1, '', '']];
	let resto = inteiro;
	const partes = [];
	for (const [div, s, p] of grupos) {
		const q = Math.floor(resto / div);
		resto %= div;
		if (!q) continue;
		partes.push({ q, texto: div === 1e3 && q === 1 ? 'mil' : `${ate999(q)}${s ? ` ${q === 1 ? s : p}` : ''}` });
	}
	// "e" antes do último grupo quando ele é menor que cem ou centena redonda (mil e duzentos; mil duzentos e trinta)
	const juntos = partes.map((x, i) => (i === 0 ? x.texto : `${x.q < 100 || x.q % 100 === 0 ? ' e ' : ' '}${x.texto}`)).join('');
	const milhao = inteiro >= 1e6 && inteiro % 1e6 === 0 ? ' de' : '';
	let t = partes.length ? `${juntos}${milhao} ${inteiro === 1 ? 'real' : 'reais'}` : '';
	if (centavos) t += `${t ? ' e ' : ''}${ate999(centavos)} centavo${centavos === 1 ? '' : 's'}`;
	return t || 'zero real';
}

module.exports = extenso;
