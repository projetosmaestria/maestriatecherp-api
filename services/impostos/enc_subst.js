/*
 * Troca de marcadores em textos de justificativa (EncSubst do SAX desktop: sax/_Shared/DADOS.pas:19847, com Espacos em
 * Funcoes.pas:2236). Na regra de ICMS o marcador é "»A0" (byte 0xBB + "A0") e o valor é o PPB do produto.
 * Especificação: docs/plano_calculo_impostos_anexo_e.md, E.2.1.
 */

const TAMANHO_PADRAO = 8;
const MAX_REPETICOES = 200; // o Delphi repete até não achar mais a marca; aqui há um teto contra laço infinito

/** Completa à direita ('E') ou à esquerda ('D') com `caracter` até `qtd` e corta em `qtd` (Espacos do Delphi). */
function espacos(texto, qtd, lado, caracter = ' ') {
	let t = String(texto);
	if (lado === 'E') while (t.length < qtd) t += caracter;
	else if (lado === 'D') while (t.length < qtd) t = caracter + t;
	else if (lado === 'C') while (t.length < qtd) t = caracter + t + caracter;
	return lado === 'E' ? t.slice(0, qtd) : t.slice(t.length - qtd);
}

const soNumero = (t) => String(t).replace(/\D/g, '');

/**
 * @param {string} texto  texto com marcadores
 * @param {string} enc    marcador de 3 ou 4 caracteres (ex.: '»A0')
 * @param {string} subst  valor que entra no lugar
 * @param {string} [alin] 'E' (padrão), 'D' ou 'C'
 * @returns {string} texto trocado
 */
function encSubst(texto, enc, subst, alin = 'E') {
	if (enc.length < 3 || enc.length > 4) return texto;
	let linha = String(texto);
	let valor = String(subst);
	let tagCompleta = '';
	for (let n = 0; n < MAX_REPETICOES; n++) {
		const pos = linha.indexOf(enc);               // 0-based; o Delphi usa 1-based
		if (pos < 0) break;
		const inicioDigitos = enc.length === 3 ? pos + 3 : pos + 4; // Delphi: Copy(Linha, Posicao+4, 3) / (Posicao+5, 2) (1-based)
		const largura = enc.length === 3 ? 3 : 2;
		const digitos = soNumero(linha.substr(inicioDigitos + 1, largura)); // +1: pula o "[" (Delphi começa em Posicao+4)
		let tamanho = digitos === '' ? 0 : parseInt(digitos, 10);
		if (digitos !== '') tagCompleta = `${enc}[${String(tamanho).padStart(2, '0')}]`;

		if (tamanho <= 0) {
			tamanho = TAMANHO_PADRAO;
		} else {
			valor = espacos(valor, tamanho, alin, ' '); // como no Delphi, o valor ajustado vale para as repetições seguintes
			if (tamanho < TAMANHO_PADRAO) tamanho = TAMANHO_PADRAO;
		}
		const trocado = valor;

		if (tagCompleta && linha.includes(tagCompleta)) {
			linha = linha.split(tagCompleta).join(trocado.slice(0, tamanho));
		} else {
			// remove `tamanho` caracteres a partir da marca (e um "]" logo depois) e insere o valor
			let resto = linha.slice(pos + tamanho);
			if (resto.startsWith(']')) resto = resto.slice(1);
			linha = linha.slice(0, pos) + trocado + resto;
		}
	}
	return linha;
}

module.exports = { encSubst, espacos, MARCA_PPB: '»A0' };
