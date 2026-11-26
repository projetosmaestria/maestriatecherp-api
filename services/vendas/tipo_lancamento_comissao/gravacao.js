const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const consulta = require('./consulta');

/*
 * Gravação dos Tipos de Lançamento de Comissão Marketplace (btnCadGravarClick e btnExcluirClick do desktop), sempre
 * numa transação. Confere os cadastros como as saídas dos campos do desktop: fornecedor e centro de custo existentes,
 * plano financeiro operacional, tipo de pagamento ativo e conta que não seja caixa.
 * Diferenças de propósito: SQL com parâmetros (a busca do desktop concatenava o texto); a data de cadastro fica a da
 * inclusão (o desktop a trocava pela data do dia a cada alteração); a exclusão é recusada quando há comissões de
 * pedidos com o tipo (o desktop apagava e elas ficavam sem tipo).
 */

async function travado(id, tr) {
	const atual = await consulta.ler(id, tr, { travar: true });
	if (!atual) throw regras.erro(404, `Tipo de lançamento ${id} não encontrado.`);
	return atual;
}

/** Os cadastros informados existem e servem (as saídas dos campos do desktop). */
async function conferirCadastros(v, tr) {
	const um = async (sql, codigo) => (codigo ? (await b.consultar(sql, { c: codigo }, tr))[0] : null);
	const [forn, plano, centro, tipo, conta] = await Promise.all([
		um(`SELECT CODIGO FROM ${b.PUB()}.cad_forn WHERE CODIGO = :c`, v.fornecedor),
		um(`SELECT CODIGO, TIPO FROM ${b.PRI()}.plano_financeiro WHERE CODIGO = :c`, v.plano_financeiro),
		um(`SELECT CODIGO FROM ${b.PRI()}.centro_custo WHERE CODIGO = :c`, v.centro_custo),
		um(`SELECT CODIGO, ATIVO FROM ${b.FIN()}.tip_rece WHERE CODIGO = :c`, v.tipo_pagamento),
		um(`SELECT CODIGO, TIPO_CONTA FROM ${b.FIN()}.ct_mvto WHERE CODIGO = :c`, v.conta),
	]);
	const problemas = [];
	if (v.fornecedor && !forn) problemas.push(`Fornecedor ${v.fornecedor} não encontrado.`);
	if (v.plano_financeiro && (!plano || plano.TIPO !== 'O')) problemas.push(`Plano financeiro ${v.plano_financeiro} ${plano ? 'é titular: escolha um plano operacional' : 'não encontrado'}.`);
	if (v.centro_custo && !centro) problemas.push(`Centro de custo ${v.centro_custo} não encontrado.`);
	if (v.tipo_pagamento && (!tipo || tipo.ATIVO !== 'S')) problemas.push(`Tipo de pagamento ${v.tipo_pagamento} ${tipo ? 'está inativo' : 'não encontrado'}.`);
	if (v.conta && (!conta || conta.TIPO_CONTA === 'C')) problemas.push(`Conta ${v.conta} ${conta ? 'é de caixa: escolha outra conta' : 'não encontrada'}.`);
	if (problemas.length) throw regras.erro(422, problemas.join(' '), problemas);
}

/** Fora do manual, a API de integração com o tipo de conciliação não se repete entre os tipos automáticos. */
async function conferirRepetido(v, id, tr) {
	if (!regras.precisaSerUnico(v)) return;
	const [r] = await b.consultar(`SELECT ID AS id, TRIM(DESCRICAO) AS descricao FROM ${b.PRI()}.tipo_lancamento_comis_marketplace
		WHERE LAYOUT_MARKETPLACE_CONCILIACAO = :layout AND TIPO_CONCILIACAO = :conc AND TRIM(FORMA_LANCAMENTO) <> 'MANUAL' AND ID <> :id LIMIT 1`,
	{ layout: v.layout, conc: v.tipo_conciliacao, id: Number(id) || 0 }, tr);
	if (r) throw regras.erro(409, `Já existe um tipo automático com esta API de integração e este tipo de conciliação: ${r.id} - ${r.descricao}.`);
}

/** Grava (novo sem id). Devolve { id, antes, depois }. */
async function gravar(id, dados) {
	const aceitos = await consulta.aceitos();
	const v = regras.normalizar(dados, aceitos);
	return b.emTransacao(null, async (tr) => {
		const antes = id ? await travado(id, tr) : null;
		await conferirCadastros(v, tr);
		await conferirRepetido(v, antes ? antes.id : 0, tr);
		const literal = (campo) => aceitos[campo].get(v[campo]);
		const p = {
			descricao: v.descricao, ativo: v.ativo ? 'S' : 'N', tipo_valor: literal('tipo_valor'), forma: literal('forma_lancamento'), layout: literal('layout'),
			conc: literal('tipo_conciliacao'), comissao: literal('tipo_comissao'), forn: v.fornecedor, plano: v.plano_financeiro, centro: v.centro_custo,
			tipo: v.tipo_pagamento, conta: v.conta,
		};
		let codigo = antes ? antes.id : 0;
		if (antes) {
			await b.executar(`UPDATE ${b.PRI()}.tipo_lancamento_comis_marketplace SET DESCRICAO = :descricao, ATIVO = :ativo, TIPO_VALOR = :tipo_valor,
				FORMA_LANCAMENTO = :forma, LAYOUT_MARKETPLACE_CONCILIACAO = :layout, TIPO_CONCILIACAO = :conc, TIPO_COMISSAO_MARKETPLACE = :comissao,
				FORNECEDOR_ID = :forn, PLANO_FINANCEIRO_ID = :plano, CENTRO_CUSTO_ID = :centro, TIPO_PAGAMENTO_ID = :tipo, CONTA_ID = :conta WHERE ID = :id`, { ...p, id: codigo }, tr);
		} else {
			codigo = Number(await b.inserir(`INSERT INTO ${b.PRI()}.tipo_lancamento_comis_marketplace (DESCRICAO, ATIVO, DATA_CADASTRO, TIPO_VALOR, FORMA_LANCAMENTO,
				LAYOUT_MARKETPLACE_CONCILIACAO, TIPO_CONCILIACAO, TIPO_COMISSAO_MARKETPLACE, FORNECEDOR_ID, PLANO_FINANCEIRO_ID, CENTRO_CUSTO_ID, TIPO_PAGAMENTO_ID, CONTA_ID)
				VALUES (:descricao, :ativo, CURDATE(), :tipo_valor, :forma, :layout, :conc, :comissao, :forn, :plano, :centro, :tipo, :conta)`, p, tr));
		}
		return { id: codigo, antes, depois: await consulta.ler(codigo, tr) };
	});
}

/** Exclui o tipo que nenhuma comissão usa. Devolve o tipo excluído. */
async function excluir(id) {
	return b.emTransacao(null, async (tr) => {
		const atual = await travado(id, tr);
		if (atual.comissoes) throw regras.erro(409, `O tipo ${atual.id} - ${atual.descricao} está em ${atual.comissoes} comissão(ões) de pedidos: inative-o em vez de excluir.`);
		await b.executar(`DELETE FROM ${b.PRI()}.tipo_lancamento_comis_marketplace WHERE ID = :id`, { id: atual.id }, tr);
		return atual;
	});
}

module.exports = { gravar, excluir };
