const b = require('./banco');

/*
 * Comissão na baixa e no estorno de títulos a receber, como o SAX desktop (BAIXAR_RECEBER.pas, baixa total sem cheque;
 * u_consultaReceber.pas, popEstornarBaixaClick). Parâmetros do sistema (principal.parametros):
 *   TIPO_PGTO_COMIS  P = comissão por parcela (comis_pgto por título, COD_REC) | F = por faturamento (todas as parcelas da nota)
 *   LIBER_COMIS      AP = libera ao pagar | AC = ao compensar (cheque conciliado) | AF = ao faturar | ACC = pelo cartão (conciliadora)
 *                    | M = manual. Com F, o desktop grava a opção "Manual" como ACC (o combo de F tem 4 itens e grava a posição):
 *                    ACC + F é manual e nada aqui libera nem bloqueia (utils/parametros_catalogo.js, assunto Comissões).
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

/** Libera a comissão do título que acabou de ser baixado (na transação da baixa; `comCheque`: a baixa teve cheque). Devolve o que foi feito. */
async function liberarNaBaixa(t, titulo, { comCheque = false } = {}) {
	const p = await parametros(t);
	if (!['AP', 'AC'].includes(p.liberacao)) return { feito: false, motivo: p.liberacao || 'sem parâmetro' };
	const dia = b.agora().data;
	const nota = Number(titulo.chave_mvto) || 0;
	// Como o desktop: por parcela com liberação "ao compensar", a baixa com cheque deixa a liberação para a compensação
	if (p.tipo === 'P' && p.liberacao === 'AC' && comCheque) return { feito: false, motivo: 'cheque a compensar' };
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

/*
 * Comissão na conciliação e na desconciliação de um lançamento de conta que é o depósito de cheques recebidos
 * (cheques.CHAVE_MVTO = lançamento), como MOVCONTAS.pas (btnConciliarClick / btnDesconciliarClick):
 *   ACC + P  libera (bloqueia) a comissão pelo cheque (comis_pgto.cheque_id) ou, sem linha por cheque, pelos
 *            recebimentos baixados com o cheque;
 *   AC  + P  libera a comissão dos recebimentos baixados com o cheque quando todos os cheques do recebimento já estão
 *            conciliados (com LIBERAR_COMIS_REPASSE = 'S', cheque repassado também conta como liquidado);
 *   AC  + F  libera a comissão da nota quando todas as parcelas estão pagas e todos os cheques conciliados.
 * Na desconciliação, AC/ACC bloqueiam de novo a comissão ainda não paga (COMIS_PAGA <= 0). Lançamento que não é
 * depósito de cheque não muda nada.
 */
async function chequesDoLancamento(t, mv) {
	return b.consultar(`SELECT CODIGO AS codigo FROM ${b.FIN()}.cheques WHERE CHAVE_MVTO = :mv`, { mv: Number(mv) || 0 }, t);
}

async function recebimentosDosCheques(t, cheques) {
	if (!cheques.length) return [];
	return b.consultar(`SELECT DISTINCT CC.CT_PAGAR_RECEB AS codigo, R.CHAVE_MVTO AS nota FROM ${b.FIN()}.contas_cheques CC
		JOIN ${b.FIN()}.ct_receb R ON R.CODIGO = CC.CT_PAGAR_RECEB
		WHERE CC.PAGAR_RECEB = 'R' AND CC.EMIT_RECEB = 'R' AND CC.CHEQ_EMIT_RECEB IN (:cheques)`, { cheques: cheques.map((c) => c.codigo) }, t);
}

/**
 * dataConciliacao: data em que o depósito foi conciliado. Com "ao compensar o cheque" (ACC) a comissão é liberada nessa
 * data, como o desktop (MOVCONTAS.pas, liberarComissaoPelaConciliacaoDoCheque com a data escolhida); com "ao compensar"
 * (AC) o desktop usa a data de hoje, e aqui também.
 */
async function liberarNaConciliacao(t, mv, dataConciliacao) {
	const p = await parametros(t);
	if (!['AC', 'ACC'].includes(p.liberacao)) return { feito: false, motivo: p.liberacao || 'sem parâmetro' };
	const cheques = await chequesDoLancamento(t, mv);
	if (!cheques.length) return { feito: false, motivo: 'não é depósito de cheque' };
	const hoje = b.agora().data;
	const dia = p.liberacao === 'ACC' ? (b.dataValida(dataConciliacao) || hoje) : hoje;
	const recebs = await recebimentosDosCheques(t, cheques);
	if (p.liberacao === 'ACC') {
		if (p.tipo !== 'P') return { feito: false, motivo: 'ACC por faturamento' };
		const n = await b.executar(`UPDATE ${b.PRI()}.comis_pgto SET LIBERADO = 'S', DATA_LIB = :dia WHERE cheque_id IN (:cheques)`, { dia, cheques: cheques.map((c) => c.codigo) }, t);
		if (!n && recebs.length) await b.executar(`UPDATE ${b.PRI()}.comis_pgto SET LIBERADO = 'S', DATA_LIB = :dia WHERE COD_REC IN (:recebs)`, { dia, recebs: recebs.map((r) => r.codigo) }, t);
		return { feito: true, tipo: 'ACC' };
	}
	const [rep] = await b.consultar(`SELECT LIBERAR_COMIS_REPASSE AS v FROM ${b.PRI()}.parametros LIMIT 1`, {}, t).catch(() => [{}]);
	const repasse = String((rep && rep.v) || '').trim().toUpperCase() === 'S';
	return liberarAoCompensar(t, recebs, { tipo: p.tipo, dia, mv: Number(mv), repasse });
}

/**
 * Liberação "ao compensar" (AC): por parcela, cada recebimento baixado com os cheques cujos cheques já estão todos
 * liquidados (depósito conciliado, o lançamento `mv` que está sendo conciliado ou, com `repasse`, repassado ao
 * fornecedor); por faturamento, a nota sem parcela em aberto e com todos os cheques liquidados.
 */
async function liberarAoCompensar(t, recebs, { tipo, dia, mv = 0, repasse }) {
	// Cheque do recebimento ainda não liquidado: depósito não conciliado (ou repassado, quando o parâmetro não aceita)
	const pendentes = (sqlRecebs) => `SELECT COUNT(*) AS qtd FROM ${b.FIN()}.contas_cheques CC
		JOIN ${b.FIN()}.cheques CR ON CR.CODIGO = CC.CHEQ_EMIT_RECEB LEFT JOIN ${b.FIN()}.mv_conta MC ON MC.CODIGO = CR.CHAVE_MVTO
		WHERE CC.PAGAR_RECEB = 'R' AND CC.EMIT_RECEB = 'R' AND CC.CT_PAGAR_RECEB IN (${sqlRecebs})
		  AND NOT (${repasse ? "CR.SITUACAO = 'P' OR " : ''}(MC.CONCILIADO = 'S' AND MC.CODIGO <> :mv) OR MC.CODIGO = :mv)`;
	let liberados = 0;
	if (tipo === 'P') {
		for (const r of recebs) {
			const [x] = await b.consultar(pendentes(':receb'), { receb: r.codigo, mv: Number(mv) }, t);
			if (Number(x && x.qtd) > 0) continue;
			liberados += await b.executar(`UPDATE ${b.PRI()}.comis_pgto SET LIBERADO = 'S', TIPO_LIB = 'A', DATA_LIB = :dia WHERE COD_REC = :receb`, { dia, receb: r.codigo }, t);
		}
		return { feito: true, tipo: 'P', liberados };
	}
	if (tipo === 'F') {
		for (const nota of [...new Set(recebs.map((r) => Number(r.nota)).filter((n) => n > 0))]) {
			const [aberto] = await b.consultar(`SELECT COUNT(*) AS qtd FROM ${b.FIN()}.ct_receb WHERE CHAVE_MVTO = :nota AND IFNULL(AGRUP_ORIGEM, 0) = 0 AND IFNULL(VALOR_PAGO, 0) <= 0`, { nota }, t);
			if (Number(aberto && aberto.qtd) > 0) continue;
			const [x] = await b.consultar(pendentes(`SELECT CODIGO FROM ${b.FIN()}.ct_receb WHERE CHAVE_MVTO = :nota AND IFNULL(AGRUP_ORIGEM, 0) = 0`), { nota, mv: Number(mv) }, t);
			if (Number(x && x.qtd) > 0) continue;
			liberados += await b.executar(`UPDATE ${b.PRI()}.comis_pgto SET LIBERADO = 'S', TIPO_LIB = 'A', DATA_LIB = :dia WHERE COD_NF = :nota`, { dia, nota }, t);
		}
		return { feito: true, tipo: 'F', liberados };
	}
	return { feito: false, motivo: 'sem comissão a liberar' };
}

/**
 * Repasse de cheques recebidos ao fornecedor na baixa de pagamentos, com LIBERAR_COMIS_REPASSE = 'S' (BAIXAR_PAGAR.pas,
 * "LIBERAÇÃO DE COMISSÕES"): por parcela com ACC, libera pelo cheque (ou pelos recebimentos dele); com AC, como a
 * compensação, contando o cheque repassado como liquidado. Por faturamento, só AC.
 */
async function liberarNoRepasse(t, cheques) {
	const p = await parametros(t);
	if (!['AC', 'ACC'].includes(p.liberacao) || !cheques.length) return { feito: false, motivo: p.liberacao || 'sem parâmetro' };
	const lista = cheques.map((c) => ({ codigo: Number(c) }));
	const recebs = await recebimentosDosCheques(t, lista);
	const dia = b.agora().data;
	if (p.liberacao === 'ACC') {
		if (p.tipo !== 'P') return { feito: false, motivo: 'ACC por faturamento' };
		const n = await b.executar(`UPDATE ${b.PRI()}.comis_pgto SET LIBERADO = 'S', DATA_LIB = :dia WHERE cheque_id IN (:cheques)`, { dia, cheques: lista.map((c) => c.codigo) }, t);
		if (!n && recebs.length) await b.executar(`UPDATE ${b.PRI()}.comis_pgto SET LIBERADO = 'S', DATA_LIB = :dia WHERE COD_REC IN (:recebs)`, { dia, recebs: recebs.map((r) => r.codigo) }, t);
		return { feito: true, tipo: 'ACC' };
	}
	return liberarAoCompensar(t, recebs, { tipo: p.tipo, dia, repasse: true });
}

/** Estorno do repasse (PAGAR.pas): bloqueia de novo a comissão ainda não paga dos recebimentos baixados com os cheques. */
async function bloquearNoEstornoRepasse(t, cheques) {
	const p = await parametros(t);
	if (!['AC', 'ACC'].includes(p.liberacao) || !cheques.length) return { feito: false, motivo: p.liberacao || 'sem parâmetro' };
	const lista = cheques.map((c) => ({ codigo: Number(c) }));
	const recebs = await recebimentosDosCheques(t, lista);
	if (p.liberacao === 'ACC' && p.tipo === 'P') {
		const n = await b.executar(`UPDATE ${b.PRI()}.comis_pgto SET LIBERADO = 'N' WHERE COMIS_PAGA <= 0 AND cheque_id IN (:cheques)`, { cheques: lista.map((c) => c.codigo) }, t);
		if (!n && recebs.length) await b.executar(`UPDATE ${b.PRI()}.comis_pgto SET LIBERADO = 'N' WHERE COMIS_PAGA <= 0 AND COD_REC IN (:recebs)`, { recebs: recebs.map((r) => r.codigo) }, t);
		return { feito: true, tipo: 'ACC' };
	}
	if (p.liberacao === 'AC' && recebs.length) {
		const notas = [...new Set(recebs.map((r) => Number(r.nota)).filter((n) => n > 0))];
		if (p.tipo === 'F') { if (notas.length) await b.executar(`UPDATE ${b.PRI()}.comis_pgto SET LIBERADO = 'N' WHERE COMIS_PAGA <= 0 AND COD_NF IN (:notas)`, { notas }, t); }
		else await b.executar(`UPDATE ${b.PRI()}.comis_pgto SET LIBERADO = 'N' WHERE COMIS_PAGA <= 0 AND COD_REC IN (:recebs)`, { recebs: recebs.map((r) => r.codigo) }, t);
		return { feito: true, tipo: p.tipo };
	}
	return { feito: false, motivo: 'sem comissão a bloquear' };
}

async function bloquearNaDesconciliacao(t, mv) {
	const p = await parametros(t);
	if (!['AC', 'ACC'].includes(p.liberacao)) return { feito: false, motivo: p.liberacao || 'sem parâmetro' };
	const cheques = await chequesDoLancamento(t, mv);
	if (!cheques.length) return { feito: false, motivo: 'não é depósito de cheque' };
	const recebs = await recebimentosDosCheques(t, cheques);
	if (p.liberacao === 'ACC' && p.tipo === 'P') {
		const n = await b.executar(`UPDATE ${b.PRI()}.comis_pgto SET LIBERADO = 'N' WHERE COMIS_PAGA <= 0 AND cheque_id IN (:cheques)`, { cheques: cheques.map((c) => c.codigo) }, t);
		if (!n && recebs.length) await b.executar(`UPDATE ${b.PRI()}.comis_pgto SET LIBERADO = 'N' WHERE COMIS_PAGA <= 0 AND COD_REC IN (:recebs)`, { recebs: recebs.map((r) => r.codigo) }, t);
		return { feito: true, tipo: 'ACC' };
	}
	if (p.liberacao === 'AC' && recebs.length) {
		if (p.tipo === 'F') {
			const notas = [...new Set(recebs.map((r) => Number(r.nota)).filter((n) => n > 0))];
			if (notas.length) await b.executar(`UPDATE ${b.PRI()}.comis_pgto SET LIBERADO = 'N' WHERE COMIS_PAGA <= 0 AND COD_NF IN (:notas)`, { notas }, t);
		} else {
			await b.executar(`UPDATE ${b.PRI()}.comis_pgto SET LIBERADO = 'N' WHERE COMIS_PAGA <= 0 AND COD_REC IN (:recebs)`, { recebs: recebs.map((r) => r.codigo) }, t);
		}
		return { feito: true, tipo: p.tipo };
	}
	return { feito: false, motivo: 'sem comissão a bloquear' };
}

/*
 * Troca do vendedor de títulos a receber (Contas a receber > Alteração dinâmica, controllers/financeiro/
 * contas_receber_alteracao.js). A comissão NÃO nasce na baixa: o faturamento (NF.pas) grava em comis_pgto uma linha por
 * vendedor da nota — com TIPO_PGTO_COMIS = P, uma por parcela (COD_REC = título); com F, uma pela nota inteira
 * (COD_REC = 0) — e a baixa só libera (LIBERADO = 'S') pelo título ou pela nota. Para a comissão acompanhar o vendedor
 * novo do título, a linha do vendedor antigo daquele título passa para o vendedor novo, com o mesmo valor calculado no
 * faturamento (o percentual do vendedor novo não é recalculado).
 *
 *   comissoesDosTitulos(t, codigos)   linhas de comis_pgto dos títulos (COD_REC)
 *   analisarTrocaVendedor({ linhas, titulo, de, para, tipo })   o que acontece com a comissão ao trocar de "de" para "para":
 *       { mover: [linhas], bloqueio: motivo | null, aviso: texto | null, valor }
 *       bloqueio: a comissão do vendedor atual já foi paga (comis_paga > 0) ou o vendedor novo já tem comissão neste
 *       título (nota com mais de um vendedor: juntar as duas mudaria o valor calculado no faturamento);
 *       aviso: comissão por faturamento (F, nota inteira) fica com o vendedor da nota; vendedor sem comissão no título.
 *   transferirVendedor(t, { codigo, de, para })   UPDATE comis_pgto SET VEND = para (só as não pagas do título)
 */
async function comissoesDosTitulos(t, codigos) {
	if (!codigos.length) return [];
	return b.consultar(`SELECT CODIGO AS id, COD_NF AS nota, VEND AS vendedor, COD_REC AS titulo, IFNULL(cartao_mvtos_id, 0) AS cartao,
		COMISSAO AS comissao, comis_paga AS paga, LIBERADO AS liberado FROM ${b.PRI()}.comis_pgto WHERE COD_REC IN (:codigos)`, { codigos }, t);
}

function analisarTrocaVendedor({ linhas = [], titulo, de, para, tipo }) {
	const doTitulo = linhas.filter((l) => Number(l.titulo) === Number(titulo));
	const antigas = doTitulo.filter((l) => Number(l.vendedor) === Number(de));
	const novas = doTitulo.filter((l) => Number(l.vendedor) === Number(para));
	const valor = b.r2(antigas.reduce((s, l) => s + (Number(l.comissao) || 0), 0));
	if (antigas.some((l) => Number(l.paga) > 0)) {
		return { mover: [], bloqueio: 'a comissão deste título já foi paga ao vendedor atual (o vendedor fica como está)', aviso: null, valor };
	}
	if (antigas.length && novas.length) {
		return { mover: [], bloqueio: 'o vendedor novo já tem comissão neste título (nota com mais de um vendedor): ajuste a comissão pelo MaestriaTech desktop', aviso: null, valor };
	}
	if (antigas.length) return { mover: antigas, bloqueio: null, aviso: null, valor };
	if (String(tipo || '').toUpperCase() === 'F') {
		return { mover: [], bloqueio: null, aviso: 'comissão calculada pela nota inteira (parâmetro "Tipo de pagamento de comissão" = por faturamento): continua com o vendedor da nota', valor: 0 };
	}
	return { mover: [], bloqueio: null, aviso: null, valor: 0 };
}

async function transferirVendedor(t, { codigo, de, para }) {
	return b.executar(`UPDATE ${b.PRI()}.comis_pgto SET VEND = :para WHERE COD_REC = :codigo AND VEND = :de AND comis_paga <= 0`,
		{ codigo: Number(codigo), de: Number(de) || 0, para: Number(para) }, t);
}

/*
 * Liberação e bloqueio manual pelo Gerenciador de comissões (desktop GerencComiss.pas Liberarcomisso1Click): grava
 * LIBERADO, DATA_LIB (hoje ao liberar, zerada ao bloquear) e TIPO_LIB = 'M' pelo CODIGO de cada linha (o desktop usava
 * COD_NF + VEND + COD_REC e mudava também as linhas de cartão e as "filhas" da mesma parcela). Tudo ou nada: se alguma
 * já tem o pagamento gerado (DATA_PGTO ou COMIS_PAGA), nada é gravado (409 com a lista). Linhas que já estão na
 * situação pedida ficam como estão. Devolve os CODIGOs alterados.
 */
const PAGA = "(DATA_PGTO > '1900-01-01' OR comis_paga <> 0)";

async function liberarManual(t, ids, { liberar = true } = {}) {
	const lista = [...new Set((ids || []).map(Number).filter((n) => n > 0))];
	if (!lista.length) return [];
	const linhas = await b.consultar(`SELECT CODIGO AS id, LIBERADO AS liberado, IF(${PAGA}, 1, 0) AS paga FROM ${b.PRI()}.comis_pgto
		WHERE CODIGO IN (:lista) FOR UPDATE`, { lista }, t);
	const pagas = linhas.filter((l) => Number(l.paga) === 1).map((l) => Number(l.id));
	if (pagas.length) {
		throw new b.ErroBaixa(409, `Nenhuma comissão foi ${liberar ? 'liberada' : 'bloqueada'}: o pagamento já foi gerado para ${pagas.length === 1 ? 'a comissão' : 'as comissões'} ${pagas.join(', ')}. Estorne o pagamento antes.`, pagas);
	}
	const mudar = linhas.filter((l) => (l.liberado === 'S') !== liberar).map((l) => Number(l.id));
	if (!mudar.length) return [];
	await b.executar(`UPDATE ${b.PRI()}.comis_pgto SET LIBERADO = :liberado, DATA_LIB = :dia, TIPO_LIB = 'M' WHERE CODIGO IN (:mudar) AND NOT ${PAGA}`,
		{ liberado: liberar ? 'S' : 'N', dia: liberar ? b.agora().data : '0000-00-00', mudar }, t);
	return mudar;
}

/**
 * Ajuste manual do valor da comissão (Gerenciador de comissões): `itens` = [{ id, comissao, base? }] com os valores
 * finais. Só linha sem pagamento gerado (409 com a lista, nada gravado). BASE só muda quando informada.
 */
async function ajustarValores(t, itens) {
	const lista = (itens || []).filter((i) => Number(i.id) > 0);
	if (!lista.length) return 0;
	const linhas = await b.consultar(`SELECT CODIGO AS id, IF(${PAGA}, 1, 0) AS paga FROM ${b.PRI()}.comis_pgto WHERE CODIGO IN (:ids) FOR UPDATE`,
		{ ids: lista.map((i) => Number(i.id)) }, t);
	const pagas = linhas.filter((l) => Number(l.paga) === 1).map((l) => Number(l.id));
	if (pagas.length) throw new b.ErroBaixa(409, `Nenhuma comissão foi alterada: o pagamento já foi gerado para ${pagas.join(', ')}. Estorne o pagamento antes.`, pagas);
	let n = 0;
	for (const i of lista) {
		const comBase = i.base !== undefined && i.base !== null;
		n += await b.executar(`UPDATE ${b.PRI()}.comis_pgto SET COMISSAO = :comissao${comBase ? ', BASE = :base' : ''} WHERE CODIGO = :id AND NOT ${PAGA}`,
			{ id: Number(i.id), comissao: b.r2(i.comissao), base: comBase ? b.r2(i.base) : 0 }, t);
	}
	return n;
}

module.exports = { parametros, liberarNaBaixa, bloquearNoEstorno, liberarNaConciliacao, bloquearNaDesconciliacao, liberarNoRepasse, bloquearNoEstornoRepasse,
	comissoesDosTitulos, analisarTrocaVendedor, transferirVendedor, liberarManual, ajustarValores };
