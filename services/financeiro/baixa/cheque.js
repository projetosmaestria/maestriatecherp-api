const b = require('./banco');

/*
 * Cheques recebidos na baixa de títulos a receber, como o SAX desktop (BAIXAR_RECEBER.pas, btnBaixarClick e
 * GravarRelContasCheques; tela de entrada EntrCheques.pas):
 *   cheques         um registro por cheque: com o caixa aberto fica "bloqueado no caixa" (SITUACAO = 'X', COD_CAIXA e
 *                   CONTA_ORIGEM = sessão); sem caixa, "em carteira" (SITUACAO = 'C', CONTA_ORIGEM = conta da baixa).
 *                   O depósito, a devolução e a compensação continuam no SAX desktop.
 *   contas_cheques  vínculo de cada título com cada cheque (PAGAR_RECEB = 'R', EMIT_RECEB = 'R', COD_BAIXA).
 * A baixa com cheque não lança na conta: o lançamento nasce no depósito do cheque.
 */

const SITUACOES = { C: 'Em carteira', X: 'Bloqueado no caixa', D: 'Depositado', P: 'Pago/compensado', T: 'Repassado', S: 'Substituído' };

/** Confere e normaliza a lista de cheques do pedido. Devolve { cheques, erros }. */
function normalizar(lista) {
	const erros = [];
	const cheques = (Array.isArray(lista) ? lista : []).map((c, i) => {
		const n = i + 1;
		const x = {
			banco: String(c.banco ?? '').trim().slice(0, 5), agencia: String(c.agencia ?? '').trim().slice(0, 10), conta: String(c.conta ?? '').trim().slice(0, 20),
			numero: String(c.numero ?? '').trim().slice(0, 20), valor: b.r2(c.valor), juros: b.r2(c.juros), vencimento: b.dataValida(c.vencimento),
			emitente: String(c.emitente ?? '').trim().slice(0, 100), filial_deposito: Number(c.filial_deposito) || 0,
		};
		const faltam = [['banco', 'banco'], ['agencia', 'agência'], ['conta', 'conta'], ['numero', 'número'], ['emitente', 'emitente']].filter(([k]) => !x[k]).map(([, r]) => r);
		if (!x.vencimento) faltam.push('vencimento');
		if (!(x.valor > 0)) faltam.push('valor');
		if (faltam.length) erros.push(`Cheque ${n}: informe ${faltam.join(', ')}.`);
		if (x.juros < 0) erros.push(`Cheque ${n}: juros inválidos.`);
		return x;
	});
	const chave = (c) => `${c.banco}|${c.agencia}|${c.conta}|${c.numero}`.toLowerCase();
	const repetidos = cheques.map(chave).filter((k, i, l) => k !== '|||' && l.indexOf(k) !== i);
	if (repetidos.length) erros.push('O mesmo cheque (banco, agência, conta e número) foi informado duas vezes.');
	return { cheques, erros };
}

/** Cheques já cadastrados com a mesma agência, conta e número (Edit4Exit do EntrCheques.pas). */
async function jaCadastrados(t, cheques) {
	const achados = [];
	for (const c of cheques) {
		const linhas = await b.consultar(`SELECT CODIGO AS codigo, TRIM(BANCO) AS banco, TRIM(AGENCIA) AS agencia, TRIM(CONTA) AS conta, TRIM(NUM_CHEQUE) AS numero,
			VALOR AS valor, DATE_FORMAT(VENCIMENTO, '%Y-%m-%d') AS vencimento, SITUACAO AS situacao
			FROM ${b.FIN()}.cheques WHERE TRIM(AGENCIA) = :agencia AND TRIM(CONTA) = :conta AND TRIM(NUM_CHEQUE) = :numero`,
		{ agencia: c.agencia, conta: c.conta, numero: c.numero }, t);
		achados.push(...linhas);
	}
	return achados;
}

