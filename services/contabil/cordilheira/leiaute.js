/*
 * Arquivo de lançamentos do Cordilheira: posições fixas, uma linha C (capa), uma L por lançamento e até duas H com a
 * continuação do histórico. Só texto entra e sai, sem banco. Igual, byte a byte, ao do SAX desktop
 * (IMOBILIARIA/forms_filtro/u_FiltroGeracaoCordilheira.pas), menos nos defeitos corrigidos: quebra de linha no histórico
 * (partia a linha do arquivo) e código ausente ou inválido (aqui a conferência barra antes de gerar).
 * Tabela das posições: docs/contabil/exportacao_cordilheira/01_levantamento.md.
 */

const MAX_HISTORICO = 125; // 25 na linha L + 50 em cada uma das duas linhas H
const MAX_SEQUENCIA = 99999;
const MAX_CONTA = 999999;
const MAX_CODIGO_HISTORICO = 999;

const brancos = (n) => ' '.repeat(n);
const numero = (v, tamanho) => String(v).padStart(tamanho, '0');
const texto = (v, tamanho) => String(v).slice(0, tamanho).padEnd(tamanho, ' ');
const dataBr = (iso, separador = '') => String(iso).slice(0, 10).split('-').reverse().join(separador);
const centavos = (v) => Math.round((Number(v) || 0) * 100);

/** Histórico numa linha só: quebra de linha e tabulação viram um espaço; o resto fica como está. */
const limparHistorico = (v) => String(v ?? '').normalize('NFC').replace(/[\r\n\t]+/g, ' ');

/** 'LOTD03560_<CNPJ>.TXT'; com a sigla e o dia, 'LOTD03560_<CNPJ>_MGA1012.TXT'. O dia só entra em arquivo de um dia. */
function nomeArquivo({ lote, cnpj, sigla = '', dia = false, dataInicial, dataFinal }) {
	const sufixo = `${String(sigla || '').replace(/[^0-9A-Za-z]/g, '')}${dia && dataInicial === dataFinal ? dataBr(dataInicial).slice(0, 4) : ''}`;
	return `LOTD${numero(lote, 5)}_${cnpj}${sufixo ? `_${sufixo}` : ''}.TXT`;
}

function capa({ hoje, total, descricao, cnpj }) {
	return `CM${dataBr(hoje)}${numero(total, 15)}${texto(descricao, 20)}OUT${brancos(10)}L${texto(cnpj, 14)}${brancos(22)}${numero(0, 5)}`;
}

function linhaLancamento(l, historico, sequencia) {
	return `L${dataBr(l.data)}${numero(Number(l.debito), 6)}${numero(Number(l.credito), 6)}${numero(Number(l.historico_codigo) || 0, 3)}`
		+ `${texto(historico, 25)}${numero(centavos(l.valor), 15)}000${brancos(28)}${numero(sequencia, 5)}${brancos(91)}000000${brancos(335)}`;
}

const linhaHistorico = (parte, sequencia) => `H${texto(parte, 50)}${brancos(44)}${numero(sequencia, 5)}`;

/**
 * Linhas do arquivo. `lancamentos`: { data (AAAA-MM-DD), debito, credito, historico_codigo, historico, valor }, com os
 * códigos do Cordilheira já conferidos. Devolve { linhas, total (em reais), sequencia }.
 */
function montar({ arquivo, cnpj, dataInicial, dataFinal, hoje, lancamentos }) {
	const total = lancamentos.reduce((soma, l) => soma + centavos(l.valor), 0);
	const descricao = `Lote ${arquivo} de ${dataBr(dataInicial, '/')} a ${dataBr(dataFinal, '/')}`;
	const linhas = [capa({ hoje, total, descricao, cnpj })];
	let sequencia = 0;
	for (const l of lancamentos) {
		const historico = limparHistorico(l.historico);
		linhas.push(linhaLancamento(l, historico, ++sequencia));
		for (const parte of [historico.slice(25, 75), historico.slice(75, MAX_HISTORICO)]) {
			if (parte) linhas.push(linhaHistorico(parte, ++sequencia));
		}
	}
	return { linhas, total: total / 100, sequencia };
}

// Windows-1252, como o desktop grava: um byte por caractere, para as posições não andarem. A tabela é a dos bytes 80 a
// 9F (\0 = sem uso), a única parte diferente do Latin-1; o TextDecoder do Node 20 não a respeita.
const CP1252 = new Map([...'€\0‚ƒ„…†‡ˆ‰Š‹Œ\0Ž\0\0‘’“”•–—˜™š›œ\0žŸ'].map((c, i) => [c, 0x80 + i]).filter(([c]) => c !== '\0'));
function byteDe(c) {
	const codigo = c.charCodeAt(0);
	return CP1252.get(c) ?? (codigo < 0x80 || (codigo > 0x9F && codigo < 0x100) ? codigo : 63);
}

/** Linhas → bytes do arquivo (CRLF em todas, inclusive na última). Caractere fora do Windows-1252 vira '?'. */
function paraBytes(linhas) {
	return Buffer.concat(linhas.map((linha) => Buffer.from([...linha.split('').map(byteDe), 13, 10])));
}

module.exports = { MAX_HISTORICO, MAX_SEQUENCIA, MAX_CONTA, MAX_CODIGO_HISTORICO, centavos, dataBr, limparHistorico, nomeArquivo, montar, paraBytes };
