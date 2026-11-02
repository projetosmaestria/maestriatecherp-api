const b = require('./banco');

/*
 * Comissão na baixa e no estorno de títulos a receber, como o SAX desktop (BAIXAR_RECEBER.pas, baixa total sem cheque;
 * u_consultaReceber.pas, popEstornarBaixaClick). Parâmetros do sistema (principal.parametros):
 *   TIPO_PGTO_COMIS  P = comissão por parcela (comis_pgto por título, COD_REC) | F = por faturamento (todas as parcelas da nota)
 *   LIBER_COMIS      AP = libera ao pagar | AC = ao compensar (cheque conciliado) | AF = ao faturar | ACC = pelo cartão (conciliadora)
 *
 * Baixa (a do SAX Web é sempre total, em dinheiro ou Pix, então "compensado" vale na hora):
 *   P + AP/AC  libera a comissão do título (LIBERADO = 'S', TIPO_LIB = 'A', DATA_LIB = hoje); com AC, libera também as dos
 *              títulos baixados com o cheque que este título substituiu (cheques.RECEB_SUBST);
 *   F + AP/AC  quando não sobra parcela em aberto da nota (e, com AC, nenhum cheque das parcelas sem compensar), libera
 *              toda a comissão da nota.
 * Estorno: AP/AC bloqueiam de novo a comissão ainda não paga (LIBERADO = 'N', COMIS_PAGA <= 0): P pelo título (e, com AC,
 *   os títulos do cheque substituído), F pela nota do título. O desktop, no estorno por faturamento, usa AGRUP_ORIGEM no
 *   lugar da nota (o que não bloqueia nada); aqui vale a nota do título.
 * AF e ACC não mudam nada aqui (AF já libera no faturamento; ACC é tratado pela conciliadora de cartões).
 * Títulos gerados por agrupamento não chegam aqui: a baixa e o estorno deles ficam no desktop (index.js).
 */

async function parametros(t) {
	const [p] = await b.consultar(`SELECT TIPO_PGTO_COMIS AS tipo, LIBER_COMIS AS liberacao FROM ${b.PRI()}.parametros LIMIT 1`, {}, t);
	return { tipo: String((p && p.tipo) || '').trim().toUpperCase(), liberacao: String((p && p.liberacao) || '').trim().toUpperCase() };
}

