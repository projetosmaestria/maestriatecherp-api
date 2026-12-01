/*
 * Estatísticas da tela Vendas > Relatórios gerenciais > Ocorrências da separação, montadas a partir das linhas
 * agregadas pelo SQL (controllers/vendas/separacao_ocorrencia.js). Sem banco: testado em test/vendas/.
 *
 * Definições (as mesmas mostradas na tela):
 *   leituras aceitas = soma de separacao_sessao.LEITURAS das sessões do período
 *   tentativas       = leituras aceitas + ocorrências gravadas nas sessões (separacao_sessao.OCORRENCIAS)
 *   taxa de erro     = ocorrências ÷ tentativas (em %). Quando há ocorrências sem sessão (ou mais ocorrências do que
 *                      a sessão contou), o denominador nunca fica menor que leituras aceitas + ocorrências.
 *   Com filtros que só existem nas ocorrências (tipo, produto, texto, filtro avançado), o numerador são as ocorrências
 *   filtradas e o denominador continua sendo todas as leituras feitas: "quanto das leituras teve esse problema".
 */

const TIPOS = {
	NAO_ENCONTRADO: 'Código não encontrado',
	FORA_DO_PEDIDO: 'Item fora do pedido',
	ACIMA_DO_VENDIDO: 'Acima do vendido',
	LOTE_SERIE: 'Lote / série',
	PRODUTO_INATIVO: 'Produto inativo',
	// Conferência do recebimento (pedido de compra)
	AVARIA: 'Avaria',
	FALTA: 'Falta no recebimento',
	OUTRO: 'Outro',
};

const RESULTADOS = { A: 'Em andamento', I: 'Completa', P: 'Parcial', C: 'Cancelada' };

// Separação do pedido de venda (SAX Separação e aplicativo) ou conferência do recebimento do pedido de compra
const TIPOS_PEDIDO = { V: 'Venda (separação)', C: 'Compra (conferência do recebimento)' };

const num = (v) => Number(v) || 0;
const arred = (v, casas = 2) => Math.round(v * 10 ** casas) / 10 ** casas;

/** Taxa de erro em % (0 a 100, duas casas). */
function taxaErro(ocorrencias, leituras, ocorrenciasSessoes = ocorrencias) {
	const oc = num(ocorrencias);
	const denominador = Math.max(num(leituras) + num(ocorrenciasSessoes), num(leituras) + oc);
	return denominador > 0 ? arred((oc / denominador) * 100) : 0;
}

// Na conferência do recebimento (compra), "acima do vendido" é acima do pedido
const rotuloTipo = (tipo, tipoPedido) => (tipoPedido === 'C' && tipo === 'ACIMA_DO_VENDIDO' ? 'Acima do pedido' : TIPOS[tipo] || (tipo ? String(tipo) : 'Outro'));

/**
 * Junta as consultas em um resumo.
 *   sessoes: { sessoes, leituras, ocorrencias }                         (agregado de separacao_sessao)
 *   totalOcorrencias: número de ocorrências com todos os filtros
 *   porTipo: [{ tipo, qtd }]
 *   produtos: [{ produto, descricao, referencia, qtd, colaboradores, pedidos, ultima }]   (agregado por produto)
 *   produtosTipos: [{ produto, tipo, qtd }]
 *   colabOcorrencias: [{ usuario, nome, apelido, qtd, ultima }]
 *   colabSessoes: [{ usuario, nome, apelido, sessoes, leituras, ocorrencias }]
 *   diasOcorrencias: [{ dia, qtd }], diasSessoes: [{ dia, leituras, ocorrencias }]
 */
