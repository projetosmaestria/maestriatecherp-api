const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const titulo = require('../../financeiro/baixa/titulo');
const contasPagar = require('../../financeiro/contas_pagar');
const consulta = require('./consulta');
const regras = require('./regras');

/*
 * Gravação das Informações p/Guia Recolhimento ICMS-ST (btnGravarClick e btnExcluirClick do desktop), numa transação
 * só (o desktop gravava sem transação):
 *
 *   gravar(codigo, corpo, ctx)    grava o ICMS-ST e a alíquota de cada item livre da nota em sped_efd.recuperacao_st
 *                                 (GERADO_POR 'GUIA') e, com "Gerar pagamento", cria o título a pagar (titulo.inserirPagar:
 *                                 em aberto, entra na alçada por gatilho) e liga a ele os itens com valor.
 *   excluirPagamentos(codigo, { titulos }, ctx)   exclui os títulos da guia (todos da nota ou os escolhidos) pela
 *                                 mesma exclusão do Contas a pagar (contasPagar.bloqueiosExclusao + excluir) e zera o
 *                                 valor e o vínculo dos itens ligados a eles.
 *
 * ctx: { filiais (condição para n.FILIAL), empresaLiberada(codigo) → boolean }.
 */

const SPED = consulta.SPED;
const ROTULOS = { valor: 'ICMS-ST', aliquota: 'Alíquota ST' };

/** Confere que os cadastros do pagamento existem (e a empresa está liberada ao usuário). */
async function conferirCadastros(tr, p, ctx) {
	if (!(await ctx.empresaLiberada(p.empresa))) throw new ErroBaixa(403, 'A empresa do pagamento não está liberada para você.');
	const existe = async (sql, params) => (await b.consultar(sql, params, tr)).length > 0;
	const checagens = [
		[existe(`SELECT 1 FROM ${b.PRI()}.empresas WHERE FILIAL = :c`, { c: p.empresa }), 'Empresa do pagamento não encontrada.'],
		[existe(`SELECT 1 FROM ${b.PUB()}.cad_forn WHERE CODIGO = :c`, { c: p.fornecedor }), 'Fornecedor não encontrado.'],
		[existe(`SELECT 1 FROM ${b.FIN()}.tip_rece WHERE CODIGO = :c`, { c: p.tipo_pagamento }), 'Tipo de pagamento não encontrado.'],
		[existe(`SELECT 1 FROM ${b.PRI()}.plano_financeiro WHERE CODIGO = :c`, { c: p.plano }), 'Plano financeiro não encontrado.'],
	];
	if (p.centro) checagens.push([existe(`SELECT 1 FROM ${b.PRI()}.centro_custo WHERE CODIGO = :c`, { c: p.centro }), 'Centro de custo não encontrado.']);
	const resultados = await Promise.all(checagens.map(([prom]) => prom));
	resultados.forEach((ok, i) => { if (!ok) throw new ErroBaixa(422, checagens[i][1]); });
}

/** Grava uma linha da recuperação: altera a existente (mantém a quantidade utilizada) ou cria a da guia. */
async function gravarLinha(tr, nota, l, ligacao) {
	const p = {
		c: nota.codigo, item: l.item, produto: l.produto, data: nota.emissao, qtde: l.atual.quantidade, fv: l.atual.fator_val, fq: l.atual.fator_qtde,
		valor: l.valor, aliq: l.aliquota, lig: ligacao,
	};
	if (l.existe) {
		return b.executar(`UPDATE ${SPED()}.recuperacao_st SET DATA_EMISSAO_ULT = :data, QTDE_ENTRADA = :qtde, FATOR_VAL = :fv, FATOR_QTDE = :fq,
			GERADO_POR = 'GUIA', VALOR_ICMS_ST = :valor, ALIQ_ST_ULT_E = :aliq, LIG_ID_PAGAR = :lig
			WHERE CHAVE_MVTO_ULT = :c AND ITEM = :item AND PRODUTO = :produto AND (GERADO_POR = 'GUIA' OR GERADO_POR = '')`, p, tr);
	}
	return b.inserir(`INSERT INTO ${SPED()}.recuperacao_st (CHAVE_MVTO_ULT, DATA_EMISSAO_ULT, ITEM, PRODUTO, QTDE_ENTRADA, FATOR_VAL, FATOR_QTDE, QTDE_UTILIZADA,
		GERADO_POR, VALOR_ICMS_ST, ALIQ_ST_ULT_E, LIG_ID_PAGAR) VALUES (:c, :data, :item, :produto, :qtde, :fv, :fq, 0, 'GUIA', :valor, :aliq, :lig)`, p, tr);
}

