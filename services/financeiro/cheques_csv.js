const b = require('./baixa/banco');
const { paraWindows1252 } = require('./cheque_recebido/rgbsys');

/*
 * Cheques de terceiros usados num pagamento, no CSV que o SAX desktop exporta e lê (FINANCEIRO/uLayoutChequesSAX.pas):
 * CHEQUES_SAX_<ddmmaa>.csv, sem cabeçalho, Windows-1252 com CRLF, cada campo seguido de ";":
 * número;banco;agência;conta;valor;juros;vencimento;emitente;
 */

const t = (v) => String(v ?? '').replace(/[;\r\n"]+/g, ' ').trim();
const valor = (v) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const nomeArquivo = (iso) => `CHEQUES_SAX_${iso.slice(8, 10)}${iso.slice(5, 7)}${iso.slice(2, 4)}.csv`;
const linha = (c) => [t(c.numero), t(c.banco), t(c.agencia), t(c.conta), valor(c.valor), valor(c.juros), b.dataBr(b.dataValida(c.vencimento)), t(c.emitente)].map((x) => `${x};`).join('');

/** { nome, quantidade, valor, conteudo } dos cheques do título; quantidade 0 quando o pagamento não usou cheque de terceiros. */
async function doTitulo(codigo) {
	const cheques = await b.consultar(`SELECT DISTINCT q.CODIGO AS codigo, q.NUM_CHEQUE AS numero, q.BANCO AS banco, q.AGENCIA AS agencia, q.CONTA AS conta, q.VALOR AS valor, q.JUROS AS juros, q.VENCIMENTO AS vencimento, q.EMITENTE AS emitente
		FROM ${b.FIN()}.contas_cheques x JOIN ${b.FIN()}.cheques q ON q.CODIGO = x.CHEQ_EMIT_RECEB WHERE x.PAGAR_RECEB = 'P' AND x.EMIT_RECEB = 'R' AND x.CT_PAGAR_RECEB = :codigo ORDER BY x.CODIGO`, { codigo });
	return {
		nome: nomeArquivo(b.agora().data), quantidade: cheques.length, valor: b.r2(cheques.reduce((s, c) => s + (Number(c.valor) || 0), 0)),
		conteudo: paraWindows1252(cheques.map((c) => `${linha(c)}\r\n`).join('')),
	};
}

module.exports = { doTitulo, linha, nomeArquivo };
