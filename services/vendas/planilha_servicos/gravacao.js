const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const regras = require('./regras');
const consulta = require('./consulta');
const { analisar } = require('./analise');

/*
 * Gravação da planilha (btnGravarClick do cadastro e btnExcluirClick da consulta do desktop), em transação.
 *
 * Diferenças do desktop (erros corrigidos):
 * - Tudo numa transação: o desktop gravava a planilha e os itens um a um (e excluía pedidos um a um), e uma falha no
 *   meio deixava a planilha pela metade.
 * - A empresa precisa estar liberada ao usuário e o tipo de recebimento precisa ser dela.
 * - Exclusão: além de NFS-e emitida e lote (como no desktop), pedido já faturado ou em ordem de faturamento impede.
 */

/** Confere empresa (liberada), cliente e tipo de recebimento do cabeçalho. ctx.liberada(filial) → boolean. */
async function conferirCabecalho(cab, ctx, tr) {
	if (!(await ctx.liberada(cab.empresa))) throw new ErroBaixa(403, `A empresa ${cab.empresa} não está liberada para você.`);
	const [e] = await b.consultar(`SELECT FILIAL FROM ${b.PRI()}.empresas WHERE FILIAL = :e`, { e: cab.empresa }, tr);
	if (!e) throw new ErroBaixa(422, `Empresa ${cab.empresa} não encontrada.`);
	const [c] = await b.consultar(`SELECT CODIGO FROM ${b.PUB()}.cad_clie WHERE CODIGO = :c`, { c: cab.cliente }, tr);
	if (!c) throw new ErroBaixa(422, `Cliente ${cab.cliente} não encontrado.`);
	const [t] = await b.consultar(`SELECT CODIGO FROM ${b.FIN()}.tip_rece WHERE FILIAL = :e AND CODIGO = :t`, { e: cab.empresa, t: cab.tipoRecebimento }, tr);
	if (!t) throw new ErroBaixa(422, `O tipo de recebimento ${cab.tipoRecebimento} não é da empresa ${cab.empresa}.`);
}

/** Importa a planilha (cabeçalho + linhas). Alguma linha com erro: nada é gravado (422 com os motivos). */
async function incluir(body, usuario, ctx, { transaction = null } = {}) {
	const cab = regras.normalizarCabecalho(body);
	const linhas = regras.lerLinhas(body);
	await consulta.exigirDisponivel();
	return b.emTransacao(transaction, async (tr) => {
		const previa = await analisar(linhas, tr);
		const comErro = previa.linhas.filter((l) => l.situacao === 'erro');
		if (comErro.length) {
			const exemplos = comErro.slice(0, 5).map((l) => `linha ${l.linha}: ${l.erros.join('; ')}`).join('<br>');
			throw new ErroBaixa(422, `A planilha tem ${comErro.length} linha(s) com erro e não foi importada.<br>${exemplos}`);
		}
		await conferirCabecalho(cab, ctx, tr);
		const id = await b.inserir(`INSERT INTO ${b.PRI()}.importacao_planilha_servicos (NOME_ARQUIVO, CONTRATO, NOVA_FILIAL, ID_USUARIO, ID_FILIAL, ID_CLIENTE,
				ID_TIPRECE, GEROU_PEDIDO, VENCIMENTO, DATA_CADASTRO)
			VALUES (:arquivo, :contrato, :novaFilial, :usuario, :empresa, :cliente, :tipo, 'N', :vencimento, CURRENT_DATE)`, {
			arquivo: cab.arquivo, contrato: cab.contrato || previa.contrato, novaFilial: cab.novaFilial || previa.nova_filial, usuario: usuario.codigo,
			empresa: cab.empresa, cliente: cab.cliente, tipo: cab.tipoRecebimento, vencimento: cab.vencimento,
		}, tr);
		let seq = 0;
		for (const l of previa.linhas) {
			seq += 1;
			await b.inserir(`INSERT INTO ${b.PRI()}.importacao_planilha_servicos_itens (ID_PLANILHA, SEQ, SERVICO, CIDADE, ESTADO, PEDIDO, ITEM_PEDIDO, VALOR,
					ID_SERVICO_SAX, COD_CIDADE_IBGE, CENTRO_CUSTO_ID, PROJETO_ID, CODIGO_SERVICO_MUNICIPIO, CODIGO_BENEFICIO_MUNICIPIO)
				VALUES (:id, :seq, :servico, :cidade, :estado, :pedido, :item, :valor, :servicoSax, :ibge, :centro, :projeto, '', '')`, {
				id, seq, servico: l.servico, cidade: l.cidade, estado: l.estado || null, pedido: l.pedido, item: l.item_pedido, valor: l.valor,
				servicoSax: l.servico_sax, ibge: l.ibge, centro: l.centro_custo_id, projeto: l.projeto_id,
			}, tr);
		}
		return { id, itens: seq, pedidos: previa.resumo.pedidos, total: previa.resumo.total };
	});
}

