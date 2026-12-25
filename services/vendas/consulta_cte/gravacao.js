const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const titulo = require('../../financeiro/baixa/titulo');
const consulta = require('./consulta');
const regras = require('./regras');
const travaFiscal = require('../../contabil/fechamento_fiscal/trava_documentos');

/*
 * Exclusão do CT-e (btnExcluirClick do desktop), numa transação só (o desktop apagava tabela por tabela sem transação):
 * serviços, documentos anexos e itens da carga (FKs para cad_cte), o XML, os eventos e o IBS/CBS guardados (o desktop
 * deixava órfãos; o banco sem o script_cte_cadastro.sql não apaga o cte_ibscbs sozinho), os títulos a receber das parcelas (titulo.excluirReceberGerado, que recusa título baixado), as parcelas,
 * a ligação de complemento e o cad_cte. As tabelas de espelho (cad_cte_espelho) são outra coisa e não são tocadas,
 * como no desktop.
 */

const TABELAS_FILHAS = [
	['cte_composicao_servico', 'LIG_ID_CTE'], ['cte_documentos_anexos', 'LIG_ID_CTE'], ['cte_itens_carga', 'LIG_ID_CTE'],
	['xml_cte', 'LIG_ID_CTE'], ['cte_eventos', 'LIG_ID_CTE'], ['cte_ibscbs', 'CTE_ID'],
];

/** Exclui o CT-e. Devolve { cte, titulos } (para o log). ctx: { filiais }. */
async function excluir(id, ctx) {
	return b.emTransacao(null, async (tr) => {
		const [trava] = await b.consultar(`SELECT ID_CTE FROM ${b.PRI()}.cad_cte WHERE ID_CTE = :id FOR UPDATE`, { id: Number(id) || 0 }, tr);
		if (!trava) throw new ErroBaixa(404, 'CT-e não encontrado.');
		const cte = await consulta.lerCte(id, ctx, tr);
		const parcelas = await consulta.lerParcelas(cte.id, tr);
		const titulos = parcelas.filter((p) => p.titulo_existe).map((p) => ({ codigo: p.titulo, baixado: p.baixado }));
		const motivos = [...regras.bloqueiosExclusao(cte, titulos), ...(await travaFiscal.motivosCtes(cte.id, tr)).values()];
		if (motivos.length) throw new ErroBaixa(409, `O CT-e ${cte.numero || cte.id} não pode ser excluído: ${motivos.join('; ')}.`);

		const tabs = await consulta.tabelas();
		for (const [tabela, coluna] of TABELAS_FILHAS) {
			if (tabs.has(tabela)) await b.executar(`DELETE FROM ${b.PRI()}.${tabela} WHERE ${coluna} = :id`, { id: cte.id }, tr);
		}
		for (const t of titulos) await titulo.excluirReceberGerado(tr, t.codigo);
		if (tabs.has('cte_parcelas')) await b.executar(`DELETE FROM ${b.PRI()}.cte_parcelas WHERE LIG_ID_CTE = :id`, { id: cte.id }, tr);
		if (tabs.has('cte_complementar')) await b.executar(`DELETE FROM ${b.PRI()}.cte_complementar WHERE LIG_ID_CTE = :id`, { id: cte.id }, tr);
		const apagados = await b.executar(`DELETE FROM ${b.PRI()}.cad_cte WHERE ID_CTE = :id`, { id: cte.id }, tr);
		if (!apagados) throw new ErroBaixa(409, 'O CT-e não foi excluído (talvez outra pessoa já tenha excluído). Atualize a lista.');
		return { cte, titulos: titulos.map((x) => x.codigo) };
	});
}

module.exports = { excluir };
