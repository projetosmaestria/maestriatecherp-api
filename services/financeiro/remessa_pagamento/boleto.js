/*
 * Utilidades de boleto bancário (padrão FEBRABAN de 44 posições) para a remessa de pagamentos (módulo puro).
 *
 * Código de barras (44): banco (3) + moeda (1) + DV geral (1) + fator de vencimento (4) + valor (10) + campo livre (25).
 * Linha digitável (47): campo 1 (banco + moeda + 5 primeiras do campo livre + DV), campo 2 (10 do campo livre + DV),
 * campo 3 (10 do campo livre + DV), campo 4 (DV geral) e campo 5 (fator + valor).
 * Boletos de concessionária e tributos começam com 8 (48 dígitos na linha digitável) e ainda não são pagos pela remessa.
 */

const DIA_MS = 24 * 60 * 60 * 1000;
// Fator de vencimento: até 21/02/2025 a base era 07/10/1997 (fator 9999 = 21/02/2025); em 22/02/2025 o fator voltou a 1000
const BASE_ANTIGA = Date.UTC(1997, 9, 7);
const BASE_NOVA = Date.UTC(2025, 1, 22);

const MSG_CONSUMO = 'É uma conta de consumo/tributo (código começando com 8); conta de consumo/tributo ainda não é paga pela remessa.';

function apenasDigitos(texto) {
	return String(texto === undefined || texto === null ? '' : texto).replace(/\D/g, '');
}

// Módulo 10 (campos da linha digitável): pesos 2,1,2,1... da direita para a esquerda, somando os dígitos dos produtos
function modulo10(numero) {
	let soma = 0;
	let peso = 2;
	for (let i = numero.length - 1; i >= 0; i--) {
		let produto = Number(numero[i]) * peso;
		if (produto > 9) produto = Math.floor(produto / 10) + (produto % 10);
		soma += produto;
		peso = peso === 2 ? 1 : 2;
	}
	return (10 - (soma % 10)) % 10;
}

// Módulo 11 do DV geral do código de barras: pesos 2 a 9 da direita para a esquerda; resto 0, 1 ou 10 → DV 1
function dvGeral(codigo43) {
	let soma = 0;
	let peso = 2;
	for (let i = codigo43.length - 1; i >= 0; i--) {
		soma += Number(codigo43[i]) * peso;
		peso = peso === 9 ? 2 : peso + 1;
	}
	const dv = 11 - (soma % 11);
	return dv === 0 || dv === 10 || dv === 11 ? 1 : dv;
}

// Confere o código de barras de 44 posições. Devolve { valido, mensagem }.
function validarCodigoBarras(cb) {
	const codigo = apenasDigitos(cb);
	if (String(cb || '').replace(/[\s.]/g, '') !== codigo) return { valido: false, mensagem: 'O código de barras deve ter só números.' };
	if (codigo.length !== 44) return { valido: false, mensagem: `O código de barras deve ter 44 dígitos (veio com ${codigo.length}).` };
	if (codigo[0] === '8') return { valido: false, mensagem: MSG_CONSUMO };
	if (codigo[3] !== '9') return { valido: false, mensagem: 'O código da moeda do código de barras deve ser 9 (real).' };
	const esperado = dvGeral(codigo.slice(0, 4) + codigo.slice(5));
	if (Number(codigo[4]) !== esperado) return { valido: false, mensagem: 'O dígito verificador geral do código de barras não confere; confira a digitação.' };
	return { valido: true, mensagem: '' };
}

