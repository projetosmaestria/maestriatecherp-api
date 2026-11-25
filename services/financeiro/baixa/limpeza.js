const b = require('./banco');

/*
 * Limpeza de vendas (Otimiza Faturamento com a opção "Financeiro", services/vendas/otimizacao/exclusao.js): apaga os
 * títulos baixados da nota com os vínculos da baixa, como ExclusaoContasRECEBER e ExclusaoContasPAGAR do desktop
 * (_Shared/ExcluirNotas.pas). Fica no serviço de baixa pela regra "Baixa de títulos" do api/CLAUDE.md (trava
 * scripts/verificar_baixas.js). Sempre na transação de quem chama; `e` é a estrutura do banco ({ fin: Set de tabelas }).
 */

const del = async (tabela, coluna, valores, tr, extra = '') => {
	if (!valores.length) return;
	await b.executar(`DELETE FROM ${tabela} WHERE ${coluna} IN (:valores)${extra}`, { valores }, tr);
};
const colunaDe = async (sql, params, coluna, tr) => (await b.consultar(sql, params, tr)).map((l) => Number(l[coluna])).filter((n) => n > 0);

/*
 * Movimentos ligados a um título baixado (contas a receber 'R' ou a pagar 'P'), como ExclusaoContasRECEBER/PAGAR:
 * cheques recebidos e emitidos, cartões (só a receber), créditos de cliente/fornecedor e os movimentos da conta ou do
 * caixa da baixa.
 */
async function excluirVinculosTitulo(lado, id, caixa, tr, e) {
	const F = b.FIN();
	const tem = (tab) => e.fin.has(tab);
	const params = { id, lado };
	const cheques = async (emitRec) => (tem('contas_cheques') ? colunaDe(`SELECT CHEQ_EMIT_RECEB AS c FROM ${F}.contas_cheques
		WHERE CT_PAGAR_RECEB = :id AND PAGAR_RECEB = :lado AND EMIT_RECEB = :er`, { ...params, er: emitRec }, 'c', tr) : []);
	const recebidos = await cheques('R');
	const emitidos = await cheques('E');
	const cartoes = lado === 'R' && tem('contas_cartoes') ? await colunaDe(`SELECT CARTAO AS c FROM ${F}.contas_cartoes WHERE CT_RECEB = :id`, params, 'c', tr) : [];
	const tabCred = caixa ? 'caixas_cred' : 'contas_cred';
	const creditos = tem(tabCred) ? await colunaDe(`SELECT CREDITO AS c FROM ${F}.${tabCred} WHERE CT_PAGAR_RECEB = :id AND PAGAR_RECEB = :lado`, params, 'c', tr) : [];
	const [tabMv, colMv, tabMov] = caixa ? ['caixas_mvtos', 'MVTO_CAIXA', 'mv_caixa'] : ['contas_mvtos', 'MVTO_CONTA', 'mv_conta'];
	const mvtos = tem(tabMv) ? await colunaDe(`SELECT ${colMv} AS c FROM ${F}.${tabMv} WHERE CT_PAGAR_RECEB = :id AND PAGAR_RECEB = :lado`, params, 'c', tr) : [];

	// Cheques recebidos
	if (tem('cheques')) await del(`${F}.cheques`, 'CODIGO', recebidos, tr);
	if (tem('contas_cheques')) await del(`${F}.contas_cheques`, 'CHEQ_EMIT_RECEB', recebidos, tr, ` AND PAGAR_RECEB = '${lado}' AND EMIT_RECEB = 'R'`);
	// Cartões (contas a receber)
	if (tem('cartao_mvtos')) await del(`${F}.cartao_mvtos`, 'CODIGO', cartoes, tr);
	if (tem('contas_cartoes')) await del(`${F}.contas_cartoes`, 'CARTAO', cartoes, tr);
	// Cheques emitidos (a pagar: também o movimento de conta do cheque)
	if (lado === 'P' && emitidos.length && tem('che_emit') && tem('mv_conta')) {
		const mvCheque = await colunaDe(`SELECT CHAVE_MVTO AS c FROM ${F}.che_emit WHERE CODIGO IN (:v)`, { v: emitidos }, 'c', tr);
		await del(`${F}.mv_conta`, 'CODIGO', mvCheque, tr);
	}
	if (tem('che_emit')) await del(`${F}.che_emit`, 'CODIGO', emitidos, tr);
	if (tem('contas_cheques')) await del(`${F}.contas_cheques`, 'CHEQ_EMIT_RECEB', emitidos, tr, lado === 'R' ? " AND PAGAR_RECEB = 'R' AND EMIT_RECEB = 'E'" : " AND EMIT_RECEB = 'E'");
	// Créditos de cliente/fornecedor
	const tabCredito = lado === 'R' ? 'cred_clie' : 'cred_forn';
	if (tem(tabCredito)) await del(`${F}.${tabCredito}`, 'CODIGO', creditos, tr);
	if (tem('contas_cred')) await del(`${F}.contas_cred`, 'CREDITO', creditos, tr, ` AND PAGAR_RECEB = '${lado}'`);
	if (tem('caixas_cred')) await del(`${F}.caixas_cred`, 'CREDITO', creditos, tr, ` AND PAGAR_RECEB = '${lado}'`);
	// Movimentos da conta ou do caixa
	if (tem(tabMov)) await del(`${F}.${tabMov}`, 'CODIGO', mvtos, tr);
	if (tem(tabMv)) await del(`${F}.${tabMv}`, colMv, mvtos, tr, ` AND PAGAR_RECEB = '${lado}'`);
}

/** Títulos baixados da nota (a receber e a pagar), com os movimentos; devolve as linhas do log do desktop. */
async function excluirTitulosBaixados(nota, tr, e) {
	const logs = [];
	for (const [tabela, lado, pessoa, rotulo] of [['ct_receb', 'R', 'CLIENTE', 'CONTAS A RECEBER'], ['ct_pagar', 'P', 'FORNECEDOR', 'CONTAS A PAGAR']]) {
		if (!e.fin.has(tabela)) continue;
		const titulos = await b.consultar(`SELECT CODIGO AS codigo, COD_CAIXA AS caixa, FILIAL AS filial, TRIM(DOCUMENTO) AS documento, ${pessoa} AS pessoa, VALOR AS valor
			FROM ${b.FIN()}.${tabela} WHERE CHAVE_MVTO = :nota AND DATA_PGTO <> '0000-00-00' ORDER BY CODIGO`, { nota }, tr);
		for (const x of titulos) {
			await excluirVinculosTitulo(lado, Number(x.codigo), Number(x.caixa) || 0, tr, e);
			logs.push(`${rotulo}(LIMPEZA) - Empresa: ${x.filial}, Documento: ${x.documento}, ${pessoa === 'CLIENTE' ? 'Cliente' : 'Fornecedor'}: ${x.pessoa} Valor: ${b.moeda(x.valor)}`);
		}
		await del(`${b.FIN()}.${tabela}`, 'CODIGO', titulos.map((x) => Number(x.codigo)), tr, " AND DATA_PGTO <> '0000-00-00'");
	}
	return logs;
}

module.exports = { excluirVinculosTitulo, excluirTitulosBaixados };
