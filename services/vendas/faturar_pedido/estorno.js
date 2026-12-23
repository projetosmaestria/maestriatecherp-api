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
 * Contrato (TIPO 4, ordem de faturamento — decisão 13 de 20/12/2026): libera só a parcela que a nota faturou (a do título
 * da nota ou a ligada à ordem da nota), e não todas as parcelas do contrato como o desktop (DADOS.pas l. 17047-17049).
 * Nota de uma ordem de recebimentos (docs/ordem_faturamento/03_recebimentos_cancelar.md, 20/12/2026): a nota não mexeu nas
 * quantidades nem na situação do pedido, então só apaga os vínculos e libera a parcela do título da nota.
 * Contrato da Editora faturado como pedido (22/12/2026, services/editora/contratos/faturamento.js): volta como pedido, e
 * as parcelas só são liberadas quando a nota gerou títulos (a nota de envio ou de reenvio de edição do desktop não gera).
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
	const recebimento = await notaDeRecebimento(nota, transaction);
	for (const pd of pedidos) {
		const pedido = num(pd.PEDIDO);
		if (!pedido) continue;
		const editora = String(pd.TIPO) === '4' && await contratoDaEditora(pedido, nota, transaction);
		const contrato = String(pd.TIPO) === '4' && !editora;
		if (recebimento) {
			await executar(`DELETE FROM ${b.PRI()}.itens_ped_fatur WHERE PEDIDO = :pedido AND COMP_VEND = 'V' AND FATUR = :nota`, { pedido, nota }, transaction);
			const parcelas = await parcelasDoTituloDaNota(pedido, nota, transaction);
			if (parcelas.length) await executar(`UPDATE ${b.PRI()}.par_orca SET FATURADO = 'N' WHERE CODIGO IN (:parcelas)`, { parcelas }, transaction);
			resultado.push({ pedido, situacao: null });
			continue;
		}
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
		const situacao = editora ? situacaoDaAssinatura(prods, servs) : regras.situacaoAposExclusao(prods, servs);
		const sitSepar = regras.situacaoSeparacao(prods);
		await executar(`UPDATE ${b.PRI()}.cad_orca SET SITUACAO = ${contrato ? 'SITUACAO' : ':situacao'}, SIT_SEPAR = :sitSepar WHERE CODIGO = :pedido`,
			{ situacao, sitSepar, pedido }, transaction);
		if (contrato) {
			const parcelas = await parcelasDoContratoNaNota(pedido, nota, transaction);
			if (parcelas.length) await executar(`UPDATE ${b.PRI()}.par_orca SET FATURADO = 'N' WHERE CODIGO IN (:parcelas)`, { parcelas }, transaction);
		} else if (!editora || await gerouTitulos(nota, transaction)) {
			await executar(`UPDATE ${b.PRI()}.par_orca SET FATURADO = 'N' WHERE ORCAMENTO = :pedido`, { pedido }, transaction);
		}
		resultado.push({ pedido, situacao });
	}
	// O título recebido é desligado aqui, enquanto ainda se sabe que a nota é dele: sem os vínculos apagados acima, quem
	// exclui ou cancela a nota não o reconheceria mais e o apagaria com os títulos gerados por ela
	if (recebimento) await executar(`UPDATE ${b.FIN()}.ct_receb SET CHAVE_MVTO = 0 WHERE CHAVE_MVTO = :nota AND PARCELA_ID > 0`, { nota }, transaction);
	await executar(`DELETE FROM ${b.PRI()}.pedidos_nf WHERE NF = :nota AND COMP_VEND = 'V'`, { nota }, transaction);

	// Títulos do responsável financeiro gerados por esta nota (AGRUP_ORIGEM = grupo dos títulos da nota), em aberto
	const grupos = await consultar(`SELECT DISTINCT AGRUP_DESTINO g FROM ${b.FIN()}.ct_receb WHERE CHAVE_MVTO = :nota AND AGRUP_DESTINO > 0`, { nota }, transaction);
	const lista = grupos.map((x) => num(x.g)).filter(Boolean);
	if (lista.length) {
		await executar(`DELETE FROM ${b.FIN()}.ct_receb WHERE AGRUP_ORIGEM IN (:lista) AND CHAVE_MVTO = 0 AND IFNULL(VALOR_PAGO, 0) = 0`, { lista }, transaction);
	}
	return resultado;
}

/** Contrato com item de periódico faturado direto (nota que não veio de uma ordem de faturamento). */
async function contratoDaEditora(pedido, nota, transaction) {
	const [r] = await consultar(`SELECT ((EXISTS (SELECT 1 FROM ${b.PRI()}.pro_orca p WHERE p.ORCAMENTO = :pedido AND p.PERIODICO_ID > 0)
		     OR EXISTS (SELECT 1 FROM ${b.PRI()}.ser_orca s WHERE s.ORCAMENTO = :pedido AND s.PERIODICO_ID > 0))
		   AND NOT EXISTS (SELECT 1 FROM ${b.PRI()}.fatur_ordem fo WHERE fo.FATUR = :nota)) editora`, { pedido, nota }, transaction).catch(() => []);
	return num(r && r.editora) === 1;
}

/** Assinatura: cada edição sai numa nota, então basta uma edição enviada para o contrato seguir faturado em parte. */
function situacaoDaAssinatura(produtos, servicos) {
	const situacao = regras.situacaoAposExclusao(produtos, servicos);
	return situacao !== 'FI' && [...produtos, ...servicos].some((i) => num(i.QTDE_FATURADA) > 0) ? 'FP' : situacao;
}

