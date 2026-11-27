const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const consulta = require('./consulta');
const regras = require('./regras');

/*
 * Gravações da Pré-Lista de Postagem de Objetos, em transação:
 * - salvar (Gravar do TFrmCadastroPLP): pré-lista nova ou alteração das etiquetas da aberta; troca os itens pelas
 *   etiquetas marcadas (precisa de ao menos uma);
 * - excluir (btnExcluir da consulta): só a aberta; os itens saem em cascata (fk_item_plp_plp);
 * - retirarDaIntegracao ("Excluir selecionados" do cadastro): marca as etiquetas disponíveis com
 *   INTEGRACAO_CORREIOS = 'N', para não aparecerem mais para nenhuma pré-lista.
 * O fechamento nos Correios e o pedido do XML (SIGEP Web) continuam no SAX desktop.
 */

/** Pré-lista nova (id = null) ou alteração da aberta, com as etiquetas (códigos de rastreamento). */
async function salvar(id, etiquetas, ctx) {
	return b.emTransacao(ctx.tr || null, async (tr) => {
		const atual = id ? await consulta.ler(id, ctx, { tr, travar: true }) : null;
		if (atual && !atual.pode_alterar) throw new ErroBaixa(409, `A pré-lista ${atual.id} já foi fechada nos Correios e não pode ser alterada.`);
		const daLista = atual ? (await consulta.etiquetasDaLista(atual.id, tr)).map((e) => e.id) : [];
		const pedidas = [...new Set((Array.isArray(etiquetas) ? etiquetas : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
		// Disponíveis travadas: só as pedidas que ainda não são desta pré-lista
		const novas = pedidas.filter((e) => !daLista.includes(e));
		const livres = novas.length ? (await b.consultar(`SELECT cr.CODIGO AS id FROM ${b.PRI()}.codigo_rastreamento cr JOIN ${b.PRI()}.cad_nf nf ON nf.CODIGO = cr.COD_NF
			WHERE cr.CODIGO IN (:novas) AND ${consulta.CONDICAO_DISPONIVEL(ctx)} FOR UPDATE`, { novas }, tr)).map((x) => Number(x.id)) : [];
		const { validas, recusadas } = regras.conferirEtiquetas(pedidas, { daLista, disponiveis: livres });
		if (recusadas.length) throw new ErroBaixa(409, `Etiqueta(s) que já estão em outra pré-lista ou não estão mais disponíveis: ${recusadas.join(', ')}. Atualize a lista e tente de novo.`);
		if (!validas.length) throw new ErroBaixa(422, 'Nenhuma etiqueta de rastreio foi selecionada.');
		let codigo = atual ? atual.id : 0;
		if (!atual) codigo = await b.inserir(`INSERT INTO ${b.PRI()}.pre_lista_postagem_objetos (DATA_CADASTRO) VALUES (:hoje)`, { hoje: b.agora().data }, tr);
		const sair = daLista.filter((e) => !validas.includes(e));
		const entrar = validas.filter((e) => !daLista.includes(e));
		if (sair.length) await b.executar(`DELETE FROM ${b.PRI()}.item_pre_lista_postagem_objetos WHERE PRE_LISTA_POSTAGEM_OBJETOS_ID = :id AND CODIGO_RASTREAMENTO_ID IN (:sair)`, { id: codigo, sair }, tr);
		for (const e of entrar) {
			await b.executar(`INSERT INTO ${b.PRI()}.item_pre_lista_postagem_objetos (PRE_LISTA_POSTAGEM_OBJETOS_ID, CODIGO_RASTREAMENTO_ID) VALUES (:id, :e)`, { id: codigo, e }, tr);
		}
		const depois = await consulta.ler(codigo, ctx, { tr });
		return { id: Number(codigo), antes: atual ? { ...atual, itens: daLista } : null, depois: { ...depois, itens: validas }, entrar, sair };
	});
}

/** Exclui a pré-lista aberta (os itens saem em cascata). */
async function excluir(id, ctx) {
	return b.emTransacao(ctx.tr || null, async (tr) => {
		const p = await consulta.ler(id, ctx, { tr, travar: true });
		if (!p.pode_alterar) throw new ErroBaixa(409, 'A pré-lista selecionada já foi fechada e não pode ser excluída.');
		const itens = await consulta.etiquetasDaLista(p.id, tr);
		await b.executar(`DELETE FROM ${b.PRI()}.item_pre_lista_postagem_objetos WHERE PRE_LISTA_POSTAGEM_OBJETOS_ID = :id`, { id: p.id }, tr);
		await b.executar(`DELETE FROM ${b.PRI()}.pre_lista_postagem_objetos WHERE ID = :id`, { id: p.id }, tr);
		return { antes: p, itens };
	});
}

/** Retira etiquetas disponíveis da integração com os Correios (INTEGRACAO_CORREIOS = 'N'). */
async function retirarDaIntegracao(etiquetas, ctx) {
	const ids = [...new Set((Array.isArray(etiquetas) ? etiquetas : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
	if (!ids.length) throw new ErroBaixa(422, 'Selecione as etiquetas para retirar da integração.');
	return b.emTransacao(ctx.tr || null, async (tr) => {
		const livres = await b.consultar(`SELECT cr.CODIGO AS id, TRIM(cr.COD_RASTREIO) AS codigo FROM ${b.PRI()}.codigo_rastreamento cr JOIN ${b.PRI()}.cad_nf nf ON nf.CODIGO = cr.COD_NF
			WHERE cr.CODIGO IN (:ids) AND ${consulta.CONDICAO_DISPONIVEL(ctx)} FOR UPDATE`, { ids }, tr);
		const recusadas = ids.filter((i) => !livres.some((l) => Number(l.id) === i));
		if (recusadas.length) throw new ErroBaixa(409, `Só etiquetas disponíveis (sem pré-lista) saem da integração. Recusadas: ${recusadas.join(', ')}.`);
		await b.executar(`UPDATE ${b.PRI()}.codigo_rastreamento SET INTEGRACAO_CORREIOS = 'N' WHERE CODIGO IN (:ids)`, { ids }, tr);
		return { etiquetas: livres.map((l) => ({ id: Number(l.id), codigo: l.codigo || '' })) };
	});
}

module.exports = { salvar, excluir, retirarDaIntegracao };