/** Libera a comissão do título que acabou de ser baixado (na transação da baixa). Devolve o que foi feito. */
async function liberarNaBaixa(t, titulo) {
	const p = await parametros(t);
	if (!['AP', 'AC'].includes(p.liberacao)) return { feito: false, motivo: p.liberacao || 'sem parâmetro' };
	const dia = b.agora().data;
	const nota = Number(titulo.chave_mvto) || 0;
	if (p.tipo === 'P') {
		await b.executar(`UPDATE ${b.PRI()}.comis_pgto SET LIBERADO = 'S', TIPO_LIB = 'A', DATA_LIB = :dia WHERE COD_NF = :nota AND COD_REC = :codigo`,
			{ dia, nota, codigo: Number(titulo.codigo) }, t);
		if (p.liberacao === 'AC') {
			await b.executar(`UPDATE ${b.PRI()}.comis_pgto SET LIBERADO = 'S', TIPO_LIB = 'A', DATA_LIB = :dia
				WHERE COD_REC IN (SELECT CC.CT_PAGAR_RECEB FROM ${b.FIN()}.contas_cheques CC JOIN ${b.FIN()}.ct_receb R ON R.CODIGO = CC.CT_PAGAR_RECEB
				                   WHERE R.CHAVE_MVTO > 0 AND IFNULL(R.AGRUP_ORIGEM, 0) = 0 AND CC.PAGAR_RECEB = 'R' AND CC.EMIT_RECEB = 'R'
				                     AND CC.CHEQ_EMIT_RECEB IN (SELECT CODIGO FROM ${b.FIN()}.cheques WHERE RECEB_SUBST = :codigo))`, { dia, codigo: Number(titulo.codigo) }, t);
		}
		return { feito: true, tipo: 'P' };
	}
	if (p.tipo === 'F' && nota > 0) {
		const [pendente] = await b.consultar(`SELECT COUNT(*) AS qtd FROM ${b.FIN()}.ct_receb WHERE IFNULL(VALOR_PAGO, 0) <= 0 AND IFNULL(AGRUP_ORIGEM, 0) = 0
			AND CHAVE_MVTO = :nota AND CODIGO <> :codigo`, { nota, codigo: Number(titulo.codigo) }, t);
		if (Number(pendente && pendente.qtd) > 0) return { feito: false, motivo: 'nota com parcelas em aberto' };
		if (p.liberacao === 'AC') {
			const [cheque] = await b.consultar(`SELECT COUNT(*) AS qtd FROM ${b.FIN()}.contas_cheques CC
				LEFT JOIN ${b.FIN()}.cheques CR ON CR.CODIGO = CC.CHEQ_EMIT_RECEB LEFT JOIN ${b.FIN()}.mv_conta MC ON MC.CODIGO = CR.CHAVE_MVTO
				WHERE (MC.CONCILIADO IS NULL OR MC.CONCILIADO <> 'S') AND CC.PAGAR_RECEB = 'R' AND CC.EMIT_RECEB = 'R'
				  AND CC.CT_PAGAR_RECEB IN (SELECT CODIGO FROM ${b.FIN()}.ct_receb WHERE IFNULL(AGRUP_ORIGEM, 0) = 0 AND CHAVE_MVTO = :nota)`, { nota }, t);
			if (Number(cheque && cheque.qtd) > 0) return { feito: false, motivo: 'cheques da nota sem compensar' };
		}
		await b.executar(`UPDATE ${b.PRI()}.comis_pgto SET LIBERADO = 'S', TIPO_LIB = 'A', DATA_LIB = :dia WHERE COD_NF = :nota`, { dia, nota }, t);
		return { feito: true, tipo: 'F' };
	}
	return { feito: false, motivo: 'sem comissão a liberar' };
}

/** Bloqueia a comissão ainda não paga do título cuja baixa foi estornada (na transação do estorno). */
async function bloquearNoEstorno(t, titulo) {
	const p = await parametros(t);
	if (!['AP', 'AC'].includes(p.liberacao)) return { feito: false, motivo: p.liberacao || 'sem parâmetro' };
	const nota = Number(titulo.chave_mvto) || 0;
	if (p.tipo === 'P') {
		await b.executar(`UPDATE ${b.PRI()}.comis_pgto SET LIBERADO = 'N' WHERE COMIS_PAGA <= 0 AND COD_REC = :codigo`, { codigo: Number(titulo.codigo) }, t);
		if (p.liberacao === 'AC') {
			await b.executar(`UPDATE ${b.PRI()}.comis_pgto SET LIBERADO = 'N'
				WHERE COMIS_PAGA <= 0 AND COD_REC IN (SELECT CC.CT_PAGAR_RECEB FROM ${b.FIN()}.contas_cheques CC JOIN ${b.FIN()}.ct_receb R ON R.CODIGO = CC.CT_PAGAR_RECEB
				                   WHERE R.CHAVE_MVTO > 0 AND IFNULL(R.AGRUP_ORIGEM, 0) = 0 AND CC.PAGAR_RECEB = 'R' AND CC.EMIT_RECEB = 'R'
				                     AND CC.CHEQ_EMIT_RECEB IN (SELECT CODIGO FROM ${b.FIN()}.cheques WHERE RECEB_SUBST = :codigo))`, { codigo: Number(titulo.codigo) }, t);
		}
		return { feito: true, tipo: 'P' };
	}
	if (p.tipo === 'F' && nota > 0) {
		await b.executar(`UPDATE ${b.PRI()}.comis_pgto SET LIBERADO = 'N' WHERE COMIS_PAGA <= 0 AND COD_NF = :nota`, { nota }, t);
		return { feito: true, tipo: 'F' };
	}
	return { feito: false, motivo: 'sem comissão a bloquear' };
}

module.exports = { parametros, liberarNaBaixa, bloquearNoEstorno };
