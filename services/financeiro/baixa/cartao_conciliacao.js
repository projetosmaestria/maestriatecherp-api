const b = require('./banco');
const conta = require('./conta');

/*
 * Conciliação (baixa) e estorno de um cartão recebido pela tela Cartões recebidos > Conciliação (SAX desktop:
 * ConciliaCartao.pas btnEfetuarClick e Cartoes.pas ppEstornarClick), com as mesmas gravações do desktop:
 *
 *   conciliar: 1. mv_conta: crédito do valor bruto na conta do cartão, já conciliado na data escolhida (DATA_MVTO = hoje,
 *                 como o Lanca_Conta do desktop), com o plano financeiro e o centro de custo da tela ou os do título original;
 *              2. ct_mvto: SALDO_SISTEMA e SALDO_CONCILIADO + bruto;
 *              3. taxa (bruto − líquido > 0): ct_pagar já pago e conciliado (GerarPagamento + BaixarPagamento): débito em
 *                 mv_conta, saldos e contas_mvtos ('P', COD_BAIXA próprio);
 *              4. cartao_mvtos: BAIXADO, VALOR_LIQ, JUROS (o percentual), MVTO_DIN (o crédito) e MVTO_JUR (o ct_pagar da taxa);
 *              5. comissão liberada pelo cartão quando o parâmetro é P + ACC (TComissaoUtils.liberarComissaoPeloCartao).
 *   estornar:  desfaz o crédito e a taxa (lançamentos, saldos pelo valor lançado, contas_mvtos e o ct_pagar), volta o
 *              cartão para aberto (BAIXADO = 'N', MVTO_DIN = MVTO_JUR = 0) e bloqueia a comissão ainda não paga.
 *
 * Quem chama trava e confere o recebível (FOR UPDATE, em aberto/baixado, sem antecipação) e roda tudo numa transação
 * dentro de b.comTravaCodBaixa (o COD_BAIXA da taxa). Os logs do desktop voltam em `logs` para gravar depois do commit.
 */

// O index do serviço de baixa carrega o caixa, a alçada e o rateio: lido só na hora de gravar a taxa
const servicoBaixa = () => require('./index');

/** Parâmetros da comissão: libera/bloqueia pelo cartão só com TIPO_PGTO_COMIS = P e LIBER_COMIS = ACC. */
async function comissaoPeloCartao(t) {
	const [p] = await b.consultar(`SELECT TIPO_PGTO_COMIS AS tipo, LIBER_COMIS AS liberacao FROM ${b.PRI()}.parametros LIMIT 1`, {}, t);
	return !!p && String(p.tipo || '').trim() === 'P' && String(p.liberacao || '').trim() === 'ACC';
}

/**
 * Concilia um recebível já travado e conferido.
 *   rec: { codigo, conta, bruto, historico }
 *   o:   { data, plano, centro, percentual, liquido, taxa, pagamentoTaxa: { fornecedor, plano, centro, tipoPagamento, filial },
 *          comissao, origem: { titulo, plano, centro } | null }
 * Devolve { mv_conta, ct_pagar }.
 */
async function conciliar(t, logs, rec, o) {
	const mvConta = await conta.lancar(t, {
		conta: rec.conta, tipo: 'C', valor: rec.bruto, historico: rec.historico, plano: o.plano, centro: o.centro, data: b.agora().data, conciliacao: o.data,
	});
	let ctPagar = 0;
	if (b.r2(o.taxa) > 0) {
		const p = o.pagamentoTaxa;
		ctPagar = await servicoBaixa().gerarPagamentoBaixado(t, logs, {
			data: o.data, centro: p.centro, valor: b.r2(o.taxa), plano: p.plano, filial: p.filial, fornecedor: p.fornecedor,
			conta: rec.conta, tipoPagamento: p.tipoPagamento, documento: String(rec.codigo), historico: rec.historico,
		});
	}
	await b.executar(`UPDATE ${b.FIN()}.cartao_mvtos SET BAIXADO = 'S', VALOR_LIQ = :liquido, JUROS = :percentual, MVTO_DIN = :din, MVTO_JUR = :jur
		WHERE CODIGO = :codigo`, { liquido: b.r2(o.liquido), percentual: b.r2(o.percentual), din: mvConta, jur: ctPagar, codigo: rec.codigo }, t);
	const origem = o.origem ? `; Título Original: ${o.origem.titulo} / Plano: ${o.origem.plano} / Centro Custo: ${o.origem.centro}` : '';
	logs.push(['1', `BAIXA DE CARTÃO RECEBIDO - Código: ${rec.codigo}; Data da conciliação.: ${b.dataBr(o.data)}; Valor: ${b.moeda(rec.bruto)}${origem}`]);
	if (o.comissao) {
		await b.executar(`UPDATE ${b.PRI()}.comis_pgto SET LIBERADO = 'S', DATA_LIB = :data WHERE CARTAO_MVTOS_ID = :codigo`, { data: o.data, codigo: rec.codigo }, t);
	}
	return { mv_conta: mvConta, ct_pagar: ctPagar };
}

/**
 * Estorna a conciliação de um recebível já travado e conferido (baixado, sem antecipação).
 *   rec: { codigo, bruto, din (MVTO_DIN), jur (MVTO_JUR) }
 * Os saldos voltam pelo valor de cada lançamento (o desktop usava o bruto e a taxa recalculada da grid).
 */
async function estornar(t, logs, rec, { comissao = false } = {}) {
	if (Number(rec.din) > 0) await conta.excluir(t, rec.din);
	if (Number(rec.jur) > 0) await servicoBaixa().excluirPagamentoGerado(t, rec.jur);
	logs.push(['3', `EXCLUSÃO DO PAGAMENTO DE JUROS REFERENTE AO ESTORNO DO CARTAO - Código: ${rec.codigo}; Valor: ${b.moeda(rec.bruto)}`]);
	await b.executar(`UPDATE ${b.FIN()}.cartao_mvtos SET BAIXADO = 'N', MVTO_DIN = 0, MVTO_JUR = 0 WHERE CODIGO = :codigo`, { codigo: rec.codigo }, t);
	logs.push(['5', `ESTORNO DA BAIXA DO CARTÃO - Código: ${rec.codigo}; Valor: ${b.moeda(rec.bruto)}`]);
	if (comissao) {
		await b.executar(`UPDATE ${b.PRI()}.comis_pgto SET LIBERADO = 'N', DATA_LIB = '0000-00-00' WHERE CARTAO_MVTOS_ID = :codigo AND COMIS_PAGA = 0`,
			{ codigo: rec.codigo }, t);
	}
}

module.exports = { comissaoPeloCartao, conciliar, estornar };
