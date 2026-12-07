const b = require('../baixa/banco');
const conta = require('../baixa/conta');
const titulo = require('../baixa/titulo');
const recebiveisBaixa = require('../baixa/cartao_antecipacao');
const { comissaoPeloCartao } = require('../baixa/cartao_conciliacao');
const { recusar, lerTravada, exigirSituacao } = require('./gravacao');
const regras = require('./regras');

/*
 * Efetuar e estornar a antecipação de cartões (CadAntecipaCartao.pas btnEfetuarClick e btnEstornarClick), com as
 * gravações do desktop pela rotina única de baixa (services/financeiro/baixa/):
 *
 *   efetuar:  1. pagamentos já baixados e conciliados na conta (GerarPagamento + BaixarPagamento): com os juros
 *               desmembrados, um dos juros de antecipação (VALOR_DESMEMBRAMENTO) e outro das taxas do cartão
 *               (VALOR_JUROS); senão, um só com TOTAL_JUROS (regras.pagamentos);
 *             2. crédito do valor bruto (TOTAL_GERAL) na conta, já conciliado, com o plano do dinheiro (Lanca_Conta);
 *             3. antec_cartao SITUACAO 'B', DATA_EFETIVACAO = hoje, MVTO_DIN / MVTO_TAR / MVTO_DESMEMBRAMENTO;
 *             4. cartao_mvtos BAIXADO = 'S';
 *             5. comissão liberada pelo cartão quando o parâmetro é P + ACC.
 *   estornar: desfaz o crédito e os pagamentos (lançamentos, saldos, contas_mvtos e ct_pagar), volta a antecipação para
 *             aberta, os recebíveis para não conciliados e bloqueia a comissão ainda não paga.
 *
 * Diferenças (*): o crédito e os pagamentos ficam na data da antecipação (o desktop lançava o crédito com a data de hoje);
 * antecipação com data futura não é efetuada; o estorno é recusado se algum lançamento já estiver conciliado com uma
 * linha de extrato bancário (desfaça essa conciliação antes); tudo numa transação, com a trava do COD_BAIXA.
 */

// O index do serviço de baixa carrega o caixa, a alçada e o rateio: lido só na hora de gravar
const servicoBaixa = () => require('../baixa');

const NOME_PAGAMENTO = { tarifa: 'tarifas/juros', desmembramento: 'juros de antecipação' };

/** Efetua uma antecipação em aberto. Devolve { antes, depois, logs }. */
async function efetuar(codigo, acesso = {}, transacao = null) {
	return b.comTravaCodBaixa(() => b.emTransacao(transacao, async (t) => {
		const a = await lerTravada(t, codigo, acesso);
		exigirSituacao(a, 'A', 'efetuar');
		const hoje = b.agora().data;
		if (!a.antecipacao) recusar(422, 'A antecipação está sem data: altere e informe a data da antecipação.');
		if (a.antecipacao > hoje) recusar(422, `A antecipação é de ${regras.dataBr(a.antecipacao)}: só pode ser efetuada a partir dessa data.`);
		if (!a.recebiveis.length) recusar(422, 'A antecipação não tem recebíveis: altere e escolha os recebíveis.');
		await b.consultar(`SELECT CODIGO FROM ${b.FIN()}.cartao_mvtos WHERE COD_ANTECIPACAO = :codigo FOR UPDATE`, { codigo: a.codigo }, t);
		const baixados = a.recebiveis.filter((r) => r.conciliado);
		if (baixados.length) recusar(409, `Recebíveis já conciliados: ${baixados.map((r) => r.codigo).join(', ')}.`);

		const logs = [];
		const gerados = { tarifa: 0, desmembramento: 0 };
		for (const p of regras.pagamentos(a)) {
			gerados[p.qual] = await servicoBaixa().gerarPagamentoBaixado(t, logs, {
				data: a.antecipacao, dataLancamento: a.antecipacao, centro: a.centro, valor: p.valor, plano: p.plano, filial: p.filial,
				fornecedor: p.fornecedor, conta: a.conta, tipoPagamento: p.tipoPagamento, documento: String(a.codigo), historico: a.historico,
				historicoLancamento: `Pagamento de ${NOME_PAGAMENTO[p.qual]} da antecipação de cartões ${a.codigo}`,
			});
		}
		const din = await conta.lancar(t, {
			conta: a.conta, tipo: 'C', valor: a.bruto, historico: a.historico.slice(0, 250), plano: a.plano_dinheiro, centro: a.centro,
			data: a.antecipacao, conciliacao: a.antecipacao,
		});
		await b.executar(`UPDATE ${b.FIN()}.antec_cartao SET SITUACAO = 'B', DATA_EFETIVACAO = :hoje, MVTO_DIN = :din, MVTO_TAR = :tar, MVTO_DESMEMBRAMENTO = :des
			WHERE CODIGO = :codigo`, { hoje, din, tar: gerados.tarifa, des: gerados.desmembramento, codigo: a.codigo }, t);
		await recebiveisBaixa.marcarBaixados(t, a.codigo, true);
		logs.push(['5', `ANTECIPAÇÃO DE CARTÕES - Código: ${a.codigo}; Valor: ${b.moeda(a.bruto)}`]);
		if (await comissaoPeloCartao(t)) await recebiveisBaixa.liberarComissao(t, a.recebiveis.map((r) => r.codigo), a.cadastro || hoje);
		const depois = await lerTravada(t, a.codigo, {});
		return { antes: a, depois, logs };
	}));
}