/**
 * Grava a guia da nota. corpo: { itens: [{ item, produto, valor, aliquota }], gerar_pagamento, pagamento: { empresa,
 * fornecedor, tipo_pagamento, plano, centro, lancamento, vencimento, competencia } }. Devolve o resumo, as mudanças
 * para o histórico e o texto do log do desktop.
 */
async function gravar(codigo, corpo = {}, ctx) {
	const gerar = corpo.gerar_pagamento === true || corpo.gerar_pagamento === 'S';
	return b.emTransacao(null, async (tr) => {
		const nota = await consulta.lerNota(codigo, ctx, tr);
		const itens = await consulta.lerItens(nota.codigo, tr, { travar: true });
		const { linhas, total } = regras.prepararGravacao(itens, corpo.itens);
		let codigoTitulo = 0;
		let documento = '';
		if (gerar) {
			const p = regras.normalizarPagamento(corpo.pagamento);
			await conferirCadastros(tr, p, ctx);
			documento = regras.documento(p.competencia);
			codigoTitulo = await titulo.inserirPagar(tr, {
				filial: p.empresa, documento, fornecedor: p.fornecedor, valor: total, data: p.vencimento,
				historico: regras.historico({ competencia: p.competencia, total, nota: nota.rotulo, linhas }),
				plano: p.plano, centro: p.centro, tipoPagamento: p.tipo_pagamento, lancamento: p.lancamento, competencia: p.competencia, parcela: 1,
			});
		}
		const mudancas = [];
		for (const l of linhas) {
			if (!regras.precisaGravar(l)) continue;
			await gravarLinha(tr, nota, l, gerar && l.valor > 0 ? codigoTitulo : 0);
			if (l.mudou || !l.existe) mudancas.push(l);
		}
		const valorTexto = regras.moeda(total);
		const log = gerar
			? `GUIA ICMS_ST - lançamento valor para recolhimento do icms_st.  Valor: ${valorTexto} Gerou o pagamento: Documento: ${documento} Código: ${codigoTitulo} Nota Fiscal: ${nota.rotulo}`
			: `GUIA ICMS_ST - lançamento valor para recolhimento do icms_st.  Valor: ${valorTexto} Nota Fiscal: ${nota.rotulo}`;
		return { nota, total, titulo: codigoTitulo, documento, mudancas, log };
	});
}

/** Antes/depois dos itens alterados, para o log de auditoria (log_alteracao). */
function auditoriaDosItens(mudancas) {
	const antes = {};
	const depois = {};
	const rotulos = {};
	for (const l of mudancas) {
		const chave = `item_${l.item}`;
		rotulos[`${chave}_valor`] = `Item ${l.item} (${l.produto}) ${ROTULOS.valor}`;
		rotulos[`${chave}_aliquota`] = `Item ${l.item} (${l.produto}) ${ROTULOS.aliquota}`;
		antes[`${chave}_valor`] = l.existe ? regras.moeda(l.atual.valor_guia) : '';
		depois[`${chave}_valor`] = regras.moeda(l.valor);
		antes[`${chave}_aliquota`] = l.existe ? String(l.atual.aliquota_guia) : '';
		depois[`${chave}_aliquota`] = String(l.aliquota);
	}
	return { antes, depois, rotulos };
}

