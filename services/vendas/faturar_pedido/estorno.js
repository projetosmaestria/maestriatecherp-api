const { QueryTypes } = require('sequelize');
const db_principal = require('../../../databases/sq_principal');
const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const lotesEstoque = require('../../estoque/lotes');

/*
 * Exclusão de uma nota faturada a partir de pedido (decisão 17 da etapa 1, 05/12/2026): devolve ao pedido o que a nota
 * levou, como o desktop ao excluir o faturamento (_Shared/DADOS.pas l. 16712-16990): itens_ped_fatur volta de
 * QTDE_MOV/QTDE_FATURADA e devolve a separada (pro_orca e ser_orca), lotes_series_ped_fatur volta para os lotes do
 * pedido, os vínculos são apagados e a situação do pedido é recalculada (FI, FP, AP ou AI) com a da separação.
 * Também libera as parcelas do pedido (par_orca.FATURADO = 'N') e apaga os títulos do responsável financeiro gerados
 * pela nota (em aberto; a exclusão já recusou título baixado). Chamado pela exclusão do faturamento, na mesma transação.
 */

const num = (v) => Number(v) || 0;
// Pela mesma conexão da exclusão do faturamento (services/financeiro/faturamento_exclusao.js), na transação dela
const consultar = (sql, replacements, transaction) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements, transaction) => db_principal.query(sql, { replacements, transaction });

async function devolverPedidos(nota, transaction) {
	const pedidos = await consultar(`
		SELECT pn.PEDIDO, co.TIPO FROM ${b.PRI()}.pedidos_nf pn
		  JOIN ${b.PRI()}.cad_orca co ON co.CODIGO = pn.PEDIDO
		 WHERE pn.NF = :nota AND pn.COMP_VEND = 'V'`, { nota }, transaction);
	const resultado = [];
	for (const pd of pedidos) {
		const pedido = num(pd.PEDIDO);
		if (!pedido) continue;
		const contrato = String(pd.TIPO) === '4';
		const itens = await consultar(`SELECT SEQUENCIA, PROD_SERV, QTDE_MOV, QTDE_FATURADA FROM ${b.PRI()}.itens_ped_fatur
			WHERE PEDIDO = :pedido AND COMP_VEND = 'V' AND FATUR = :nota`, { pedido, nota }, transaction);
		for (const i of itens) {
			const produto = String(i.PROD_SERV).toUpperCase() !== 'S';
			await executar(`UPDATE ${b.PRI()}.${produto ? 'pro_orca' : 'ser_orca'}
				SET ${contrato ? '' : 'QTDE_MOV = GREATEST(0, QTDE_MOV - :mov), '}QTDE_FATURADA = GREATEST(0, QTDE_FATURADA - :fat)
				${produto ? ', QTDE_SEPARADA = QTDE_SEPARADA + :mov' : ''}
				WHERE ORCAMENTO = :pedido AND SEQUENCIA = :seq`, { mov: num(i.QTDE_MOV), fat: num(i.QTDE_FATURADA), pedido, seq: num(i.SEQUENCIA) }, transaction);
		}
		await executar(`DELETE FROM ${b.PRI()}.itens_ped_fatur WHERE PEDIDO = :pedido AND COMP_VEND = 'V' AND FATUR = :nota`, { pedido, nota }, transaction);
		await lotesEstoque.estornarLotesPedido({ pedido, nota, contrato, transaction });

		const prods = await consultar(`SELECT APROVADO, QUANTIDADE, QTDE_MOV, QTDE_FATURADA, QTDE_SEPARADA FROM ${b.PRI()}.pro_orca WHERE ORCAMENTO = :pedido`, { pedido }, transaction);
		const servs = await consultar(`SELECT APROVADO, QUANTIDADE, QTDE_MOV, QTDE_FATURADA FROM ${b.PRI()}.ser_orca WHERE ORCAMENTO = :pedido`, { pedido }, transaction);
		const situacao = regras.situacaoAposExclusao(prods, servs);
		const sitSepar = regras.situacaoSeparacao(prods);
		await executar(`UPDATE ${b.PRI()}.cad_orca SET SITUACAO = IF(TIPO = 4, SITUACAO, :situacao), SIT_SEPAR = :sitSepar WHERE CODIGO = :pedido`,
			{ situacao, sitSepar, pedido }, transaction);
		await executar(`UPDATE ${b.PRI()}.par_orca SET FATURADO = 'N' WHERE ORCAMENTO = :pedido`, { pedido }, transaction);
		resultado.push({ pedido, situacao });
	}
	await executar(`DELETE FROM ${b.PRI()}.pedidos_nf WHERE NF = :nota AND COMP_VEND = 'V'`, { nota }, transaction);

	// Títulos do responsável financeiro gerados por esta nota (AGRUP_ORIGEM = grupo dos títulos da nota), em aberto
	const grupos = await consultar(`SELECT DISTINCT AGRUP_DESTINO g FROM ${b.FIN()}.ct_receb WHERE CHAVE_MVTO = :nota AND AGRUP_DESTINO > 0`, { nota }, transaction);
	const lista = grupos.map((x) => num(x.g)).filter(Boolean);
	if (lista.length) {
		await executar(`DELETE FROM ${b.FIN()}.ct_receb WHERE AGRUP_ORIGEM IN (:lista) AND CHAVE_MVTO = 0 AND IFNULL(VALOR_PAGO, 0) = 0`, { lista }, transaction);
	}
	return resultado;
}

/** Títulos do responsável financeiro da nota que já tiveram baixa (impedem a exclusão). */
async function titulosResponsavelBaixados(nota) {
	return consultar(`
		SELECT r.CODIGO, r.DOCUMENTO FROM ${b.FIN()}.ct_receb r
		 WHERE r.CHAVE_MVTO = 0 AND r.AGRUP_ORIGEM > 0 AND IFNULL(r.VALOR_PAGO, 0) > 0
		   AND r.AGRUP_ORIGEM IN (SELECT AGRUP_DESTINO FROM ${b.FIN()}.ct_receb WHERE CHAVE_MVTO = :nota AND AGRUP_DESTINO > 0)`, { nota });
}

module.exports = { devolverPedidos, titulosResponsavelBaixados };
