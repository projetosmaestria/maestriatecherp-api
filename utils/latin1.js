/*
 * Texto para as colunas latin1 do banco (o desktop grava em ISO-8859-1): troca travessão, aspas curvas, reticências e
 * marcador pelo sinal simples e o que não existe em latin1 por "?". Sem isto o Buffer latin1 corta o código do caractere e
 * grava um caractere de controle no lugar.
 */
const TROCAS_LATIN1 = { '—': '-', '–': '-', '‘': "'", '’': "'", '“': '"', '”': '"', '…': '...', '•': '-', ' ': ' ' };
const paraLatin1 = (t) => String(t ?? '').replace(/[^\x00-\xff]/gu, (c) => TROCAS_LATIN1[c] ?? '?');

module.exports = { paraLatin1 };
