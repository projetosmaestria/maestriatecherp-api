const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const consulta = require('./consulta');
const t = require('./tabelas');

/*
 * Exclusões da limpeza de vendas, com o mesmo alcance do desktop (btnExcluirClick do ExcluirPed, ExclusaoDados,
 * ExclusaoContasRECEBER e ExclusaoContasPAGAR do ExcluirNotas). Diferenças de propósito, sem mudar o que é apagado:
 *   - cada registro é excluído numa transação: o registro que o banco não deixa apagar (chave estrangeira) fica inteiro
 *     e volta com o motivo (o desktop apagava os itens e falhava no cabeçalho, deixando o orçamento/pedido pela
 *     metade; os pedidos nem tinham transação);
 *   - só são aceitos os registros da tela (situação de orçamento na limpeza de orçamentos, de pedido na de pedidos) e
 *     das empresas liberadas ao usuário;
 *   - as tabelas que o banco não tem são puladas (o desktop dava erro);
 *   - "Reprovar" só vale para orçamento em aberto (o desktop também passava pedidos para a situação de orçamento
 *     reprovado).
 * Devolve { excluidos: [...], recusados: [{ codigo, motivos }], logs: [textos do log do desktop] }.
 */

const del = async (tabela, coluna, valores, tr, extra = '') => {
	if (!valores.length) return;
	await b.executar(`DELETE FROM ${tabela} WHERE ${coluna} IN (:valores)${extra}`, { valores }, tr);
};
const colunaDe = async (sql, params, coluna, tr) => (await b.consultar(sql, params, tr)).map((l) => Number(l[coluna])).filter((n) => n > 0);

/** Situações que a tela aceita (orçamento: EA/RE; pedido: AI/AP/FI/FP/BM). */
const situacoesDaTela = (tipo) => [...new Set(Object.values(t.SITUACOES[tipo]).map((s) => s.situacao))];

/** Executa a rotina de cada código na sua transação; erro de chave estrangeira vira motivo de recusa. */
async function porRegistro(codigos, rotina) {
	const excluidos = [];
	const recusados = [];
	const logs = [];
	for (const codigo of codigos) {
		try {
			const r = await b.emTransacao(null, (tr) => rotina(codigo, tr));
			if (r.motivos && r.motivos.length) recusados.push({ codigo, motivos: r.motivos });
			else { excluidos.push(codigo); logs.push(...r.logs); }
		} catch (e) {
			const motivo = regras.motivoChaveEstrangeira(e);
			if (!motivo) throw e;
			recusados.push({ codigo, motivos: [motivo] });
		}
	}
	return { excluidos, recusados, logs };
}

/** Exclui orçamentos/pedidos (com as tabelas do desktop). */
async function excluirPedidos(tipo, lista, { filiais = '' } = {}) {
	const codigos = regras.codigos(lista);
	const e = await consulta.estrutura();
	const def = t.TIPOS[tipo];
	const aceitas = situacoesDaTela(tipo);
	return porRegistro(codigos, async (codigo, tr) => {
		const [p] = await b.consultar(`SELECT co.CODIGO AS codigo, co.SITUACAO AS situacao FROM ${b.PRI()}.cad_orca co
			WHERE co.CODIGO = :codigo AND co.TIPO IN ('1', '2')${filiais} FOR UPDATE`, { codigo }, tr);
		if (!p) return { motivos: [`não encontrado entre os ${def.rotulo.toLowerCase()} das empresas liberadas para você`] };
		if (!aceitas.includes(p.situacao)) return { motivos: [`está na situação ${t.SITUACOES_NOMES[p.situacao] || p.situacao}, que não é desta limpeza`] };
		const motivos = (await consulta.bloqueiosPedidos([codigo], tr)).get(codigo);
		if (motivos.length) return { motivos };
		for (const [tabela, coluna] of t.FILHAS_PEDIDO) {
			if (e.pri.has(tabela)) await del(`${b.PRI()}.${tabela}`, coluna, [codigo], tr);
		}
		await del(`${b.PRI()}.cad_orca`, 'CODIGO', [codigo], tr);
		return { logs: [`${def.log} DE VENDA (LIMPEZA) - Cód.: ${codigo}`] };
	});
}