/** Altera o cabeçalho (empresa, cliente, tipo de recebimento, vencimento) da planilha ainda sem pedidos. */
async function alterar(id, body, usuario, ctx, { transaction = null } = {}) {
	const cab = regras.normalizarCabecalho(body);
	return b.emTransacao(transaction, async (tr) => {
		const { planilha, estado } = await consulta.estado(id, ctx, tr, true);
		const motivos = regras.bloqueios('alterar', estado);
		if (motivos.length) throw new ErroBaixa(409, `Não é possível alterar esta planilha: ${motivos.join('; ')}.`);
		await conferirCabecalho(cab, ctx, tr);
		await b.executar(`UPDATE ${b.PRI()}.importacao_planilha_servicos SET ID_FILIAL = :empresa, ID_CLIENTE = :cliente, ID_TIPRECE = :tipo,
			VENCIMENTO = :vencimento, ID_USUARIO = :usuario WHERE ID_PLANILHA = :id`,
		{ empresa: cab.empresa, cliente: cab.cliente, tipo: cab.tipoRecebimento, vencimento: cab.vencimento, usuario: usuario.codigo, id: planilha.id }, tr);
		return { antes: planilha, depois: { ...planilha, empresa: cab.empresa, cliente: cab.cliente, tipo_recebimento: cab.tipoRecebimento, vencimento: cab.vencimento } };
	});
}

/** Tabelas filhas do pedido apagadas junto (as do desktop). */
const FILHAS_PEDIDO = ['ser_orca', 'par_orca', 'vend_orca'];

/** Exclui a planilha e os pedidos que ela gerou. */
async function excluir(id, ctx, { transaction = null } = {}) {
	return b.emTransacao(transaction, async (tr) => {
		const { planilha, pedidos, estado } = await consulta.estado(id, ctx, tr, true);
		const motivos = regras.bloqueios('excluir', estado);
		if (motivos.length) throw new ErroBaixa(409, `Não é possível excluir esta planilha: ${motivos.join('; ')}.`);
		for (const p of pedidos) {
			for (const t of FILHAS_PEDIDO) await b.executar(`DELETE FROM ${b.PRI()}.${t} WHERE ORCAMENTO = :p`, { p: p.codigo }, tr);
			try {
				await b.executar(`DELETE FROM ${b.PRI()}.cad_orca WHERE CODIGO = :p`, { p: p.codigo }, tr);
			} catch (e) {
				if (/foreign key/i.test(String(e.message || (e.parent && e.parent.message)))) {
					throw new ErroBaixa(409, `O pedido ${p.codigo} tem outros registros ligados (histórico, observações ou movimentos) e não pode ser excluído por aqui. Exclua-o pelo MaestriaTech desktop antes.`);
				}
				throw e;
			}
		}
		await b.executar(`DELETE FROM ${b.PRI()}.importacao_planilha_servicos_itens WHERE ID_PLANILHA = :id`, { id: planilha.id }, tr);
		const apagadas = await b.executar(`DELETE FROM ${b.PRI()}.importacao_planilha_servicos WHERE ID_PLANILHA = :id`, { id: planilha.id }, tr);
		if (!apagadas) throw new ErroBaixa(409, 'A planilha não foi excluída (talvez outra pessoa já tenha excluído). Atualize a lista.');
		return { planilha, pedidos: pedidos.map((p) => p.codigo) };
	});
}

module.exports = { incluir, alterar, excluir, conferirCabecalho };