/**
 * Exclui os pagamentos da guia (como o btnExcluir do desktop) e zera os itens ligados a eles. `titulos` vazio = todos
 * os da nota. Recusa (409) quando uma nota de saída já usou a recuperação desta nota ou quando algum título não pode
 * ser excluído (baixado, com lançamento em conta, em remessa...). Vínculos com título que já não existe também são
 * zerados (o desktop deixava esses itens travados).
 */
async function excluirPagamentos(codigo, { titulos = [] } = {}, ctx) {
	return b.emTransacao(null, async (tr) => {
		const nota = await consulta.lerNota(codigo, ctx, tr);
		await consulta.lerItens(nota.codigo, tr, { travar: true });
		const pagamentos = await consulta.lerPagamentos(nota.codigo, tr);
		const pedidos = [...new Set((titulos || []).map(Number).filter((n) => n > 0))];
		const fora = pedidos.filter((c) => !pagamentos.some((p) => p.codigo === c));
		if (fora.length) throw new ErroBaixa(422, `O título ${fora.join(', ')} não é um pagamento da guia desta nota.`);
		const alvo = pedidos.length ? pagamentos.filter((p) => pedidos.includes(p.codigo)) : pagamentos;
		const ligacoes = await b.consultar(`SELECT DISTINCT LIG_ID_PAGAR AS c FROM ${SPED()}.recuperacao_st WHERE CHAVE_MVTO_ULT = :n AND LIG_ID_PAGAR <> 0`, { n: nota.codigo }, tr);
		const orfaos = ligacoes.map((l) => Number(l.c)).filter((c) => !pagamentos.some((p) => p.codigo === c));
		if (!alvo.length && !orfaos.length) throw new ErroBaixa(422, 'A nota não tem pagamento gerado pela guia.');

		const [usada] = await b.consultar(`SELECT GROUP_CONCAT(DISTINCT n.NUMERO_NF ORDER BY n.NUMERO_NF SEPARATOR ', ') AS notas
			FROM ${SPED()}.recuperacao_mvto m JOIN ${b.PRI()}.cad_nf n ON n.CODIGO = m.CHAVE_MVTO_SAI
			WHERE m.CHAVE_MVTO_ENT = :n AND n.NUMERO_NF > 0`, { n: nota.codigo }, tr);
		if (usada && usada.notas) {
			throw new ErroBaixa(409, `Não é possível excluir: a nota fiscal ${usada.notas} já utilizou estas informações. Exclua a nota fiscal antes deste procedimento.`);
		}
		const bloqueios = await contasPagar.bloqueiosExclusao(alvo.map((p) => p.codigo), tr);
		if (bloqueios.size) {
			const motivos = [...bloqueios].map(([c, m]) => `título ${c} ${m.join(' e ')}`);
			throw new ErroBaixa(409, `Não é possível excluir: ${motivos.join('; ')}.`);
		}
		try {
			if (alvo.length) await contasPagar.excluir(alvo.map((p) => p.codigo), tr);
		} catch (e) {
			if (e && (e.parent || e).sqlState === '45000') throw new ErroBaixa(409, String((e.parent || e).sqlMessage || e.message));
			throw e;
		}
		const zerar = [...alvo.map((p) => p.codigo), ...(pedidos.length ? [] : orfaos)];
		if (zerar.length) {
			await b.executar(`UPDATE ${SPED()}.recuperacao_st SET VALOR_ICMS_ST = 0, LIG_ID_PAGAR = 0 WHERE CHAVE_MVTO_ULT = :n AND LIG_ID_PAGAR IN (:zerar)`, { n: nota.codigo, zerar }, tr);
		}
		const logs = alvo.map((p) => `GUIA ICMS_ST - CONTAS A PAGAR ${p.codigo} documento: ${p.documento} valor: ${regras.moeda(p.valor)}`);
		return { nota, excluidos: alvo, orfaos_zerados: pedidos.length ? 0 : orfaos.length, logs };
	});
}

module.exports = { gravar, excluirPagamentos, auditoriaDosItens };
