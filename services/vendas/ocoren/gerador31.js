/*
 * Monta um arquivo OCOREN 3.1 (120 posições por linha, CRLF) a partir de dados — usado pelos testes e pelo ambiente
 * demo para ter arquivos fictícios no layout exato que o leitor (leitor.js) lê. Não é usado na importação.
 *
 *   montar31({ remetente, destinatario, data: 'AAAA-MM-DD HH:MM', identificacao,
 *              transportadora: { cnpj, nome },
 *              ocorrencias: [{ cnpj_emissor, serie, numero_nf, codigo, data_hora: 'AAAA-MM-DD HH:MM', observacao, texto,
 *                              redespacho: { cnpj, filial, serie, numero, texto } }] })
 */

const alfa = (v, tam) => String(v === null || v === undefined ? '' : v).slice(0, tam).padEnd(tam, ' ');
const num = (v, tam) => String(v === null || v === undefined ? '' : v).replace(/\D/g, '').slice(-tam).padStart(tam, '0');
const ddmmaaaa = (iso) => `${iso.slice(8, 10)}${iso.slice(5, 7)}${iso.slice(0, 4)}`;
const hhmm = (iso) => `${iso.slice(11, 13) || '00'}${iso.slice(14, 16) || '00'}`;

function montar31(d) {
	const data = d.data || '2026-11-20 08:00';
	const linhas = [];
	linhas.push(('000' + alfa(d.remetente, 35) + alfa(d.destinatario, 35) + ddmmaaaa(data).slice(0, 4) + ddmmaaaa(data).slice(6, 8) + hhmm(data) + alfa(d.intercambio || 'OCO' + ddmmaaaa(data).slice(0, 4) + hhmm(data) + '1', 12)).padEnd(120, ' '));
	linhas.push(('340' + alfa(d.identificacao || 'OCORR' + ddmmaaaa(data).slice(0, 4) + hhmm(data) + '1', 14)).padEnd(120, ' '));
	linhas.push(('341' + num(d.transportadora.cnpj, 14) + alfa(d.transportadora.nome, 40)).padEnd(120, ' '));
	for (const o of d.ocorrencias || []) {
		if (o.linhaBruta) { linhas.push(o.linhaBruta.padEnd(120, ' ')); continue; }
		linhas.push(('342' + num(o.cnpj_emissor, 14) + alfa(o.serie, 3) + num(o.numero_nf, 8) + num(o.codigo, 2)
			+ ddmmaaaa(o.data_hora) + hhmm(o.data_hora) + num(o.observacao || '', 2) + alfa(o.texto, 70)).padEnd(120, ' '));
		if (o.redespacho) {
			const r = o.redespacho;
			linhas.push(('343' + num(r.cnpj, 14) + alfa(r.filial, 10) + alfa(r.serie, 5) + alfa(r.numero, 12) + alfa(r.texto, 76)).padEnd(120, ' '));
		}
	}
	return linhas.join('\r\n') + '\r\n';
}

module.exports = { montar31 };
