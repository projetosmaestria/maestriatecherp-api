const cnab240 = require('./cnab240');
const { ErroCobranca } = require('./comum');

/*
 * Peças comuns do CNAB 400 de cobrança (Bradesco e Sicredi): linha de 400 colunas com a posição de cada campo conferida,
 * datas de 6 (DDMMAA) e de 8 posições (AAAAMMDD), número do documento em 10 caracteres e abertura do retorno. Formatação
 * de campos, código de barras e módulo 11 são os mesmos do CNAB 240 (cnab240.js). Os layouts ficam no perfil de cada
 * banco (bancos/<banco>_cnab400.js), com a mesma interface do CNAB 240:
 *
 *   perfil.cnab400.gerarRemessa({ convenio, empresa, nsa, data, itens }) → { conteudo, registros, nome }
 *   perfil.cnab400.lerRetorno(texto) → { banco, beneficiario, agencia, conta, nsa, dataGeracao, teste, ocorrencias }
 */

const { CRLF, num, alfa, valor, campo, campoNum, campoValor, codigoBarras, restoModulo11, soDigitos, semAcento } = cnab240;

const COLUNAS = 400;
const p2 = (x) => String(x).padStart(2, '0');
const isoDe = (d) => (d instanceof Date ? `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}` : String(d || '').slice(0, 10));

/** Monta uma linha de 400 colunas a partir de [inicio, fim, conteúdo já formatado] (confere posições, buracos e tamanho). */
function linha(campos, nome = 'registro') {
	let pos = 1;
	let s = '';
	for (const [ini, fim, conteudo] of campos) {
		if (ini !== pos) throw new Error(`CNAB 400 ${nome}: campo na posição ${ini} (esperada ${pos}).`);
		const c = String(conteudo);
		if (c.length !== fim - ini + 1) throw new Error(`CNAB 400 ${nome}: campo ${ini}-${fim} com ${c.length} caracteres (esperado ${fim - ini + 1}): "${c}".`);
		s += c;
		pos = fim + 1;
	}
	if (s.length !== COLUNAS) throw new Error(`CNAB 400 ${nome}: linha com ${s.length} colunas.`);
	return s;
}

/** Data → DDMMAA; vazio ou inválida → zeros. */
function data6(d) {
	const m = isoDe(d).match(/^\d{2}(\d{2})-(\d{2})-(\d{2})$/);
	return m ? `${m[3]}${m[2]}${m[1]}` : '000000';
}
/** Data → AAAAMMDD (Sicredi); vazio ou inválida → zeros. */
function dataInvertida(d) {
	const t = isoDe(d);
	return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t.replace(/-/g, '') : '00000000';
}
/** Só aceita data que existe no calendário. */
function iso(ano, mes, dia) {
	const t = `${ano}-${mes}-${dia}`;
	const d = new Date(`${t}T00:00:00Z`);
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === t ? t : '';
}
/** DDMMAA da linha → AAAA-MM-DD ('' quando zerada, em branco ou inválida). */
function campoData6(l, ini) {
	const t = campo(l, ini, ini + 5);
	return /^\d{6}$/.test(t) ? iso(`20${t.slice(4)}`, t.slice(2, 4), t.slice(0, 2)) : '';
}
/** AAAAMMDD da linha → AAAA-MM-DD. */
function campoDataInvertida(l, ini) {
	const t = campo(l, ini, ini + 7);
	return /^\d{8}$/.test(t) ? iso(t.slice(0, 4), t.slice(4, 6), t.slice(6)) : '';
}

/**
 * Número do documento em até 10 caracteres, sem espaços (o CNAB 400 só tem 10). Documento maior perde, nesta ordem, os
 * zeros à esquerda de cada número e o prefixo de letras (NE-000012345/01-02 → 12345/1-2), para sobrar a nota e a
 * parcela; só depois é cortado.
 */
function documento10(doc) {
	let t = semAcento(doc).toUpperCase().replace(/\s+/g, '');
	if (t.length > 10) t = t.replace(/(^|\D)0+(?=\d)/g, '$1');
	if (t.length > 10) t = t.replace(/^[^\d]+(?=\d)/, '');
	return t.slice(0, 10);
}

/** Motivos do retorno (5 códigos de 2 posições em 319-328), sem os vazios e o "00". */
function motivosDe(l) {
	return [0, 1, 2, 3, 4].map((i) => campo(l, 319 + i * 2, 320 + i * 2).trim()).filter((m) => m && !/^0+$/.test(m));
}

/**
 * Linhas do retorno CNAB 400, com o header conferido (banco nas posições 77-79). Editor que tira os brancos do fim da
 * linha não estraga o arquivo (os campos usados vão até a 336); linha maior que 400 ou cortada no meio é recusada.
 */
function abrirRetorno(texto, banco, nomeBanco) {
	// 0x1A: fim de arquivo do DOS, que o Bradesco ainda usa
	// eslint-disable-next-line no-control-regex
	const ls = cnab240.linhas(String(texto || '').replace(/\x1A/g, ''));
	const header = (ls[0] || '').padEnd(COLUNAS, ' ');
	if (/^01REMESSA/i.test(header)) throw new ErroCobranca(422, 'O arquivo é uma remessa, não um retorno.');
	if (!/^02RETORNO/i.test(header) || campo(header, 77, 79) !== banco) throw new ErroCobranca(422, `O arquivo não é um retorno CNAB 400 do ${nomeBanco} (${banco}).`);
	const detalhes = ls.slice(1).filter((l) => l.charAt(0) === '1');
	if (ls.some((l) => l.length > COLUNAS) || detalhes.some((l) => l.length < 336)) throw new ErroCobranca(422, 'O arquivo não está no formato CNAB 400 (há linhas com tamanho diferente de 400 colunas).');
	return { header, detalhes: detalhes.map((l) => l.padEnd(COLUNAS, ' ')) };
}

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
/**
 * Chave única da ocorrência (o mesmo pagamento em dois arquivos não baixa duas vezes). Tarifas do mesmo título no mesmo
 * dia são lançamentos diferentes: a chave leva o valor e os motivos. Tarifa sem título leva o arquivo e a linha.
 */
function chaveDe(ev, nsa, sequencia) {
	const base = `RET:${ev.ocorrencia}:${ev.nossoNumero}:${ev.dataOcorrencia}:${r2(ev.valorPago).toFixed(2)}`;
	if (ev.tipo !== 'TARIFA') return base;
	return `${base}:${r2(ev.tarifa).toFixed(2)}:${ev.motivos.join('')}${ev.nossoNumero ? '' : `:${nsa}-${sequencia}`}`;
}

module.exports = {
	CRLF, num, alfa, valor, campo, campoNum, campoValor, codigoBarras, restoModulo11, soDigitos, semAcento, COLUNAS, linha, data6, dataInvertida, campoData6, campoDataInvertida, documento10, motivosDe, abrirRetorno, chaveDe, r2, isoDe,
};
