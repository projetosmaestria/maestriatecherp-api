/*
 * Valor aproximado dos tributos (Lei 12.741/2012) na NF-e (55) e na NFC-e (65), pela Tabela IBPT. Módulo puro, com a regra do
 * desktop (VENDAS/NFe.pas, ADDNFe e ADDNFCe):
 *  - só nota de venda (transacoes.TIPO = 'V') tem valor; nas demais o vTotTrib é zero;
 *  - NCM e EX do produto na tabela: total do item x alíquota federal (nacional para as origens 0, 3, 4 e 5; importados para as
 *    demais), truncado em 2 casas. As alíquotas estadual e municipal da tabela não entram, como no desktop;
 *  - NCM fora da tabela: soma do ICMS, IPI, PIS, COFINS e, na NF-e, FCP do item;
 *  - o total vai nas observações da NF-e conforme IMPRIMIR_IBPT_CONSUMIDOR_FINAL e IMPRIMIR_IBPT_ZERADO (empresas).
 * O texto por item (IMPRIMIR_IBPT_PESSOA) não sai: o SysNF não recebe a informação adicional do produto (infAdProd).
 */
const num = (v) => Number(v) || 0;
const so = (v) => String(v ?? '').replace(/\D/g, '');
const letra = (v) => String(v ?? '').trim().toUpperCase();
const arred = (v) => Math.round((num(v) + Number.EPSILON) * 100) / 100;
const ORIGENS_NACIONAIS = ['0', '3', '4', '5'];

const chave = (ncm, ex) => `${Number(so(ncm))}|${Number(so(ex)) || 0}`;
const ehVenda = (nf) => letra(nf && nf.TIPO_TRANSACAO) === 'V';

/** Códigos de NCM (numéricos, como na tabela) dos itens da nota, sem repetição. */
const codigos = (itens) => [...new Set((itens || []).map((it) => Number(so(it.NCM))).filter((n) => n > 0))];

/** Linhas da tabela por NCM e EX. */
const indexar = (linhas) => new Map((linhas || []).map((l) => [chave(l.CODIGO, l.EX), l]));

/** Total do item x alíquota, truncado em centavos (TruncDec do desktop), sem o erro do ponto flutuante. */
const truncado = (total, aliquota) => Math.trunc(Number((num(total) * num(aliquota)).toFixed(6))) / 100;

/** { valor, ibpt } do item; `linha` é a da tabela (ou undefined) e `impostos` a soma usada quando o NCM não está nela. */
function doItem(it, linha, impostos) {
	if (!linha) return { valor: arred(impostos), ibpt: false };
	const origem = String(it.ORIGEM ?? '').trim() || '0';
	return { valor: truncado(it.TOTAL, ORIGENS_NACIONAIS.includes(origem) ? linha.ALIQNAC : linha.ALIQIMP), ibpt: true };
}

const moeda = (v) => {
	const [inteiro, centavos] = arred(v).toFixed(2).split('.');
	return `${inteiro.replace(/\B(?=(\d{3})+$)/g, '.')},${centavos}`;
};

/**
 * Texto do total dos tributos para as observações da NF-e ('' = não sai).
 * d: { empresa, consumidorFinal, totalNota, tributos, usouIbpt, pis, cofins }
 */
function observacao(d) {
	const e = d.empresa || {};
	if (letra(e.IMPRIMIR_IBPT_ZERADO) === 'S') return 'Valor aproximado total dos tributos R$ 0,00';
	if (!(num(d.tributos) > 0)) return '';
	const mostra = letra(e.IMPRIMIR_IBPT_CONSUMIDOR_FINAL) !== 'S' || letra(d.consumidorFinal) === 'S';
	const percentual = num(d.totalNota) > 0 ? (100 * num(d.tributos)) / num(d.totalNota) : 0;
	const valor = mostra ? `Valor aproximado total dos tributos R$${moeda(d.tributos)} (${moeda(percentual)}%)` : '';
	if (d.usouIbpt) return valor && `${valor} Fonte IBPT.`;
	return [valor, `Total PIS R$${moeda(d.pis)}`, `Total COFINS R$${moeda(d.cofins)}`].filter(Boolean).join(' ');
}

module.exports = { chave, codigos, indexar, truncado, doItem, observacao, ehVenda };