/** Reprova orçamentos em aberto (SITUACAO = RE). Devolve { reprovados, ignorados, logs }. */
async function reprovarOrcamentos(lista, { filiais = '' } = {}) {
	const codigos = regras.codigos(lista);
	return b.emTransacao(null, async (tr) => {
		const abertos = (await b.consultar(`SELECT co.CODIGO AS c FROM ${b.PRI()}.cad_orca co
			WHERE co.CODIGO IN (:codigos) AND co.TIPO IN ('1', '2') AND co.SITUACAO = 'EA'${filiais} FOR UPDATE`, { codigos }, tr)).map((l) => Number(l.c));
		if (abertos.length) await b.executar(`UPDATE ${b.PRI()}.cad_orca SET SITUACAO = 'RE' WHERE CODIGO IN (:abertos)`, { abertos }, tr);
		return { reprovados: abertos, ignorados: codigos.filter((c) => !abertos.includes(c)), logs: abertos.map((c) => `ORÇAMENTO DE VENDA REPROVADO (LIMPEZA) - Cód.: ${c}`) };
	});
}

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

/** Exclui notas (faturamento) e, com financeiro = true, as comissões e os títulos baixados dela. */
async function excluirNotas(lista, { financeiro = false, filiais = '' } = {}) {
	const codigos = regras.codigos(lista);
	const e = await consulta.estrutura();
	return porRegistro(codigos, async (codigo, tr) => {
		const [n] = await b.consultar(`SELECT n.CODIGO AS codigo, n.FILIAL AS filial, TRIM(s.NOME) AS serie, n.NUMERO_NF AS numero, n.TOTAL_NF AS total, tr.ENT_SAI AS ent_sai
			FROM ${b.PRI()}.cad_nf n LEFT JOIN ${b.PRI()}.series s ON s.CODIGO = n.SERIE LEFT JOIN ${b.PRI()}.transacoes tr ON tr.FILIAL = n.FILIAL AND tr.CODIGO = n.TRANSACAO
			WHERE n.CODIGO = :codigo AND n.CODIGO <> 0${filiais} FOR UPDATE`, { codigo }, tr);
		if (!n) return { motivos: ['nota não encontrada entre as empresas liberadas para você'] };
		const motivos = (await consulta.bloqueiosNotas([codigo], tr)).get(codigo);
		if (motivos.length) return { motivos };
		const apagar = async (lst) => { for (const [tabela, coluna] of lst) if (e.pri.has(tabela)) await del(`${b.PRI()}.${tabela}`, coluna, [codigo], tr); };
		await apagar(t.FILHAS_NOTA_ANTES_LOTES);
		// Lotes/séries do cadastro usados pela nota (o desktop apaga do banco publico)
		if (e.pri.has('mvto_lotes_series') && e.pub.has('lotes_series')) {
			const lotes = await colunaDe(`SELECT LOTE_SERIE AS c FROM ${b.PRI()}.mvto_lotes_series WHERE CHAVE_MVTO = :codigo`, { codigo }, 'c', tr);
			await del(`${b.PUB()}.lotes_series`, 'CODIGO', lotes, tr);
		}
		await apagar(t.FILHAS_NOTA_DEPOIS_LOTES);
		const logs = [];
		if (financeiro) {
			await apagar(t.COMISSOES_NOTA);
			logs.push(...await excluirTitulosBaixados(codigo, tr, e));
		}
		await apagar(t.DEPOIS_FINANCEIRO);
		await del(`${b.PRI()}.cad_nf`, 'CODIGO', [codigo], tr);
		logs.push(`FATURAMENTO DE VENDA(LIMPEZA) - Empresa: ${n.filial} Série: ${n.serie || ''} Documento: ${n.numero}, Ent/Sai: "${n.ent_sai || ''}", Valor: ${b.moeda(n.total)}`);
		return { logs };
	});
}

module.exports = { excluirPedidos, reprovarOrcamentos, excluirNotas, excluirVinculosTitulo, excluirTitulosBaixados, situacoesDaTela };
