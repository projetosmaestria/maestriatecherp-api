const b = require('../../financeiro/baixa/banco');
const consulta = require('./consulta');
const { r2 } = require('./regras');

/*
 * Visualizar/imprimir a ordem (VENDAS/RelOrdemFatur.pas do desktop; permissão 330.09): sintetizado por PEDIDO ou por
 * PRODUTO, com ou sem valores, pela quantidade pedida ou separada e pelo custo médio ou o último custo. Por pedido, pode
 * trazer os produtos, as parcelas e os vendedores de cada um; a rentabilidade é valor - custo (e o percentual sobre o
 * valor), como o desktop. A API devolve os dados; o PDF é montado no front.
 */

const n = (v) => Number(v) || 0;
const txt = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? '')).trim();
const DATA = (c) => `IF(${c} > '1900-01-01', DATE_FORMAT(${c}, '%Y-%m-%d'), NULL)`;
const percentual = (valor, custo) => (n(valor) > 0 ? r2(((n(valor) - n(custo)) / n(valor)) * 100) : 0);

/** Opções do relatório (as da janela do desktop). */
function opcoesRelatorio(q = {}) {
	const por = q.por === 'produto' ? 'produto' : 'pedido';
	return {
		por,
		valores: q.valores !== 'N',
		quantidade: q.quantidade === 'separada' ? 'separada' : 'pedida',
		custo: q.custo === 'ultimo' ? 'ultimo' : 'medio',
		rentabilidade: q.rentabilidade === '1' || q.rentabilidade === 'S',
		// Só por pedido (o desktop desmarca e bloqueia por produto)
		produtos: por === 'pedido' && (q.produtos === '1' || q.produtos === 'S'),
		parcelas: por === 'pedido' && (q.parcelas === '1' || q.parcelas === 'S'),
		vendedores: por === 'pedido' && (q.vendedores === '1' || q.vendedores === 'S'),
	};
}

const linhaProduto = (l) => ({
	produto: n(l.produto), codigo_barras: txt(l.codigo_barras), referencia: txt(l.referencia), descricao: txt(l.descricao),
	unidade: txt(l.unidade), quantidade: r2(l.quantidade), total: r2(l.total), custo: r2(l.custo), peso: r2(l.peso),
	rentabilidade: r2(n(l.total) - n(l.custo)), percentual: percentual(l.total, l.custo),
});

async function porPedido(codigo, o, qtd, custo, t) {
	const pedidos = await b.consultar(`SELECT P.FILIAL empresa, IFNULL(E.NOME_REDUZ, '') empresa_nome, ${DATA('P.DATA_PEDIDO')} data, P.CODIGO codigo,
			P.TOTAL_GERAL total, P.PESO_LIQUIDO peso, SUM(PO.${custo} * PO.QUANTIDADE) custo, P.CLIENTE cliente, IFNULL(C.NOME, '') cliente_nome
		FROM ${b.PRI()}.cad_orca P
		LEFT JOIN ${b.PRI()}.pro_orca PO ON PO.ORCAMENTO = P.CODIGO
		LEFT JOIN ${b.PRI()}.empresas E ON E.FILIAL = P.FILIAL
		LEFT JOIN ${b.PUB()}.cad_clie C ON C.CODIGO = P.CLIENTE
		LEFT JOIN ${b.PUB()}.clientes_subregiao CS ON CS.CLIENTE = P.CLIENTE
		LEFT JOIN ${b.PUB()}.subregioes SR ON SR.CODIGO = CS.SUBREGIAO
		WHERE P.ORDEM_FATUR = :codigo
		GROUP BY P.CODIGO
		ORDER BY MIN(SR.REGIAO), MIN(CS.SUBREGIAO), MIN(CS.PRIOR), P.DATA_PEDIDO DESC, P.CODIGO DESC`, { codigo }, t);
	const ids = pedidos.map((p) => n(p.codigo));
	const agrupar = (linhas) => linhas.reduce((m, l) => m.set(n(l.pedido), [...(m.get(n(l.pedido)) || []), l]), new Map());
	const [produtos, parcelas, vendedores] = ids.length ? await Promise.all([
		o.produtos ? b.consultar(`SELECT PO.ORCAMENTO pedido, PO.SEQUENCIA sequencia, PO.PRODUTO produto, IFNULL(P.DESCRICAO, '') descricao,
				IFNULL(PO.UNIDADE, '') unidade, PO.${qtd} quantidade,
				((PO.${qtd} * PO.UNITARIO) - IF(PO.QUANTIDADE <> 0, (PO.DESCONTO / PO.QUANTIDADE) * PO.${qtd}, 0)) total,
				(PO.${custo} * PO.${qtd}) custo, (PO.${qtd} * (P.PESO * PO.FATOR_QTDE)) peso
			FROM ${b.PRI()}.pro_orca PO LEFT JOIN ${b.PUB()}.cad_prod P ON P.CODIGO = PO.PRODUTO
			WHERE PO.ORCAMENTO IN (:ids) AND PO.APROVADO IN ('A', 'C', 'G', 'P', 'D') ORDER BY PO.ORCAMENTO, PO.SEQUENCIA`, { ids }, t) : [],
		o.parcelas ? b.consultar(`SELECT PO.ORCAMENTO pedido, PO.PARCELA parcela, PO.VALOR valor, ${DATA('PO.VENCIMENTO')} vencimento, IFNULL(T.NOME, '') tipo
			FROM ${b.PRI()}.par_orca PO LEFT JOIN ${b.FIN()}.tip_rece T ON T.CODIGO = PO.TIPO_RECEB
			WHERE PO.ORCAMENTO IN (:ids) ORDER BY PO.ORCAMENTO, PO.PARCELA`, { ids }, t) : [],
		o.vendedores ? b.consultar(`SELECT VO.ORCAMENTO pedido, VO.SEQ seq, VO.VENDEDOR vendedor, IFNULL(V.NOME, '') nome
			FROM ${b.PRI()}.vend_orca VO LEFT JOIN ${b.PUB()}.cad_vend V ON V.CODIGO = VO.VENDEDOR
			WHERE VO.ORCAMENTO IN (:ids) ORDER BY VO.ORCAMENTO, VO.SEQ`, { ids }, t) : [],
	]) : [[], [], []];
	const prodPor = agrupar(produtos);
	const parcPor = agrupar(parcelas);
	const vendPor = agrupar(vendedores);
	return pedidos.map((p) => ({
		empresa: `${String(n(p.empresa)).padStart(3, '0')}/${txt(p.empresa_nome)}`,
		codigo: n(p.codigo), data: p.data, cliente: `${n(p.cliente)}/${txt(p.cliente_nome)}`,
		peso: r2(p.peso), total: r2(p.total), custo: r2(p.custo),
		rentabilidade: r2(n(p.total) - n(p.custo)), percentual: percentual(p.total, p.custo),
		produtos: (prodPor.get(n(p.codigo)) || []).map(linhaProduto),
		parcelas: (parcPor.get(n(p.codigo)) || []).map((x) => ({ parcela: n(x.parcela), valor: r2(x.valor), vencimento: x.vencimento, tipo: txt(x.tipo) })),
		vendedores: (vendPor.get(n(p.codigo)) || []).map((x) => ({ seq: n(x.seq), vendedor: `${n(x.vendedor)} / ${txt(x.nome)}` })),
	}));
}

