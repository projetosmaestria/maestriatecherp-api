/*
 * Arredondamentos que o SAX desktop faz no cálculo da comissão (Delphi + MySQL), para o resultado bater com o gravado:
 *   moeda(v)      variável Currency do Delphi: 4 casas, empate para o par (o FPU arredonda "para o mais próximo par")
 *   delphi2(v)    Round(v * 100) / 100 do Delphi: Round também arredonda o empate para o par
 *   mysql(v, n)   coluna DECIMAL(…, n) ou ROUND(v, n) do MySQL: empate para longe do zero
 * Os números chegam como double; o "empate" é decidido com folga de 1e-9 para não depender do erro do ponto flutuante.
 */

const EPS = 1e-9;

function paraPar(v, casas) {
	const n = Number(v) || 0;
	const f = 10 ** casas;
	const x = n * f;
	const piso = Math.floor(x);
	const resto = x - piso;
	let r;
	if (Math.abs(resto - 0.5) < EPS) r = piso % 2 === 0 ? piso : piso + 1;
	else r = Math.round(x);
	return r / f;
}

function longeDoZero(v, casas) {
	const n = Number(v) || 0;
	const f = 10 ** casas;
	const x = Math.abs(n) * f;
	const r = Math.floor(x + 0.5 + EPS) / f;
	return n < 0 ? -r : r;
}

/** RoundDec do desktop (_Shared/Funcoes.pas 2278): corta numa casa a mais e arredonda o empate para cima. */
function roundDec(v, casas) {
	const n = Number(v) || 0;
	const f1 = 10 ** (casas + 1);
	const cortado = Math.trunc(n * f1 + (n < 0 ? -EPS : EPS)) / f1;
	return longeDoZero(cortado, casas);
}

const moeda = (v) => paraPar(v, 4);
const delphi2 = (v) => paraPar(v, 2);
const mysql = (v, casas = 2) => longeDoZero(v, casas);
const r2 = (v) => longeDoZero(v, 2);

module.exports = { moeda, delphi2, mysql, r2, paraPar, longeDoZero, roundDec };
