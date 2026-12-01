const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const consulta = require('./consulta');
const t = require('./tabelas');
// Títulos baixados e vínculos da baixa: serviço de baixa; lotes/séries e reservas de lote: rotina única de estoque
const limpezaBaixa = require('../../financeiro/baixa/limpeza');
const lotes = require('../../estoque/lotes');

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
// Banco para a rotina de estoque, na transação do registro
const bancoLotes = (tr, e) => ({
	PRI: b.PRI(), PUB: b.PUB(), existe: (banco, tabela) => e[banco].has(tabela),
	consultar: (sql, params) => b.consultar(sql, params, tr), executar: (sql, params) => b.executar(sql, params, tr),
});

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
		await lotes.excluirNaLimpeza(bancoLotes(tr, e), { orcamento: codigo });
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
		// Lotes/séries do cadastro usados pela nota (o desktop apaga do banco publico), mvto_lotes_series e lotes_series_ped_fatur
		await lotes.excluirNaLimpeza(bancoLotes(tr, e), { nota: codigo });
		await apagar(t.FILHAS_NOTA_DEPOIS_LOTES);
		const logs = [];
		if (financeiro) {
			await apagar(t.COMISSOES_NOTA);
			logs.push(...await limpezaBaixa.excluirTitulosBaixados(codigo, tr, e));
		}
		await apagar(t.DEPOIS_FINANCEIRO);
		await del(`${b.PRI()}.cad_nf`, 'CODIGO', [codigo], tr);
		logs.push(`FATURAMENTO DE VENDA(LIMPEZA) - Empresa: ${n.filial} Série: ${n.serie || ''} Documento: ${n.numero}, Ent/Sai: "${n.ent_sai || ''}", Valor: ${b.moeda(n.total)}`);
		return { logs };
	});
}

module.exports = {
	excluirPedidos, reprovarOrcamentos, excluirNotas, situacoesDaTela,
	excluirVinculosTitulo: limpezaBaixa.excluirVinculosTitulo, excluirTitulosBaixados: limpezaBaixa.excluirTitulosBaixados,
};
