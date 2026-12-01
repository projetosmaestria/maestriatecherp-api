const b = require('./banco');
const conta = require('./conta');
const titulo = require('./titulo');

/*
 * Baixa da fatura do cartão corporativo (Financeiro > Cartões corporativos), dentro do serviço único de baixa:
 *   pagarFatura()     paga o título da fatura na conta: total, ou parcial — o título pago fica com o valor pago e o
 *                     restante vira um título novo (dividirParcial, com o rateio dividido), que a rotina da fatura liga à
 *                     fatura seguinte como "saldo anterior". Pagamento antes do vencimento é aceito (antecipado).
 *   estornarFatura()  estorna o pagamento (estornar do serviço) e, se foi parcial, junta o restante de volta no título.
 *   conferirAvulsa()  trava da baixa avulsa: título de compra, parcela, encargo ou saldo de um cartão corporativo só é
 *                     pago pela fatura (409). Usada pela baixa da tela, pela conciliação do extrato e pelo retorno de
 *                     remessa. O SAX desktop não tem a trava (aviso documentado no post da tela).
 * Use dentro de comTravaCodBaixa e da transação de quem chama (a rotina da fatura acerta as tabelas cartao_*).
 */

const TIPOS_ITEM = { compra: 'compra', parcela: 'parcela de compra', encargo: 'encargo', tarifa: 'tarifa', saldo: 'saldo anterior' };

/** Títulos a pagar que são itens de fatura de cartão corporativo (banco sem as tabelas: nenhum). */
async function itensDeCartao(t, codigos) {
	const lista = [...new Set((codigos || []).map(Number).filter((c) => c > 0))];
	if (!lista.length) return [];
	return b.consultar(`SELECT i.TITULO_ID AS titulo, i.TIPO AS tipo, f.COMPETENCIA AS competencia, TRIM(c.DESCRICAO) AS cartao
		FROM ${b.FIN()}.cartao_fatura_item i JOIN ${b.FIN()}.cartao_fatura f ON f.ID = i.FATURA_ID JOIN ${b.FIN()}.cartao_corporativo c ON c.ID = f.CARTAO_ID
		WHERE i.TITULO_ID IN (:lista)`, { lista }, t) // baixas-somente-leitura
		.catch((erro) => { if (/doesn't exist/i.test(erro.message)) return []; throw erro; });
}

async function conferirAvulsa(tipo, codigos, t) {
	if (tipo !== 'P') return;
	const itens = await itensDeCartao(t, codigos);
	if (!itens.length) return;
	const erros = itens.map((i) => `O título a pagar ${i.titulo} é ${TIPOS_ITEM[i.tipo] || 'item'} do cartão corporativo ${i.cartao} (fatura ${String(i.competencia).slice(5, 7)}/${String(i.competencia).slice(0, 4)}): ele é pago pela fatura, em Financeiro > Cartões corporativos > Faturas.`);
	throw new b.ErroBaixa(409, erros.join(' '), { erros, cartao: itens.map((i) => i.titulo) });
}

/**
 * Paga o título da fatura. pedido: { titulo, conta, data, valor, historico, vencimentoRestante (fatura seguinte) }.
 * Devolve { cod_baixa, lancamento, parcial: null | { novo, restante, vencimento, valor_original }, antes, depois }.
 */
async function pagarFatura(t, { titulo: codigo, conta: contaId, data, valor, historico, vencimentoRestante }) {
	const alcada = require('../alcada/motor');
	const erros = [];
	const dia = b.dataValida(data);
	if (!dia) erros.push('Informe a data do pagamento.');
	const pago = b.r2(valor);
	if (!(pago > 0)) erros.push('Informe o valor pago (maior que zero).');
	const c = Number(contaId) > 0 ? await conta.dados(t, contaId) : null;
	if (!c) erros.push('Escolha a conta movimento do pagamento.');
	else if (c.tipo === 'C') erros.push(`A conta ${c.nome} é um caixa: escolha uma conta bancária para pagar a fatura.`);
	if (erros.length) throw new b.ErroBaixa(422, erros.join(' '), { erros });

	const tit = await titulo.ler(t, 'P', codigo, { travar: true });
	if (!tit) throw new b.ErroBaixa(404, `Título da fatura ${codigo} não encontrado.`);
	if (tit.baixado) throw new b.ErroBaixa(409, `O título da fatura (${tit.codigo}) já está pago${tit.data_pagamento ? ` em ${b.dataBr(tit.data_pagamento)}` : ''}. Estorne o pagamento antes de pagar de novo.`);
	if (Number(tit.agrup_destino) > 0) throw new b.ErroBaixa(409, `O título da fatura (${tit.codigo}) foi agrupado de novo e não é pago diretamente.`);
	const bloqueio = await alcada.bloqueioDoTitulo(tit.codigo, t);
	if (bloqueio) throw new b.ErroBaixa(409, bloqueio.mensagem, { erros: [bloqueio.mensagem] });
	const devido = b.r2((Number(tit.valor) || 0) - (Number(tit.desconto) || 0) + (Number(tit.juros) || 0) + (Number(tit.multa) || 0));
	if (pago > devido + 0.004) throw new b.ErroBaixa(422, `O valor pago (R$ ${b.moeda(pago)}) é maior que o da fatura (R$ ${b.moeda(devido)}). Lance a diferença como encargo na fatura antes de pagar.`);

	const antes = { data_pagamento: tit.data_pagamento, valor_pago: b.r2(tit.valor_pago), valor: b.r2(tit.valor) };
	let parcial = null;
	if (pago < devido - 0.004) {
		parcial = await titulo.dividirParcial(t, 'P', tit, { pago, vencimentoRestante, cartao: true });
	}
	const codBaixa = await b.proximoCodigoBaixa(t);
	const texto = historico || `Pagamento da fatura do cartao - Documento: ${tit.documento || tit.codigo}; Valor: ${b.moeda(pago)}`;
	const lancamento = await conta.lancar(t, {
		conta: c.codigo, tipo: 'D', valor: pago, plano: tit.plano, centro: tit.centro, data: dia, historico: texto,
		extras: { COMPETENCIA: b.competencia(dia) },
	});
	await titulo.vincularConta(t, { tipo: 'P', titulo: tit.codigo, lancamento, codBaixa, rateio: pago });
	await titulo.gravarBaixa(t, 'P', tit.codigo, { data: dia, valorPago: pago });
	return {
		cod_baixa: codBaixa, lancamento, conta: { codigo: c.codigo, nome: c.nome }, parcial, antes,
		depois: { data_pagamento: dia, valor_pago: pago, valor: parcial ? parcial.valor_original : antes.valor },
		antecipado: !!tit.vencimento && dia < tit.vencimento,
	};
}

/**
 * Estorna o pagamento da fatura. `restante`: título do saldo levado (quando o pagamento foi parcial), que precisa estar
 * em aberto e fora de fatura fechada. Devolve { estorno, juntou }.
 */
async function estornarFatura(t, { titulo: codigo, restante }) {
	const baixa = require('./index');
	const estorno = await baixa.estornar({ tipo: 'P', codigo }, { transaction: t });
	const juntou = Number(restante) > 0 ? await titulo.juntarParcial(t, codigo, restante) : null;
	return { estorno, juntou };
}

module.exports = { conferirAvulsa, itensDeCartao, pagarFatura, estornarFatura };