function montarResumo({ sessoes = {}, totalOcorrencias = 0, porTipo = [], produtos = [], produtosTipos = [], colabOcorrencias = [], colabSessoes = [], diasOcorrencias = [], diasSessoes = [], limite = 10, filtrosSoOcorrencia = false, tipoPedido = '' } = {}) {
	const totais = {
		sessoes: num(sessoes.sessoes),
		leituras: num(sessoes.leituras),
		ocorrencias: num(totalOcorrencias),
	};
	totais.tentativas = Math.max(totais.leituras + num(sessoes.ocorrencias), totais.leituras + totais.ocorrencias);
	totais.taxa_erro = taxaErro(totais.ocorrencias, totais.leituras, sessoes.ocorrencias);
	totais.media_por_sessao = totais.sessoes ? arred(totais.ocorrencias / totais.sessoes) : 0;

	const tipos = porTipo
		.map((t) => ({ tipo: t.tipo, rotulo: rotuloTipo(t.tipo, tipoPedido), qtd: num(t.qtd) }))
		.filter((t) => t.qtd > 0)
		.sort((a, b) => b.qtd - a.qtd || a.rotulo.localeCompare(b.rotulo));
	tipos.forEach((t) => { t.percentual = totais.ocorrencias ? arred((t.qtd / totais.ocorrencias) * 100, 1) : 0; });

	// Produtos (já agregados por produto no SQL) com a quebra por tipo
	const tiposDoProduto = new Map();
	for (const linha of produtosTipos) {
		const chave = num(linha.produto);
		if (!tiposDoProduto.has(chave)) tiposDoProduto.set(chave, []);
		tiposDoProduto.get(chave).push({ tipo: linha.tipo, rotulo: rotuloTipo(linha.tipo, tipoPedido), qtd: num(linha.qtd) });
	}
	const rankingProdutos = produtos
		.filter((p) => num(p.produto) > 0) // código não encontrado não é um item
		.map((p) => ({
			produto: num(p.produto), descricao: String(p.descricao || '').trim(), referencia: String(p.referencia || '').trim(),
			ocorrencias: num(p.qtd), colaboradores: num(p.colaboradores), pedidos: num(p.pedidos), ultima: p.ultima ? String(p.ultima) : null,
		}))
		.sort((a, b) => b.ocorrencias - a.ocorrencias || String(b.ultima || '').localeCompare(String(a.ultima || '')) || a.produto - b.produto)
		.slice(0, limite)
		.map((p) => ({
			...p,
			percentual: totais.ocorrencias ? arred((p.ocorrencias / totais.ocorrencias) * 100, 1) : 0,
			tipos: (tiposDoProduto.get(p.produto) || []).filter((t) => t.qtd > 0).sort((a, b) => b.qtd - a.qtd),
		}));

	// Colaboradores: ocorrências (com todos os filtros) + leituras das sessões dele
	const porColab = new Map();
	const colab = (linha) => {
		const chave = num(linha.usuario);
		if (!porColab.has(chave)) {
			porColab.set(chave, { usuario: chave, nome: '', apelido: '', sessoes: 0, leituras: 0, ocorrencias_sessoes: 0, ocorrencias: 0, ultima: null });
		}
		const c = porColab.get(chave);
		if (!c.nome && linha.nome) c.nome = String(linha.nome).trim();
		if (!c.apelido && linha.apelido) c.apelido = String(linha.apelido).trim();
		return c;
	};
	for (const linha of colabSessoes) {
		const c = colab(linha);
		c.sessoes += num(linha.sessoes);
		c.leituras += num(linha.leituras);
		c.ocorrencias_sessoes += num(linha.ocorrencias);
	}
	for (const linha of colabOcorrencias) {
		const c = colab(linha);
		c.ocorrencias += num(linha.qtd);
		if (linha.ultima && (!c.ultima || String(linha.ultima) > String(c.ultima))) c.ultima = String(linha.ultima);
	}
	const rankingColaboradores = [...porColab.values()]
		.map((c) => {
			const { ocorrencias_sessoes: ocSessoes, ...resto } = c;
			// Com filtros que só valem para as ocorrências (tipo, produto...), quem não teve nenhuma sai do ranking
			return { ...resto, taxa_erro: taxaErro(c.ocorrencias, c.leituras, ocSessoes) };
		})
		.filter((c) => c.ocorrencias > 0 || (!filtrosSoOcorrencia && c.sessoes > 0))
		.sort((a, b) => b.ocorrencias - a.ocorrencias || b.taxa_erro - a.taxa_erro || a.usuario - b.usuario)
		.slice(0, limite);

	// Evolução por dia (todos os dias com sessão ou ocorrência)
	const dias = new Map();
	const dia = (d) => {
		const chave = String(d).slice(0, 10);
		if (!dias.has(chave)) dias.set(chave, { dia: chave, ocorrencias: 0, leituras: 0, ocorrencias_sessoes: 0 });
		return dias.get(chave);
	};
	diasOcorrencias.forEach((l) => { dia(l.dia).ocorrencias += num(l.qtd); });
	diasSessoes.forEach((l) => { const d = dia(l.dia); d.leituras += num(l.leituras); d.ocorrencias_sessoes += num(l.ocorrencias); });
	const evolucao = [...dias.values()]
		.sort((a, b) => a.dia.localeCompare(b.dia))
		.map(({ ocorrencias_sessoes: ocSessoes, ...d }) => ({ ...d, taxa_erro: taxaErro(d.ocorrencias, d.leituras, ocSessoes) }));

	return { totais, por_tipo: tipos, produtos: rankingProdutos, colaboradores: rankingColaboradores, evolucao, filtros_so_ocorrencia: !!filtrosSoOcorrencia };
}

module.exports = { montarResumo, taxaErro, rotuloTipo, TIPOS, RESULTADOS, TIPOS_PEDIDO };
