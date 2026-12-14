/*
 * Gerador do arquivo NOTFIS (PROCEDA 3.1 e 5.0), com as mesmas posições do componente ACBrEDINotaFiscais que o desktop
 * usa (ACBr/Fontes/ACBrTXT/ACBrEDI/ACBrEDINotaFiscal.pas). Funções puras: recebem os dados já montados e devolvem as
 * linhas; o arquivo é texto em latin1 com quebra CRLF, como o TStringList.SaveToFile do desktop.
 *
 * Ordem dos registros (uma embarcadora, um destinatário por nota, como o desktop):
 *   3.1: 000, 310, 311, (312, 313, 333) por nota, 318 — linhas de 240 posições
 *   5.0: 000, 500, 501, (503, 505, 506) por nota, 519 — linhas de 320 posições
 *
 * Campos que o desktop deixa em branco (rota, espécie, placa, consignatário, redespacho...) saem em branco aqui também.
 */

const VERSOES = { '31': { tamanho: 240, prefixo: 'NOT31' }, '50': { tamanho: 320, prefixo: 'NOT50' } };

/* ---------- Campos (equivalentes ao TACBrTXTClass: RFill, LFill e VLFill) ---------- */

const texto = (v) => String(v ?? '').replace(/[\r\n\t]+/g, ' ');

/** Alfanumérico: alinhado à esquerda, completado com espaços e cortado no tamanho (RFill). */
function alfa(v, tamanho) {
	return texto(v).slice(0, tamanho).padEnd(tamanho, ' ');
}

/** Numérico em texto: completado com zeros à esquerda e cortado no tamanho (LFill de texto, que guarda o começo). */
function zeros(v, tamanho) {
	return texto(v).slice(0, tamanho).padStart(tamanho, '0');
}

/** Valor com casas decimais implícitas, sem separador e com zeros à esquerda (VLFill). Negativo sai como zero. */
function valor(v, tamanho, decimais = 2) {
	const numero = Math.max(0, Number(v) || 0);
	return zeros(Math.round(numero * 10 ** decimais).toString(), tamanho);
}

/** Data ISO (AAAA-MM-DD) em DDMMAAAA ou DDMMAA; sem data, zeros. */
function data(iso, formato = 'ddmmyyyy') {
	const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
	if (!m || m[1] === '0000') return '0'.repeat(formato.length);
	return formato === 'ddmmyy' ? `${m[3]}${m[2]}${m[1].slice(2)}` : `${m[3]}${m[2]}${m[1]}`;
}

/** Hora HH:MM[:SS] em HHMM; sem hora, zeros. */
function hora(hhmm) {
	const m = /^(\d{2}):(\d{2})/.exec(String(hhmm || ''));
	return m ? `${m[1]}${m[2]}` : '0000';
}

const digitos = (v) => texto(v).replace(/\D/g, '');
const alfanumerico = (v) => texto(v).replace(/[^0-9A-Za-z]/g, '');
const ddmm = (iso) => data(iso).slice(0, 4);

/* ---------- Identificações ---------- */

/** Identificação do intercâmbio (000): 3.1 "NOTDDMMHHMMS"; 5.0 "NOT50DDMMSSS". */
function idIntercambio(versao, geradoEm, sequencia) {
	return versao === '50'
		? `NOT50${ddmm(geradoEm.data)}${zeros(sequencia % 1000, 3)}`
		: `NOT${ddmm(geradoEm.data)}${hora(geradoEm.hora)}${String(sequencia % 10)}`;
}

/** Identificação do documento (310/500): "NOTFIDDMMSSS" ou "NOTAS50DDMMSSS". */
function idDocumento(versao, geradoEm, sequencia) {
	return `${versao === '50' ? 'NOTAS50' : 'NOTFI'}${ddmm(geradoEm.data)}${zeros(sequencia % 1000, 3)}`;
}

/** Nome do arquivo, como o desktop: NOT31DDMM_SSS.txt (DDMM da data inicial). */
function nomeArquivo(versao, dataInicial, sequencia) {
	return `${VERSOES[versao].prefixo}${ddmm(dataInicial)}_${zeros(sequencia % 1000, 3)}.txt`;
}