/** INSERT do cheque recebido (campos e textos como o desktop). Devolve o CODIGO. */
async function inserir(t, c, { cliente, sessao = 0, conta = 0, data, historico }) {
	const noCaixa = Number(sessao) > 0;
	return b.inserir(`INSERT INTO ${b.FIN()}.cheques (CONTA_ORIGEM, CONTA_DESTINO, CLIENTE, NUM_CHEQUE, BANCO, AGENCIA, CONTA, VALOR, JUROS, VENCIMENTO,
			EMITENTE, HISTORICO, SITUACAO, COD_CAIXA, ALINEA, DATA_CADASTRO, FORNEC_PAGO, CONTA_DEPOSITO, CONTA_DESCONTO, FILIAL_DEPOSITO)
		VALUES (:origem, 0, :cliente, :numero, :banco, :agencia, :conta, :valor, :juros, :vencimento, :emitente, :historico, :situacao, :caixa, 0, :data, 0, 0, 0, :filial)`, {
		origem: noCaixa ? Number(sessao) : Number(conta) || 0, cliente: Number(cliente) || 0, numero: c.numero, banco: c.banco, agencia: c.agencia, conta: c.conta,
		valor: c.valor, juros: c.juros, vencimento: c.vencimento, emitente: c.emitente, historico: String(historico || '').slice(0, 1000),
		situacao: noCaixa ? 'X' : 'C', caixa: noCaixa ? Number(sessao) : 0, data: b.dataValida(data) || b.agora().data, filial: c.filial_deposito || 0,
	}, t);
}

/** GravarRelContasCheques: vínculo do título com o cheque recebido. */
async function vincular(t, { titulo, cheque, codBaixa }) {
	return b.inserir(`INSERT INTO ${b.FIN()}.contas_cheques (CT_PAGAR_RECEB, CHEQ_EMIT_RECEB, PAGAR_RECEB, EMIT_RECEB, COD_BAIXA)
		VALUES (:titulo, :cheque, 'R', 'R', :codBaixa)`, { titulo: Number(titulo) || 0, cheque: Number(cheque) || 0, codBaixa: Number(codBaixa) || 0 }, t);
}

/** Cheques recebidos (vínculos e cheques) dos títulos a receber. */
async function vinculos(t, titulos) {
	const lista = [...new Set((titulos || []).map(Number).filter((n) => n > 0))];
	if (!lista.length) return [];
	return b.consultar(`SELECT CC.CODIGO AS id, CC.CT_PAGAR_RECEB AS titulo, CC.CHEQ_EMIT_RECEB AS cheque, CC.COD_BAIXA AS cod_baixa,
		CH.SITUACAO AS situacao, CH.VALOR AS valor, TRIM(CH.NUM_CHEQUE) AS numero, DATE_FORMAT(CH.VENCIMENTO, '%Y-%m-%d') AS vencimento, IFNULL(CH.CHAVE_MVTO, 0) AS deposito
		FROM ${b.FIN()}.contas_cheques CC LEFT JOIN ${b.FIN()}.cheques CH ON CH.CODIGO = CC.CHEQ_EMIT_RECEB
		WHERE CC.PAGAR_RECEB = 'R' AND CC.EMIT_RECEB = 'R' AND CC.CT_PAGAR_RECEB IN (:lista)`, { lista }, t);
}

/** Exclui os vínculos e os cheques recebidos (estorno da baixa, como o popEstornarBaixaClick do desktop). */
async function excluir(t, { vinculosIds = [], cheques = [] }) {
	const ids = [...new Set(vinculosIds.map(Number).filter((n) => n > 0))];
	if (ids.length) await b.executar(`DELETE FROM ${b.FIN()}.contas_cheques WHERE CODIGO IN (:ids)`, { ids }, t);
	const chq = [...new Set(cheques.map(Number).filter((n) => n > 0))];
	if (chq.length) await b.executar(`DELETE FROM ${b.FIN()}.cheques WHERE CODIGO IN (:chq)`, { chq }, t);
}

module.exports = { SITUACOES, normalizar, jaCadastrados, inserir, vincular, vinculos, excluir };