/** Lançamentos de conta da antecipação efetuada: o crédito e os débitos dos pagamentos gerados. */
async function lancamentosDe(t, a) {
	const ids = a.mvto_din ? [a.mvto_din] : [];
	for (const pagar of [a.mvto_tar, a.mvto_desmembramento].filter(Boolean)) {
		for (const v of await titulo.vinculosConta(t, 'P', pagar)) ids.push(Number(v.lancamento));
	}
	return ids.filter(Boolean);
}

/** Linhas de extrato bancário já conciliadas com algum dos lançamentos (MV_CONTA_ID pode ter vários: "1; 2"). */
async function conciliadosNoExtrato(t, ids) {
	if (!ids.length) return [];
	const cond = ids.map((id, i) => `MV_CONTA_ID = :s${i} OR CONCAT(';', REPLACE(REPLACE(MV_CONTA_ID, ' ', ''), ',', ';'), ';') LIKE :l${i}`).join(' OR ');
	const repl = {};
	ids.forEach((id, i) => { repl[`s${i}`] = String(id); repl[`l${i}`] = `%;${id};%`; });
	const linhas = await b.consultar(`SELECT CODIGO AS codigo FROM ${b.PUB()}.cad_extratobanco_linhas WHERE CONCILIADO = 'S' AND (${cond})`, repl, t)
		.catch((erro) => { if (/doesn't exist/i.test(erro.message)) return []; throw erro; });
	return linhas.map((l) => Number(l.codigo));
}

/** Estorna uma antecipação efetuada. Devolve { antes, depois, logs }. */
async function estornar(codigo, acesso = {}, transacao = null) {
	return b.emTransacao(transacao, async (t) => {
		const a = await lerTravada(t, codigo, acesso);
		exigirSituacao(a, 'B', 'estornar');
		const extrato = await conciliadosNoExtrato(t, await lancamentosDe(t, a));
		if (extrato.length) {
			recusar(409, `Os lançamentos desta antecipação já foram conciliados com o extrato bancário (linha ${extrato.join(', ')}). Desfaça essa conciliação antes de estornar.`);
		}
		const logs = [];
		if (a.mvto_din) await conta.excluir(t, a.mvto_din);
		for (const pagar of [a.mvto_tar, a.mvto_desmembramento].filter(Boolean)) {
			await servicoBaixa().excluirPagamentoGerado(t, pagar);
			logs.push(['3', `EXCLUSÃO DO PAGAMENTO DE JUROS REFERENTE AO ESTORNO DA ANTECIPAÇÃO - Código: ${a.codigo}; Pagamento: ${pagar}`]);
		}
		await b.executar(`UPDATE ${b.FIN()}.antec_cartao SET SITUACAO = 'A', DATA_EFETIVACAO = '0000-00-00', MVTO_DIN = 0, MVTO_TAR = 0, MVTO_DESMEMBRAMENTO = 0
			WHERE CODIGO = :codigo`, { codigo: a.codigo }, t);
		await recebiveisBaixa.marcarBaixados(t, a.codigo, false);
		logs.push(['5', `ESTORNO DA ANTECIPAÇÃO DE CARTÕES - Código: ${a.codigo}; Valor em dinheiro: ${b.moeda(a.bruto)}; Data de cadastro: ${regras.dataBr(a.cadastro)}; Data de efetivação: ${regras.dataBr(a.efetivacao)}`]);
		if (a.recebiveis.length && await comissaoPeloCartao(t)) await recebiveisBaixa.bloquearComissao(t, a.recebiveis.map((r) => r.codigo));
		const depois = await lerTravada(t, a.codigo, {});
		return { antes: a, depois, logs };
	});
}

module.exports = { efetuar, estornar, _interno: { lancamentosDe, conciliadosNoExtrato } };
