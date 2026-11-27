const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const consulta = require('./consulta');
const regras = require('./regras');

/*
 * Gravações da Separação de Faturamento, numa transação com o faturamento e os itens travados (FOR UPDATE):
 *
 * separar (Gravar do TForm_SeparFatur): grava QTDE_SEPARADA dos itens e a situação (cad_nf.SIT_SEPAR). Sem nada
 * separado, tira o faturamento das expedições que ainda aguardam entrega (expedicoes.SITUACAO = 'A'), como o desktop.
 * Faturamento expedido integralmente não é separado.
 *
 * estornar (Estornar situação do TForm_SeparacaoFatur): para o faturamento expedido parcial ou integralmente, tira
 * o faturamento de todas as expedições (inclusive as entregues), zera a quantidade expedida, apaga os produtos
 * expedidos (prod_fatur_exped) e volta a situação da expedição para "não expedido". Com a separação automática da
 * empresa (SEPAR_AUTO_EXPED), tudo volta separado, como o desktop.
 *
 * Diferenças do desktop (erros corrigidos):
 * - no estorno sem separação automática, a situação da separação é recalculada pelas quantidades (o desktop punha
 *   "não separado" mesmo com itens ainda separados);
 * - as quantidades são relidas e travadas na gravação: a separação não passa do disponível se uma expedição for
 *   entregue enquanto a tela está aberta;
 * - a quantidade digitada vai para a unidade base (ver regras.js).
 */

/** Grava a separação dos itens (itens: [{ item, separada }] na unidade da tela). */
async function separar(id, itens, ctx) {
	return b.emTransacao(ctx.tr || null, async (tr) => {
		const fat = await consulta.lerFaturamento(id, ctx, { tr, travar: true });
		if (fat.sit_exped === 'I') throw new ErroBaixa(409, 'Não é possível separar produtos de um faturamento expedido integralmente.');
		const atuais = await consulta.lerItens(fat.id, tr, { travar: true });
		if (!atuais.length) throw new ErroBaixa(422, 'O faturamento não tem produtos para separar.');
		const plano = regras.planejarSeparacao(atuais, itens);
		if (plano.erros.length) throw new ErroBaixa(422, plano.erros.join(' '));
		for (const a of plano.alterados) {
			// O desktop também atualiza a linha "ORIGEM" do mesmo item (quando existe)
			await b.executar(`UPDATE ${b.PRI()}.mvto_produtos SET QTDE_SEPARADA = :q WHERE TIPO IN ('F', 'ORIGEM') AND CHAVE_MVTO = :id AND ITEM = :item`,
				{ q: a.qtde_separada, id: fat.id, item: a.item }, tr);
		}
		let expedicoesRemovidas = [];
		if (plano.situacao === 'N') {
			expedicoesRemovidas = (await consulta.lerExpedicoes(fat.id, tr)).filter((e) => e.situacao === 'A').map((e) => e.codigo);
			if (expedicoesRemovidas.length) {
				await b.executar(`DELETE FROM ${b.PRI()}.fatur_exped WHERE FATUR = :id AND EXPED IN (:ex)`, { id: fat.id, ex: expedicoesRemovidas }, tr);
			}
		}
		await b.executar(`UPDATE ${b.PRI()}.cad_nf SET SIT_SEPAR = :s WHERE CODIGO = :id`, { s: plano.situacao, id: fat.id }, tr);
		return { faturamento: fat, situacao: plano.situacao, alterados: plano.alterados, avisos: plano.avisos, expedicoes_removidas: expedicoesRemovidas };
	});
}

/** Estorna a situação da expedição (só do faturamento expedido parcial ou integralmente). */
async function estornar(id, ctx) {
	return b.emTransacao(ctx.tr || null, async (tr) => {
		const fat = await consulta.lerFaturamento(id, ctx, { tr, travar: true });
		if (!['P', 'I'].includes(fat.sit_exped)) throw new ErroBaixa(409, 'Só o faturamento expedido (parcial ou integralmente) tem a situação de expedição estornada.');
		const expedicoes = await consulta.lerExpedicoes(fat.id, tr);
		await consulta.lerItens(fat.id, tr, { travar: true });
		await b.executar(`DELETE FROM ${b.PRI()}.fatur_exped WHERE FATUR = :id`, { id: fat.id }, tr);
		await b.executar(`UPDATE ${b.PRI()}.mvto_produtos SET QTDE_EXPEDIDA = 0 WHERE TIPO IN ('F', 'ORIGEM') AND CHAVE_MVTO = :id`, { id: fat.id }, tr);
		await b.executar(`DELETE FROM ${b.PRI()}.prod_fatur_exped WHERE FATUR = :id`, { id: fat.id }, tr);
		let situacao;
		if (fat.separacao_automatica) {
			await b.executar(`UPDATE ${b.PRI()}.mvto_produtos SET QTDE_SEPARADA = QUANTIDADE WHERE TIPO IN ('F', 'ORIGEM') AND CHAVE_MVTO = :id`, { id: fat.id }, tr);
			situacao = 'I';
		} else {
			situacao = regras.situacaoSeparacao(await consulta.lerItens(fat.id, tr));
		}
		await b.executar(`UPDATE ${b.PRI()}.cad_nf SET SIT_EXPED = 'N', SIT_SEPAR = :s WHERE CODIGO = :id`, { s: situacao, id: fat.id }, tr);
		return { faturamento: fat, situacao, expedicoes };
	});
}

module.exports = { separar, estornar };