async function gerouTitulos(nota, transaction) {
	const r = await consultar(`SELECT 1 x FROM ${b.FIN()}.ct_receb WHERE CHAVE_MVTO = :nota LIMIT 1`, { nota }, transaction);
	return r.length > 0;
}

/**
 * Parcelas do contrato faturadas pela nota: as dos títulos da nota (ct_receb.PARCELA_ID) e as ligadas à ordem de
 * faturamento que gerou a nota (par_orca.ORDEM_FATUR × fatur_ordem). Só leitura; lida antes de apagar títulos e vínculos.
 */
async function parcelasDoContratoNaNota(pedido, nota, transaction) {
	const doTitulo = await consultar(`SELECT DISTINCT po.CODIGO FROM ${b.FIN()}.ct_receb r
		  JOIN ${b.PRI()}.par_orca po ON po.CODIGO = r.PARCELA_ID AND po.ORCAMENTO = :pedido
		 WHERE r.CHAVE_MVTO = :nota`, { pedido, nota }, transaction).catch(() => []);
	const daOrdem = await consultar(`SELECT po.CODIGO FROM ${b.PRI()}.par_orca po
		 WHERE po.ORCAMENTO = :pedido AND po.FATURADO = 'S' AND po.ORDEM_FATUR > 0
		   AND po.ORDEM_FATUR IN (SELECT fo.ORDEM FROM ${b.PRI()}.fatur_ordem fo WHERE fo.FATUR = :nota)`, { pedido, nota }, transaction).catch(() => []);
	return [...new Set([...doTitulo, ...daOrdem].map((l) => num(l.CODIGO)).filter(Boolean))];
}

/**
 * Condição SQL sobre ct_receb (`a` = apelido ou tabela, com o ponto): a nota do título foi gerada por ele, já recebido, sem
 * consumir o pedido — tem vínculos com itens do pedido da parcela e nenhum com quantidade (núcleo em modo `recebimento`).
 */
function condicaoNotaDoTitulo(a) {
	const vinculos = (extra) => `SELECT 1 FROM ${b.PRI()}.par_orca pt JOIN ${b.PRI()}.itens_ped_fatur ipf ON ipf.PEDIDO = pt.ORCAMENTO AND ipf.COMP_VEND = 'V'
		WHERE pt.CODIGO = ${a}PARCELA_ID AND ipf.FATUR = ${a}CHAVE_MVTO ${extra}`; // o MySQL 5.6 não aceita coluna de fora no ON
	return `(${a}CHAVE_MVTO > 0 AND ${a}PARCELA_ID > 0 AND EXISTS (${vinculos('')}) AND NOT EXISTS (${vinculos('AND (ipf.QTDE_MOV <> 0 OR ipf.QTDE_FATURADA <> 0)')}))`;
}

/**
 * A nota é de um título recebido? Pela ordem de faturamento de recebimentos (ORDEM_FATURAMENTO_RECEBIMENTO = 'S') ou
 * gerada direto do título (Recebimentos > Gerar faturamento, services/vendas/faturar_recebimento.js).
 */
async function notaDeRecebimento(nota, transaction) {
	const r = await consultar(`SELECT 1 x FROM ${b.PRI()}.fatur_ordem fo
		  JOIN ${b.PRI()}.ordens_fatur o ON o.CODIGO = fo.ORDEM
		 WHERE fo.FATUR = :nota AND o.ORDEM_FATURAMENTO_RECEBIMENTO = 'S' LIMIT 1`, { nota }, transaction).catch(() => []);
	if (r.length) return true;
	const d = await consultar(`SELECT 1 x FROM ${b.FIN()}.ct_receb cr WHERE cr.CHAVE_MVTO = :nota AND ${condicaoNotaDoTitulo('cr.')} LIMIT 1`, { nota }, transaction);
	return d.length > 0;
}

/** Parcela do título recebido que a nota faturou (ct_receb.CHAVE_MVTO = nota → PARCELA_ID). */
async function parcelasDoTituloDaNota(pedido, nota, transaction) {
	const r = await consultar(`SELECT DISTINCT po.CODIGO FROM ${b.FIN()}.ct_receb r
		  JOIN ${b.PRI()}.par_orca po ON po.CODIGO = r.PARCELA_ID AND po.ORCAMENTO = :pedido
		 WHERE r.CHAVE_MVTO = :nota`, { pedido, nota }, transaction).catch(() => []);
	return r.map((x) => num(x.CODIGO)).filter(Boolean);
}

/** Títulos do responsável financeiro da nota que já tiveram baixa (impedem a exclusão). */
async function titulosResponsavelBaixados(nota) {
	return consultar(`
		SELECT r.CODIGO, r.DOCUMENTO FROM ${b.FIN()}.ct_receb r
		 WHERE r.CHAVE_MVTO = 0 AND r.AGRUP_ORIGEM > 0 AND IFNULL(r.VALOR_PAGO, 0) > 0
		   AND r.AGRUP_ORIGEM IN (SELECT AGRUP_DESTINO FROM ${b.FIN()}.ct_receb WHERE CHAVE_MVTO = :nota AND AGRUP_DESTINO > 0)`, { nota });
}

module.exports = { devolverPedidos, titulosResponsavelBaixados, parcelasDoContratoNaNota, notaDeRecebimento, condicaoNotaDoTitulo };
