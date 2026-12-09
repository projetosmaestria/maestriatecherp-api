const b = require('../../financeiro/baixa/banco');
const calculoDados = require('../comissao_calculo/dados');

/*
 * Motor de comissões sobre o pedido — leitura do banco (na transação recebida). O que o cálculo do item precisa vem de
 * comissao_calculo/dados.js (pedido()), o mesmo usado pelos testes de comparação com o desktop.
 */

const n = (v) => Number(v) || 0;
const data = (campo) => `IF(${campo} IS NULL OR ${campo} < '1900-01-01', NULL, DATE_FORMAT(${campo}, '%Y-%m-%d'))`;
// Pedidos que o gerador processa (GeradorComisOrca, ExibirDados): aprovados, faturados e baixados manualmente
const SITUACOES = ['AP', 'AI', 'FP', 'FI', 'BM'];

/** Leitor do cálculo do item (comissao_calculo/dados.js) ligado à transação. */
const leitor = (tx) => calculoDados.criar((sql, repl) => b.consultar(sql, repl, tx), { pri: b.PRI(), pub: b.PUB(), fin: b.FIN() });

/** Pedidos para o gerador: período pela data de baixa, vendedor (em vend_orca), empresas liberadas, códigos. */
async function listarPedidos(tx, { inicio, fim, vendedor = 0, filiais = null, pedidos = null }) {
	const where = ['CO.SITUACAO IN (:situacoes)', 'CO.CODIGO <> 0'];
	const repl = { situacoes: SITUACOES };
	if (inicio) { where.push('CO.DATA_BAIXA >= :inicio'); repl.inicio = inicio; }
	if (fim) { where.push('CO.DATA_BAIXA <= :fim'); repl.fim = fim; }
	if (n(vendedor)) { where.push(`EXISTS (SELECT 1 FROM ${b.PRI()}.vend_orca VO WHERE VO.ORCAMENTO = CO.CODIGO AND VO.VENDEDOR = :vendedor)`); repl.vendedor = n(vendedor); }
	if (filiais) { where.push(filiais.length ? 'CO.FILIAL IN (:filiais)' : '1 = 0'); repl.filiais = filiais; }
	if (pedidos) { where.push(pedidos.length ? 'CO.CODIGO IN (:pedidos)' : '1 = 0'); repl.pedidos = pedidos; }
	return b.consultar(`SELECT CO.CODIGO AS codigo FROM ${b.PRI()}.cad_orca CO WHERE ${where.join(' AND ')} ORDER BY CO.DATA_BAIXA, CO.CODIGO`, repl, tx);
}

/** Cabeçalho do pedido (para a situação e o resultado). null se não existe. */
async function cabecalho(tx, codigo) {
	const [c] = await b.consultar(`SELECT CO.CODIGO AS codigo, CO.FILIAL AS filial, CO.CLIENTE AS cliente, C.NOME AS cliente_nome, CO.VENDEDOR AS vendedor,
		CO.SITUACAO AS situacao, ${data('CO.DATA_BAIXA')} AS data_baixa, IF(TRIM(IFNULL(CO.COD_EXTERNO, '')) IN ('', '0'), 0, 1) AS externo
		FROM ${b.PRI()}.cad_orca CO LEFT JOIN ${b.PUB()}.cad_clie C ON C.CODIGO = CO.CLIENTE WHERE CO.CODIGO = :codigo`, { codigo: n(codigo) }, tx);
	return c || null;
}

/** Comissões gravadas do pedido (comis_gerorca), para o atual × novo. */
function gerorcaGravada(tx, pedidos) {
	if (!pedidos.length) return [];
	return b.consultar(`SELECT COD_PED AS pedido, VEND AS vendedor, TIPO AS tipo, ITEM AS item, CHAVE AS chave, BASE AS base, COMISSAO AS comissao
		FROM ${b.PRI()}.comis_gerorca WHERE COD_PED IN (:pedidos) AND TIPO IN ('P', 'S')`, { pedidos }, tx);
}

/**
 * Notas de venda do pedido cuja transação gera comissão (GeradorComisOrca 1075-1085: pedidos_nf COMP_VEND = V e
 * transação com COMISSAO = S), com todos os pedidos de cada nota.
 */
async function notasDoPedido(tx, pedido) {
	const notas = await b.consultar(`SELECT DISTINCT PN.NF AS nota FROM ${b.PRI()}.pedidos_nf PN
		JOIN ${b.PRI()}.cad_nf CN ON CN.CODIGO = PN.NF
		JOIN ${b.PRI()}.transacoes T ON T.FILIAL = CN.FILIAL AND T.CODIGO = CN.TRANSACAO
		WHERE PN.COMP_VEND = 'V' AND T.COMISSAO = 'S' AND PN.PEDIDO = :pedido ORDER BY PN.NF`, { pedido: n(pedido) }, tx);
	const codigos = notas.map((x) => n(x.nota));
	if (!codigos.length) return [];
	const pedidos = await b.consultar(`SELECT NF AS nota, PEDIDO AS pedido FROM ${b.PRI()}.pedidos_nf WHERE COMP_VEND = 'V' AND NF IN (:codigos) ORDER BY PEDIDO`,
		{ codigos }, tx);
	return codigos.map((nota) => ({ nota, pedidos: [...new Set(pedidos.filter((p) => n(p.nota) === nota).map((p) => n(p.pedido)))] }));
}