function isoDeUtc(ms) {
	const d = new Date(ms);
	return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

/*
 * Vencimento pelo fator. Depois do reinício de 22/02/2025, o mesmo fator corresponde a duas datas (ciclo antigo e novo);
 * vale a mais próxima da data de referência (hoje), que é a regra de janela da FEBRABAN para títulos em circulação.
 */
function vencimentoDoFator(fator, referencia = new Date()) {
	fator = Number(fator);
	if (!fator) return null;
	const antiga = BASE_ANTIGA + fator * DIA_MS;
	if (fator < 1000) return isoDeUtc(antiga);
	const nova = BASE_NOVA + (fator - 1000) * DIA_MS;
	const ref = Date.UTC(referencia.getFullYear(), referencia.getMonth(), referencia.getDate());
	return isoDeUtc(Math.abs(nova - ref) <= Math.abs(antiga - ref) ? nova : antiga);
}

// Banco, moeda, valor (em reais) e vencimento ('AAAA-MM-DD' ou null quando o fator é 0000) do código de barras
function dadosDoCodigoBarras(cb, referencia = new Date()) {
	const codigo = apenasDigitos(cb);
	const v = validarCodigoBarras(codigo);
	if (!v.valido) throw new Error(v.mensagem);
	return {
		banco: codigo.slice(0, 3),
		moeda: codigo[3],
		valor: Number(codigo.slice(9, 19)) / 100,
		vencimento: vencimentoDoFator(codigo.slice(5, 9), referencia),
	};
}

// Converte a linha digitável de 47 dígitos (aceita pontos e espaços) no código de barras, conferindo todos os DVs
function linhaDigitavelParaCodigoBarras(linha) {
	const d = apenasDigitos(linha);
	if (d[0] === '8') throw new Error(MSG_CONSUMO);
	if (d.length !== 47) throw new Error(`A linha digitável do boleto deve ter 47 dígitos (veio com ${d.length}).`);
	const campos = [
		{ dados: d.slice(0, 9), dv: d[9] },
		{ dados: d.slice(10, 20), dv: d[20] },
		{ dados: d.slice(21, 31), dv: d[31] },
	];
	campos.forEach((c, i) => {
		if (modulo10(c.dados) !== Number(c.dv)) {
			throw new Error(`O dígito verificador do ${i + 1}º campo da linha digitável não confere; confira a digitação.`);
		}
	});
	const codigoBarras = d.slice(0, 4) + d[32] + d.slice(33, 47) + d.slice(4, 9) + d.slice(10, 20) + d.slice(21, 31);
	const v = validarCodigoBarras(codigoBarras);
	if (!v.valido) throw new Error(v.mensagem.replace('do código de barras', 'da linha digitável'));
	return { codigoBarras };
}

// Aceita linha digitável (47) ou código de barras (44) e devolve o código de barras; lança Error com mensagem amigável
function normalizarCodigo(texto) {
	const d = apenasDigitos(texto);
	if (!d) throw new Error('Informe a linha digitável ou o código de barras do boleto.');
	if (d[0] === '8' || d.length === 48) throw new Error(MSG_CONSUMO);
	if (d.length === 47) return linhaDigitavelParaCodigoBarras(d).codigoBarras;
	if (d.length === 44) {
		const v = validarCodigoBarras(d);
		if (!v.valido) throw new Error(v.mensagem);
		return d;
	}
	throw new Error(`Código do boleto com ${d.length} dígitos: informe a linha digitável (47) ou o código de barras (44).`);
}

// Linha digitável a partir do código de barras (útil para exibir na tela)
function codigoBarrasParaLinhaDigitavel(cb) {
	const c = apenasDigitos(cb);
	const v = validarCodigoBarras(c);
	if (!v.valido) throw new Error(v.mensagem);
	const c1 = c.slice(0, 4) + c.slice(19, 24);
	const c2 = c.slice(24, 34);
	const c3 = c.slice(34, 44);
	return c1 + modulo10(c1) + c2 + modulo10(c2) + c3 + modulo10(c3) + c[4] + c.slice(5, 19);
}

module.exports = {
	linhaDigitavelParaCodigoBarras,
	codigoBarrasParaLinhaDigitavel,
	validarCodigoBarras,
	dadosDoCodigoBarras,
	normalizarCodigo,
	vencimentoDoFator,
	modulo10,
	dvGeral,
};