/* ---------- Registros ---------- */

function cabecalho(v, d) {
	return '000' + alfa(d.remetente, 35) + alfa(d.destinatario, 35) + data(d.geradoEm.data, 'ddmmyy') + alfa(hora(d.geradoEm.hora), 4)
		+ alfa(idIntercambio(v, d.geradoEm, d.sequencia), 12) + alfa('', v === '50' ? 225 : 145);
}

function documento(v, d) {
	return (v === '50' ? '500' : '310') + alfa(idDocumento(v, d.geradoEm, d.sequencia), 14) + alfa('', v === '50' ? 303 : 223);
}

function embarcadora(v, e, embarque) {
	if (v === '50') {
		return '501' + alfa(e.razao, 50) + alfa(alfanumerico(e.cnpj), 14) + alfa(digitos(e.ie), 15) + alfa('', 15) + alfa('', 15)
			+ alfa(e.endereco, 50) + alfa(e.bairro, 35) + alfa(e.cidade, 35) + zeros(digitos(e.cep), 9) + zeros(e.municipio, 9)
			+ alfa(e.uf, 9) + data(embarque) + alfa('', 4) + alfa(e.telefone, 25) + alfa('', 24);
	}
	return '311' + alfa(alfanumerico(e.cnpj), 14) + alfa(digitos(e.ie), 15) + alfa(e.endereco, 40) + alfa(e.cidade, 35)
		+ zeros(digitos(e.cep), 9) + alfa(e.uf, 9) + data(embarque) + alfa(e.razao, 40) + alfa('', 67);
}

function destinatario(v, c) {
	if (v === '50') {
		return '503' + alfa(c.razao, 50) + alfa(alfanumerico(c.documento), 14) + alfa(digitos(c.ie), 15) + alfa(c.suframa, 15)
			+ alfa(c.endereco, 50) + alfa(c.bairro, 35) + alfa(c.cidade, 35) + zeros(digitos(c.cep), 9) + zeros(c.municipio, 9)
			+ alfa(c.uf, 9) + alfa(c.telefone, 35) + zeros(c.pais, 4) + alfa('', 4) + zeros(c.tipo, 1) + alfa(c.comercio, 1) + alfa('', 31);
	}
	return '312' + alfa(c.razao, 40) + alfa(alfanumerico(c.documento), 14) + alfa(digitos(c.ie), 15) + alfa(c.endereco, 40)
		+ alfa(c.bairro, 20) + alfa(c.cidade, 35) + zeros(digitos(c.cep), 9) + zeros(c.municipio, 9) + alfa(c.uf, 9)
		+ alfa('', 4) + alfa(c.telefone, 35) + zeros(c.tipo, 1) + alfa('', 6);
}

/* Constantes que o desktop grava em toda nota: rodoviário (1), carga fechada (1), carga seca (2), sem carga rápida,
   nota de saída (1), sem bonificação, sem frete diferenciado, modalidade 05, ICMS não incide, seguro não efetuado. */
const MEIO = '1';
const TIPO_TRANSPORTE = '1';
const TIPO_CARGA = '2';

function nota(v, n, embarque) {
	if (v === '50') {
		return '505' + alfa(n.serie, 3) + zeros(n.numero, 9) + data(n.emissao) + alfa('', 15) + alfa('', 15) + alfa('', 7)
			+ MEIO + TIPO_TRANSPORTE + TIPO_CARGA + zeros(n.frete, 1) + data(embarque) + alfa('', 10) + 'N' + '1' + 'N'
			+ alfa(n.cfop, 4) + alfa(n.ufGerador, 2) + 'N' + alfa('', 10) + '05' + alfa('', 20).repeat(5)
			+ '0' + data('') + '0000' + data('') + '0000' + zeros(n.numero, 9) + alfa(n.chave, 45) + alfa(n.protocolo, 15)
			+ 'I' + alfa('', 21);
	}
	return '313' + alfa('', 15) + alfa('', 7) + MEIO + TIPO_TRANSPORTE + TIPO_CARGA + alfa(n.frete, 1) + alfa(n.serie, 3)
		+ zeros(n.numero, 8) + data(n.emissao) + alfa('', 15) + alfa('', 15) + valor(n.volumes, 7) + valor(n.totalNF, 15)
		+ valor(n.pesoBruto, 7) + valor(n.pesoCubado, 5) + 'N' + 'N' + valor(n.seguro, 15) + valor(n.totalProdutos, 15)
		+ alfa('', 7) + 'N' + valor(0, 15).repeat(4) + 'I' + valor(n.icms, 12) + valor(n.icmsRetido, 12) + 'N' + alfa('', 2);
}