/** Itens (produtos e serviços) dos pedidos, na unidade base, para a parte faturada em cada nota. */
async function itensDosPedidos(tx, pedidos) {
	if (!pedidos.length) return [];
	const [prod, serv] = await Promise.all([
		b.consultar(`SELECT ORCAMENTO AS pedido, SEQUENCIA AS item, PRODUTO AS chave, QUANTIDADE * IF(IFNULL(FATOR_QTDE, 0) = 0, 1, FATOR_QTDE) AS quantidade
			FROM ${b.PRI()}.pro_orca WHERE ORCAMENTO IN (:pedidos)`, { pedidos }, tx),
		b.consultar(`SELECT ORCAMENTO AS pedido, SEQUENCIA AS item, SERVICO AS chave, QUANTIDADE AS quantidade FROM ${b.PRI()}.ser_orca WHERE ORCAMENTO IN (:pedidos)`,
			{ pedidos }, tx),
	]);
	return pedidos.map((p) => ({
		pedido: p,
		itens: [...prod.filter((i) => n(i.pedido) === p).map((i) => ({ ...i, tipo: 'P' })), ...serv.filter((i) => n(i.pedido) === p).map((i) => ({ ...i, tipo: 'S' }))],
	}));
}

/** Itens faturados na nota (produtos da venda e serviços), na unidade base. */
async function itensDaNota(tx, nota) {
	const [prod, serv] = await Promise.all([
		b.consultar(`SELECT PRODUTO AS chave, QUANTIDADE * IF(IFNULL(FATOR_QTDE, 0) = 0, 1, FATOR_QTDE) AS quantidade FROM ${b.PRI()}.mvto_produtos
			WHERE TIPO = 'F' AND CHAVE_MVTO = :nota`, { nota: n(nota) }, tx),
		b.consultar(`SELECT SERVICO AS chave, QUANTIDADE AS quantidade FROM ${b.PRI()}.mvto_servicos WHERE CHAVE_MVTO = :nota`, { nota: n(nota) }, tx),
	]);
	return [...prod.map((i) => ({ ...i, tipo: 'P' })), ...serv.map((i) => ({ ...i, tipo: 'S' }))];
}

/** Devoluções do período (GeradorComisOrca, GeraComissaoFaturamento): nota não cancelada de transação de devolução que comissiona. */
async function listarDevolucoes(tx, { inicio, fim, vendedor = 0, filiais = null }) {
	const where = [`N.CANCELADA = 'N'`, `T.TIPO = 'D'`, `((T.REFERENCIAR <> 'S' AND T.COMISSAO = 'S') OR (T.REFERENCIAR = 'S' AND D.COMISSAO = 'S'))`];
	const repl = {};
	if (inicio) { where.push('N.DATA_SAIDA_ENTRADA >= :inicio'); repl.inicio = inicio; }
	if (fim) { where.push('N.DATA_SAIDA_ENTRADA <= :fim'); repl.fim = fim; }
	if (n(vendedor)) { where.push(`EXISTS (SELECT 1 FROM ${b.PRI()}.vend_nf VO WHERE VO.COD_NF = N.CODIGO AND VO.VENDEDOR = :vendedor)`); repl.vendedor = n(vendedor); }
	if (filiais) { where.push(filiais.length ? 'N.FILIAL IN (:filiais)' : '1 = 0'); repl.filiais = filiais; }
	return b.consultar(`SELECT N.CODIGO AS codigo FROM ${b.PRI()}.cad_nf N
		LEFT JOIN ${b.PRI()}.cad_nf ND ON ND.CODIGO = N.NF_DEVOLVIDA
		LEFT JOIN ${b.PRI()}.transacoes T ON T.FILIAL = N.FILIAL AND T.CODIGO = N.TRANSACAO
		LEFT JOIN ${b.PRI()}.transacoes D ON D.FILIAL = ND.FILIAL AND D.CODIGO = ND.TRANSACAO
		WHERE ${where.join(' AND ')} ORDER BY N.FILIAL, N.SERIE, N.NUMERO_NF`, repl, tx);
}

module.exports = { SITUACOES, leitor, listarPedidos, cabecalho, gerorcaGravada, notasDoPedido, itensDosPedidos, itensDaNota, listarDevolucoes };
