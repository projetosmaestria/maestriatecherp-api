/*
 * Códigos usados no cálculo (levantamento 05_cabecalho_gravacao_testes.md, seção 1.5).
 *
 * O endpoint recebe presença (indPres) e modalidade do frete (modFrete) com os códigos oficiais da NF-e. O banco do
 * desktop guarda a presença como índice do combo (6 = "não presencial, outros" = indPres 9) e o frete como letra
 * (C, F, T, R, D, S = modFrete 0, 1, 2, 3, 4, 9).
 */

const PRESENCA_INDICE_PARA_NFE = { 0: 0, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 9 };
const PRESENCA_NFE_VALIDOS = [0, 1, 2, 3, 4, 5, 9];

const FRETE_LETRA_PARA_NFE = { C: 0, F: 1, T: 2, R: 3, D: 4, S: 9 };
const FRETE_NFE_VALIDOS = [0, 1, 2, 3, 4, 9];

/** Tipos de transação (`transacoes.TIPO`). */
const TIPO_TRANSACAO = {
	V: 'Venda', C: 'Compra', D: 'Devolução', O: 'Outras', T: 'Transferência', L: 'Complemento', H: 'Conhecimento de transporte', P: 'Permuta',
};

/**
 * Origens da mercadoria com alíquota interestadual de 4 % (Resolução do Senado 13/2012), decidido só pela origem
 * (decisão 6 reconfirmada em 10/11/2026): 1 e 2 estrangeira, 3 nacional com conteúdo importado > 40 %, 8 nacional com
 * conteúdo importado > 70 %. As origens 6 e 7 (sem similar nacional, lista da Camex) e as nacionais não têm os 4 %.
 */
const ORIGENS_4_POR_CENTO = ['1', '2', '3', '8'];

/** indPres da NF-e a partir do índice gravado pelo desktop (−1 = sem padrão → null). */
function presencaDoIndice(indice) {
	const i = Number(indice);
	return Object.prototype.hasOwnProperty.call(PRESENCA_INDICE_PARA_NFE, i) ? PRESENCA_INDICE_PARA_NFE[i] : null;
}

/** modFrete da NF-e a partir da letra gravada pelo desktop. */
function freteDaLetra(letra) {
	const l = String(letra || '').trim().toUpperCase();
	return Object.prototype.hasOwnProperty.call(FRETE_LETRA_PARA_NFE, l) ? FRETE_LETRA_PARA_NFE[l] : null;
}

/** Letra do frete (como o desktop grava em cad_orca/cad_nf) a partir do modFrete. */
function letraDoFrete(modFrete) {
	const n = Number(modFrete);
	return Object.keys(FRETE_LETRA_PARA_NFE).find((l) => FRETE_LETRA_PARA_NFE[l] === n) || null;
}

/** Índice do combo de presença (como o desktop grava) a partir do indPres. */
function indiceDaPresenca(indPres) {
	const n = Number(indPres);
	const achado = Object.keys(PRESENCA_INDICE_PARA_NFE).find((i) => PRESENCA_INDICE_PARA_NFE[i] === n);
	return achado === undefined ? null : Number(achado);
}

/** A origem do produto tem a alíquota interestadual de 4 %? */
function origemQuatroPorCento(origem) {
	return ORIGENS_4_POR_CENTO.includes(String(origem === null || origem === undefined ? '' : origem).trim().charAt(0));
}

module.exports = {
	PRESENCA_NFE_VALIDOS, FRETE_NFE_VALIDOS, TIPO_TRANSACAO, ORIGENS_4_POR_CENTO,
	presencaDoIndice, freteDaLetra, letraDoFrete, indiceDaPresenca, origemQuatroPorCento,
};
