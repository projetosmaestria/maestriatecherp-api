const boletoPag = require('../remessa_pagamento/boleto');

/*
 * Peças comuns do CNAB 240 de cobrança (todos os bancos): formatação de campo, montagem de linha por lista de campos com
 * posição conferida (240 colunas), leitura de campo por posição, datas e valores, e o código de barras FEBRABAN com a
 * linha digitável a partir do campo livre de cada banco. Os layouts ficam no perfil de cada banco (bancos/<banco>.js),
 * que usa estas funções; o núcleo (remessa.js, retorno.js) só conhece a interface:
 *
 *   perfil.cnab240.gerarRemessa({ convenio, empresa, nsa, data, itens }) → { conteudo, registros }
 *     itens: [{ movimento: 'ENTRADA'|'BAIXA'|'VENCIMENTO'|'VALOR', boleto, sequencial }]
 *   perfil.cnab240.lerRetorno(texto) → { banco, beneficiario, agencia, conta, nsa, dataGeracao, teste, ocorrencias: [evento] }
 *     evento: { tipo: ENTRADA|REJEICAO|LIQUIDACAO|BAIXA|PROTESTO|TARIFA|ALTERACAO|OUTRA, ocorrencia, motivos: [],
 *               nossoNumero (sem DV), seuNumero, vencimento, valorTitulo, valorPago, juros, desconto, abatimento, tarifa,
 *               dataOcorrencia, dataCredito, canal, descricao, chave }
 *   perfil.codigoBarras({ convenio, nossoNumero, valor, vencimento }) → { codigoBarras, linhaDigitavel }
 */

const CRLF = '\r\n';

const semAcento = (v) => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\x20-\x7E]/g, ' ');
const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');

/** Numérico: só dígitos, zeros à esquerda; corta pela esquerda se passar (mantém os dígitos menos significativos). */
function num(valor, tamanho) {
	const d = soDigitos(valor);
	return d.padStart(tamanho, '0').slice(-tamanho);
}
/** Alfanumérico: maiúsculas sem acento, brancos à direita, corta pela direita. */
function alfa(valor, tamanho) {
	return semAcento(valor).toUpperCase().slice(0, tamanho).padEnd(tamanho, ' ');
}
/** Valor em centavos com N casas (padrão 2) no tamanho do campo. */
function valor(v, tamanho, casas = 2) {
	const inteiro = Math.round((Number(v) || 0) * 10 ** casas);
	return String(Math.max(0, inteiro)).padStart(tamanho, '0').slice(-tamanho);
}
/** Data AAAA-MM-DD (ou Date) → DDMMAAAA; vazio → zeros. */
function data8(d) {
	if (!d) return '00000000';
	const t = d instanceof Date ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : String(d).slice(0, 10);
	const m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
	return m ? `${m[3]}${m[2]}${m[1]}` : '00000000';
}
const hora6 = (d = new Date()) => `${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}${String(d.getSeconds()).padStart(2, '0')}`;

/**
 * Monta uma linha de 240 colunas a partir de [inicio, fim, conteúdo já formatado]. Confere posições, buracos e tamanho
 * (erro de programação → exceção com o campo, para os testes acusarem).
 */
function linha(campos, nome = 'registro') {
	let pos = 1;
	let s = '';
	for (const [ini, fim, conteudo] of campos) {
		if (ini !== pos) throw new Error(`CNAB 240 ${nome}: campo na posição ${ini} (esperada ${pos}).`);
		const tam = fim - ini + 1;
		const c = String(conteudo);
		if (c.length !== tam) throw new Error(`CNAB 240 ${nome}: campo ${ini}-${fim} com ${c.length} caracteres (esperado ${tam}): "${c}".`);
		s += c;
		pos = fim + 1;
	}
	if (s.length !== 240) throw new Error(`CNAB 240 ${nome}: linha com ${s.length} colunas.`);
	return s;
}

/** Campo da linha pela posição do manual (1 a 240, inclusivas). */
const campo = (l, ini, fim) => l.slice(ini - 1, fim);
const campoNum = (l, ini, fim) => Number(soDigitos(campo(l, ini, fim))) || 0;
const campoValor = (l, ini, fim, casas = 2) => (Number(soDigitos(campo(l, ini, fim))) || 0) / 10 ** casas;
/** DDMMAAAA → AAAA-MM-DD ('' quando zerado/inválido). */
function campoData(l, ini, fim) {
	const t = soDigitos(campo(l, ini, fim));
	if (t.length !== 8 || /^0+$/.test(t)) return '';
	const iso = `${t.slice(4, 8)}-${t.slice(2, 4)}-${t.slice(0, 2)}`;
	return Number.isNaN(Date.parse(`${iso}T00:00:00Z`)) ? '' : iso;
}

/** Linhas do arquivo (aceita CRLF, LF e a última sem quebra); ignora linhas vazias. */
const linhas = (texto) => String(texto || '').replace(/^﻿/, '').split(/\r?\n/).map((x) => x.replace(/\r$/, '')).filter((x) => x.trim().length);

/** Tipo do registro (posição 8) e segmento (posição 14) da linha CNAB 240. */
const tipoRegistro = (l) => l.charAt(7);
const segmento = (l) => l.charAt(13);

// ------------------------------------------------------------------------------- código de barras

const DIA_MS = 86400000;
const BASE_NOVA = Date.UTC(2025, 1, 22);
const BASE_ANTIGA = Date.UTC(1997, 9, 7);
/** Fator de vencimento (FEBRABAN): a partir de 22/02/2025 recomeça em 1000. */
function fatorVencimento(venc) {
	const t = Date.parse(`${String(venc).slice(0, 10)}T00:00:00Z`);
	if (Number.isNaN(t)) throw new Error(`Vencimento inválido: ${venc}`);
	const fator = t >= BASE_NOVA ? 1000 + Math.round((t - BASE_NOVA) / DIA_MS) : Math.round((t - BASE_ANTIGA) / DIA_MS);
	return String(fator).padStart(4, '0').slice(-4);
}

/**
 * Código de barras (44) e linha digitável (47) a partir do banco (3), valor, vencimento e campo livre (25) do banco.
 */
function codigoBarras({ banco, valor: v, vencimento, campoLivre }) {
	if (!/^\d{25}$/.test(campoLivre)) throw new Error(`Campo livre do banco ${banco} inválido: "${campoLivre}"`);
	const sem = `${num(banco, 3)}9${fatorVencimento(vencimento)}${valor(v, 10)}${campoLivre}`;
	const cb = sem.slice(0, 4) + boletoPag.dvGeral(sem) + sem.slice(4);
	return { codigoBarras: cb, linhaDigitavel: boletoPag.codigoBarrasParaLinhaDigitavel(cb) };
}

/** Módulo 11 genérico: pesos repetidos da direita para a esquerda (padrão 2..9). Devolve o resto. */
function restoModulo11(numero, pesos = [2, 3, 4, 5, 6, 7, 8, 9]) {
	let soma = 0;
	const d = soDigitos(numero);
	for (let i = d.length - 1, k = 0; i >= 0; i -= 1, k += 1) soma += Number(d[i]) * pesos[k % pesos.length];
	return soma % 11;
}

module.exports = {
	CRLF, num, alfa, valor, data8, hora6, linha, campo, campoNum, campoValor, campoData, linhas, tipoRegistro, segmento,
	fatorVencimento, codigoBarras, restoModulo11, soDigitos, semAcento, modulo10: boletoPag.modulo10,
};