async function porProduto(codigo, qtd, custo, t) {
	const linhas = await b.consultar(`SELECT PO.PRODUTO produto, IFNULL(P.NUM_FABRICANTE, '') codigo_barras, IFNULL(P.NUM_ORIGINAL, '') referencia,
			IFNULL(P.DESCRICAO, '') descricao, IFNULL(PO.UNIDADE, '') unidade, SUM(PO.${qtd}) quantidade,
			SUM((PO.${qtd} * PO.UNITARIO) - IF(PO.QUANTIDADE <> 0, (PO.DESCONTO / PO.QUANTIDADE) * PO.${qtd}, 0)) total,
			SUM(PO.${custo} * PO.${qtd}) custo, SUM(PO.${qtd} * (P.PESO * PO.FATOR_QTDE)) peso
		FROM ${b.PRI()}.pro_orca PO
		LEFT JOIN ${b.PRI()}.cad_orca O ON O.CODIGO = PO.ORCAMENTO
		LEFT JOIN ${b.PUB()}.cad_prod P ON P.CODIGO = PO.PRODUTO
		WHERE O.ORDEM_FATUR = :codigo AND PO.APROVADO IN ('A', 'C', 'G', 'P', 'D')
		GROUP BY PO.PRODUTO, PO.ITEM_UNID ORDER BY P.DESCRICAO`, { codigo }, t);
	return linhas.map(linhaProduto);
}

/** Dados do relatório: { ordem, opcoes, linhas, totais }. */
async function gerar(codigo, q = {}, req = null, t = null) {
	const ordem = await consulta.lerOuFalhar(codigo, req, t);
	const o = opcoesRelatorio(q);
	const qtd = o.quantidade === 'separada' ? 'QTDE_SEPARADA' : 'QUANTIDADE';
	const custo = o.custo === 'ultimo' ? 'ULT_CUSTO' : 'CUSTO_MEDIO';
	const linhas = o.por === 'produto' ? await porProduto(ordem.codigo_real, qtd, custo, t) : await porPedido(ordem.codigo_real, o, qtd, custo, t);
	const soma = (c) => r2(linhas.reduce((s, l) => s + n(l[c]), 0));
	const totais = { peso: soma('peso'), total: soma('total'), custo: soma('custo'), rentabilidade: soma('rentabilidade') };
	totais.percentual = totais.total > 0 ? r2((totais.rentabilidade / totais.total) * 100) : 0;
	return {
		ordem: {
			codigo: ordem.codigo, codigo_real: ordem.codigo_real, data_cadastro: ordem.data_cadastro, hora_cadastro: ordem.hora_cadastro,
			empresa_nome: ordem.empresa_nome, situacao_nome: ordem.situacao_nome,
		},
		opcoes: o,
		linhas,
		totais,
	};
}

module.exports = { opcoesRelatorio, gerar };