/** 506 (5.0): valores da nota. */
function valoresNota(n) {
	return '506' + valor(n.volumes, 8) + valor(n.pesoBruto, 9, 3) + valor(n.pesoLiquido, 9, 3) + valor(n.pesoCubado, 10, 4)
		+ valor(n.pesoCubado, 10, 4) + 'N' + 'N' + valor(n.totalProdutos, 15) + valor(n.totalNF, 15) + valor(n.seguro, 15)
		+ valor(n.desconto, 15) + valor(n.outras, 15) + valor(n.baseIcms, 15) + valor(n.icms, 15) + valor(n.baseSt, 15)
		+ valor(n.st, 15) + valor(n.icmsRetido, 15) + valor(0, 15) + valor(n.ipi, 15) + valor(n.pis, 15) + valor(n.cofins, 15)
		+ valor(0, 15) + valor(0, 13).repeat(3) + alfa('', 5);
}

/** 333 (3.1): complemento da nota. Veículo "BR04" (toco fechado), como o desktop. */
function complementoNota(n, horaGeracao) {
	const notaReferenciada = zeros('', 15) + alfa('', 3) + zeros('', 8);
	return '333' + zeros(digitos(n.cfop), 4) + '0' + data(n.emissao) + hora(horaGeracao) + data(n.emissao) + hora(horaGeracao)
		+ alfa(n.cidade, 15) + 'N' + alfa('', 10) + notaReferenciada.repeat(5) + valor(0, 15) + alfa('BR04', 5)
		+ alfa('', 10) + alfa('', 5) + alfa('', 12) + alfa('', 5);
}

function total(v, notas) {
	const soma = (campo) => notas.reduce((s, n) => s + (Number(n[campo]) || 0), 0);
	const vTotal = soma('totalNF');
	const peso = soma('pesoBruto');
	const volumes = notas.reduce((s, n) => s + Math.trunc(Number(n.volumes) || 0), 0);
	if (v === '50') return '519' + valor(vTotal, 15) + valor(peso, 15) + valor(volumes, 15) + zeros(notas.length, 10) + alfa('', 262);
	return '318' + valor(vTotal, 15) + valor(peso, 15) + valor(0, 15) + valor(volumes, 15) + valor(vTotal, 15) + valor(0, 15) + alfa('', 147);
}

/**
 * Linhas do arquivo. `dados`: { versao ('31'|'50'), geradoEm: { data, hora }, sequencia, remetente, destinatario,
 * embarcadora: {...}, notas: [{ ...valores, destinatario: {...} }] }.
 */
function linhas(dados) {
	const v = dados.versao;
	if (!VERSOES[v]) throw new Error(`Versão do NOTFIS inválida: ${v}`);
	const embarque = dados.geradoEm.data;
	const saida = [cabecalho(v, dados), documento(v, dados), embarcadora(v, dados.embarcadora, embarque)];
	for (const n of dados.notas) {
		saida.push(destinatario(v, n.destinatario), nota(v, n, embarque));
		saida.push(v === '50' ? valoresNota(n) : complementoNota(n, dados.geradoEm.hora));
	}
	saida.push(total(v, dados.notas));
	return saida;
}

/** Arquivo pronto: latin1, CRLF em cada linha (inclusive a última). */
function arquivo(dados) {
	return Buffer.from(linhas(dados).map((l) => `${l}\r\n`).join(''), 'latin1');
}

module.exports = { VERSOES, linhas, arquivo, nomeArquivo, idIntercambio, idDocumento, campos: { alfa, zeros, valor, data, hora } };
