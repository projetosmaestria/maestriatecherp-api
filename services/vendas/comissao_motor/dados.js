const b = require('../../financeiro/baixa/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const regras = require('./regras');

/*
 * Motor de comissões sobre o faturamento — leitura do banco. Tudo na transação recebida (a nota é travada com FOR UPDATE
 * antes da leitura, em index.js). Colunas que nem toda base tem (cortesia/garantia/repasse da transação, cliente do
 * vendedor) são conferidas uma vez por execução.
 */

const n = (v) => Number(v) || 0;
const t = (v) => String(v ?? '').trim().toUpperCase();
const PARAMETROS = ['TIPO_PGTO_COMIS', 'LIBER_COMIS', 'LIBERAR_COMIS_REPASSE', 'BASE_COMIS', 'COMISSAO_VALOR_BRUTO_ITEM', 'COMISSAO_POR_FAIXA_DE_VALOR',
	'PERIODO_COMISSAO_FAIXA_VALORES', 'COMIS_ORC', 'COMISSAO_PEDIDO_FATURAMENTO'];
const MARCAS_TRANSACAO = ['COMIS_CORTESIA_PROD', 'COMIS_GARANTIA_PROD', 'COMIS_REPASSE_PROD', 'COMIS_CORTESIA_SERV', 'COMIS_GARANTIA_SERV', 'COMIS_REPASSE_SERV'];
const data = (campo) => `IF(${campo} IS NULL OR ${campo} < '1900-01-01', NULL, DATE_FORMAT(${campo}, '%Y-%m-%d'))`;

async function colunasDe(tx, sufixo, tabela, lista) {
	const banco = `${bancoEmpresa.prefixo()}_${sufixo}`;
	const linhas = await b.consultar(`SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = :tabela AND COLUMN_NAME IN (:lista)`,
		{ banco, tabela, lista }, tx);
	return new Set(linhas.map((l) => String(l.c).toUpperCase()));
}

/** Contexto da execução: parâmetros do sistema, regras preparadas e colunas opcionais. */
async function contexto(tx) {
	const cp = await colunasDe(tx, 'principal', 'parametros', PARAMETROS);
	const campos = PARAMETROS.filter((c) => cp.has(c));
	const [p] = campos.length ? await b.consultar(`SELECT ${campos.join(', ')} FROM ${b.PRI()}.parametros LIMIT 1`, {}, tx) : [{}];
	const parametros = Object.fromEntries(PARAMETROS.map((c) => [c, t((p || {})[c])]));
	const [lista, itens, faixas] = await Promise.all([
		b.consultar(`SELECT * FROM ${b.PRI()}.regras_comis`, {}, tx),
		b.consultar(`SELECT REGRA, TIPO, COD_ITEM, AUX FROM ${b.PRI()}.itens_regra_comis`, {}, tx),
		b.consultar(`SELECT REGRA_COMISSAO_ID, PERCENTUAL_COMISSAO, VALOR_ATE FROM ${b.PRI()}.faixa_valores_regra_comissao`, {}, tx).catch(() => []),
	]);
	const marcas = await colunasDe(tx, 'principal', 'transacoes', MARCAS_TRANSACAO);
	const clienteDoVendedor = (await colunasDe(tx, 'publico', 'cad_vend', ['CLIENTE_ID'])).has('CLIENTE_ID');
	return { parametros, catalogo: regras.preparar(lista, itens, faixas), marcas, clienteDoVendedor };
}

/**
 * Nota que o gerador processa (cad_nf N, transação T, transação da nota de origem D): só a devolução que referencia herda
 * a comissão da origem (D27/D28); as demais seguem a própria transação. Usada também pela listagem da tela do gerador.
 */
const CONDICAO_TRANSACAO = `((NOT (T.REFERENCIAR = 'S' AND T.TIPO = 'D') AND T.COMISSAO = 'S') OR (T.REFERENCIAR = 'S' AND T.TIPO = 'D' AND D.COMISSAO = 'S'))`;

/** Notas para o gerador: período pela data de saída, vendedor opcional (como a tela do desktop), empresas liberadas. */
async function listarNotas(tx, { inicio, fim, vendedor = 0, filiais = null, notas = null }) {
	const where = [CONDICAO_TRANSACAO];
	const repl = {};
	if (inicio) { where.push('N.DATA_SAIDA_ENTRADA >= :inicio'); repl.inicio = inicio; }
	if (fim) { where.push('N.DATA_SAIDA_ENTRADA <= :fim'); repl.fim = fim; }
	if (n(vendedor)) { where.push(`EXISTS (SELECT 1 FROM ${b.PRI()}.vend_nf VO WHERE VO.COD_NF = N.CODIGO AND VO.VENDEDOR = :vendedor)`); repl.vendedor = n(vendedor); }
	if (filiais) { where.push(filiais.length ? 'N.FILIAL IN (:filiais)' : '1 = 0'); repl.filiais = filiais; }
	if (notas) { where.push(notas.length ? 'N.CODIGO IN (:notas)' : '1 = 0'); repl.notas = notas; }
	return b.consultar(`SELECT N.CODIGO AS codigo FROM ${b.PRI()}.cad_nf N
		LEFT JOIN ${b.PRI()}.cad_nf ND ON ND.CODIGO = N.NF_DEVOLVIDA
		LEFT JOIN ${b.PRI()}.transacoes T ON T.FILIAL = N.FILIAL AND T.CODIGO = N.TRANSACAO
		LEFT JOIN ${b.PRI()}.transacoes D ON D.FILIAL = ND.FILIAL AND D.CODIGO = ND.TRANSACAO
		WHERE ${where.join(' AND ')} ORDER BY N.FILIAL, N.SERIE, N.NUMERO_NF`, repl, tx);
}

/** Parcelas da nota no conjunto único do motor (D13): sem agrupamento e lançadas a partir da emissão. */
async function parcelas(tx, nota, emissao, { cheques = false, repasse = false } = {}) {
	const todas = await b.consultar(`SELECT CODIGO AS codigo, PARCELA AS parcela, VALOR AS valor, IFNULL(VALOR_PAGO, 0) AS valor_pago, PARCIAL AS parcial,
		${data('DATA_PGTO')} AS data_pgto, ${data('VENCIMENTO')} AS vencimento, IFNULL(TIPO_RECEBIMENTO, 0) AS tipo_recebimento,
		${data('DATA_LANCAMENTO')} AS data_lancamento, IFNULL(AGRUP_ORIGEM, 0) AS agrupamento
		FROM ${b.FIN()}.ct_receb WHERE CHAVE_MVTO = :nota ORDER BY PARCELA, CODIGO`, { nota }, tx);
	const semAgrupamento = todas.filter((p) => !n(p.agrupamento));
	const validas = semAgrupamento.filter((p) => !emissao || (p.data_lancamento && p.data_lancamento >= emissao));
	let chequePendente = false;
	if (cheques && semAgrupamento.length) {
		const lista = await b.consultar(`SELECT CC.CT_PAGAR_RECEB AS titulo, CC.CHEQ_EMIT_RECEB AS cheque, IFNULL(CR.RECEB_SUBST, 0) AS subst,
			CR.SITUACAO AS situacao, MC.CONCILIADO AS conciliado
			FROM ${b.FIN()}.contas_cheques CC LEFT JOIN ${b.FIN()}.cheques CR ON CR.CODIGO = CC.CHEQ_EMIT_RECEB
			LEFT JOIN ${b.FIN()}.mv_conta MC ON MC.CODIGO = CR.CHAVE_MVTO
			WHERE CC.PAGAR_RECEB = 'R' AND CC.EMIT_RECEB = 'R' AND CC.CT_PAGAR_RECEB IN (:titulos) ORDER BY CC.CHEQ_EMIT_RECEB`,
		{ titulos: semAgrupamento.map((p) => p.codigo) }, tx);
		const pendentes = lista.filter((c) => t(c.conciliado) !== 'S' && !(repasse && t(c.situacao) === 'P'));
		chequePendente = pendentes.length > 0;
		const subst = [...new Set(pendentes.map((c) => n(c.subst)).filter(Boolean))];
		const pagos = subst.length ? await b.consultar(`SELECT CODIGO AS codigo, ${data('DATA_PGTO')} AS data_pgto FROM ${b.FIN()}.ct_receb
			WHERE CODIGO IN (:subst) AND IFNULL(VALOR_PAGO, 0) > 0`, { subst }, tx) : [];
		const pagoEm = new Map(pagos.map((p) => [n(p.codigo), p.data_pgto]));
		for (const p of validas) {
			const doTitulo = pendentes.filter((c) => n(c.titulo) === n(p.codigo));
			// Como o desktop: olha o primeiro cheque pendente do título; substituído por título pago libera na data dele
			p.cheque = { pendente: doTitulo.length > 0, substituto_pago: doTitulo.length ? (pagoEm.get(n(doTitulo[0].subst)) || null) : null };
		}
	}
	return { validas, emAberto: semAgrupamento.filter((p) => !(n(p.valor_pago) > 0)).length, chequePendente };
}

/** Comissões gravadas da nota (para conferir pagamento, mostrar "atual" e auditar). */
async function comissoesGravadas(tx, nota) {
	const [pgto, ger] = await Promise.all([
		b.consultar(`SELECT CODIGO AS codigo, VEND AS vendedor, COD_REC AS cod_rec, ${data('VENCIMENTO')} AS vencimento, BASE AS base, COMISSAO AS comissao,
			IFNULL(comis_paga, 0) AS comissao_paga, ${data('DATA_PGTO')} AS data_pgto, LIBERADO AS liberado, ${data('DATA_LIB')} AS data_lib, TIPO_LIB AS tipo_lib
			FROM ${b.PRI()}.comis_pgto WHERE COD_NF = :nota ORDER BY VEND, COD_REC`, { nota }, tx),
		b.consultar(`SELECT VEND AS vendedor, COUNT(*) AS linhas, IFNULL(SUM(BASE), 0) AS base, IFNULL(SUM(COMISSAO), 0) AS comissao
			FROM ${b.PRI()}.comis_ger WHERE COD_NF = :nota GROUP BY VEND`, { nota }, tx),
	]);
	return { pagamentos: pgto.map((p) => ({ ...p, paga: !!(p.data_pgto || n(p.comissao_paga)) })), itens: ger };
}

/** Créditos ao cliente gerados por regra de comissão numa nota (identificados pelo histórico, como o desktop grava). */
function creditosDaNota(tx, nota) {
	return b.consultar(`SELECT CODIGO AS codigo, CLIENTE AS cliente, VALOR AS valor, CREDITO_DEBITO AS tipo FROM ${b.FIN()}.cred_clie
		WHERE NOTA_ID = :nota AND CONVERT(HISTORICO USING latin1) LIKE '%Regra Comiss%' ORDER BY CODIGO`, { nota }, tx);
}

/**
 * Nota com vários pedidos (faturamento de saída, etapa 3, decisão 5 de 06/12/2026): cada item da nota recebe os
 * vendedores do pedido de onde veio (`vendedores`), para a comissão de cada item seguir o vendedor do pedido de origem.
 * Ligação exata: o faturar pedido grava os itens da nota (mvto_produtos/mvto_servicos.ITEM 1, 2, 3...) e os vínculos
 * (itens_ped_fatur, CODIGO crescente) na mesma ordem, pedido a pedido (gravacao.js), então o k-ésimo vínculo de produto é
 * o item k da nota (idem para serviços). Vale quando a quantidade de vínculos é a de itens e o produto/serviço de cada
 * posição confere; senão (nota gravada por outro caminho, como o desktop), o item é achado pelo produto/serviço, primeiro
 * com a mesma quantidade e depois pelo código. Sem vínculo (nota de um pedido só, nota manual, ou item que não se acha),
 * o item fica sem a lista e vale para todos os vendedores da nota, como antes. Altera as listas recebidas.
 */
async function vendedoresDosItens(tx, nota, produtos, servicos) {
	const pedidos = await b.consultar(`SELECT DISTINCT PEDIDO AS pedido FROM ${b.PRI()}.pedidos_nf WHERE NF = :nota AND COMP_VEND = 'V'`, { nota }, tx).catch(() => []);
	const codigos = pedidos.map((x) => n(x.pedido)).filter(Boolean);
	if (codigos.length < 2) return;
	const [vinculos, vend, cab] = await Promise.all([
		b.consultar(`SELECT I.PEDIDO AS pedido, I.PROD_SERV AS tipo, I.QTDE_MOV AS quantidade, IF(I.PROD_SERV = 'S', S.SERVICO, P.PRODUTO) AS chave
			FROM ${b.PRI()}.itens_ped_fatur I
			LEFT JOIN ${b.PRI()}.pro_orca P ON I.PROD_SERV <> 'S' AND P.ORCAMENTO = I.PEDIDO AND P.SEQUENCIA = I.SEQUENCIA
			LEFT JOIN ${b.PRI()}.ser_orca S ON I.PROD_SERV = 'S' AND S.ORCAMENTO = I.PEDIDO AND S.SEQUENCIA = I.SEQUENCIA
			WHERE I.FATUR = :nota AND I.COMP_VEND = 'V' ORDER BY I.CODIGO`, { nota }, tx),
		b.consultar(`SELECT ORCAMENTO AS pedido, VENDEDOR AS vendedor FROM ${b.PRI()}.vend_orca WHERE ORCAMENTO IN (:codigos) ORDER BY ORCAMENTO, SEQ`, { codigos }, tx).catch(() => []),
		b.consultar(`SELECT CODIGO AS pedido, VENDEDOR AS vendedor FROM ${b.PRI()}.cad_orca WHERE CODIGO IN (:codigos)`, { codigos }, tx),
	]);
	const doPedido = new Map(codigos.map((c) => [c, []]));
	for (const v of vend) if (n(v.vendedor) && doPedido.has(n(v.pedido))) doPedido.get(n(v.pedido)).push(n(v.vendedor));
	for (const c of cab) if (doPedido.has(n(c.pedido)) && !doPedido.get(n(c.pedido)).length && n(c.vendedor)) doPedido.get(n(c.pedido)).push(n(c.vendedor));
	const aplicar = (it, v) => {
		const lista = doPedido.get(n(v.pedido)) || [];
		if (lista.length) it.vendedores = [...new Set(lista)];
	};
	const tipoDe = (v) => String(v.tipo || 'P').toUpperCase();
	// Ligação exata pela posição (mesma ordem de gravação dos itens e dos vínculos)
	const porPosicao = (tipo, itens, campo) => {
		const doTipo = vinculos.filter((v) => tipoDe(v) === tipo);
		const ordenados = [...itens].sort((x, y) => n(x.item) - n(y.item));
		if (doTipo.length !== ordenados.length || !ordenados.every((it, k) => n(doTipo[k].chave) === n(it[campo]))) return false;
		ordenados.forEach((it, k) => aplicar(it, doTipo[k]));
		return true;
	};
	const usados = new Set();
	const achar = (tipo, it, chave) => {
		const livres = vinculos.map((v, i) => ({ v, i })).filter(({ v, i }) => !usados.has(i) && tipoDe(v) === tipo && n(v.chave) === n(chave));
		const escolhido = livres.find(({ v }) => Math.abs(n(v.quantidade) - n(it.quantidade)) < 1e-6) || livres[0];
		if (!escolhido) return;
		usados.add(escolhido.i);
		aplicar(it, escolhido.v);
	};
	if (!porPosicao('P', produtos, 'produto')) for (const it of produtos) achar('P', it, it.produto);
	if (!porPosicao('S', servicos, 'servico')) for (const it of servicos) achar('S', it, it.servico);
}

/** Tudo o que o cálculo precisa de uma nota (formato descrito em calculo.js). null se a nota não existe. */
async function carregarNota(tx, ctx, codigo) {
	const marcas = MARCAS_TRANSACAO.map((c) => (ctx.marcas.has(c) ? `T.${c}` : `'N'`) + ` AS ${c.toLowerCase().replace('comis_', '')}`).join(', ');
	const [c] = await b.consultar(`SELECT N.CODIGO AS codigo, N.FILIAL AS filial, N.SERIE AS serie, S.NOME AS serie_nome, N.NUMERO_NF AS numero,
		N.PEDIDO AS pedido, IFNULL(N.NF_DEVOLVIDA, 0) AS nf_devolvida, N.CLI_FOR AS cli_for, N.CODIGO_CLI_FOR AS cliente, N.DEPART AS depart,
		N.CANCELADA AS cancelada, N.SITUACAO_NFE AS situacao_nfe, N.TRANSACAO AS transacao, N.FORMA_PAGAMENTO AS forma_pagamento,
		${data('N.DATA_EMISSAO')} AS data_emissao, ${data('N.DATA_SAIDA_ENTRADA')} AS data_saida, N.PRAZO_MEDIO AS prazo_medio,
		N.BASE_ICMS AS base_icms, N.VALOR_ICMS AS valor_icms, N.TOTAL_PRODUTOS AS total_produtos, N.DESC_PROD AS desc_prod,
		N.TOTAL_SERVICOS AS total_servicos, N.DESC_SERV AS desc_serv, N.TOTAL_NF AS total_nf,
		IF(N.CLI_FOR = 'C', IFNULL(C.PERC_ACRESC, 0), 0) AS juros_cli, IF(IFNULL(T.TIPO, '') <> 'D', IFNULL(F.ACRESCIMO, 0), 0) AS juros_pgto,
		T.TIPO AS t_tipo, T.ENT_SAI AS t_ent_sai, T.REFERENCIAR AS t_referenciar, T.COMISSAO AS t_comissao, T.CONSIDERAR_ORIGEM AS t_considerar_origem, ${marcas},
		D.COMISSAO AS origem_comissao, ND.CODIGO AS origem_codigo, ND.TRANSACAO AS origem_transacao, ND.FILIAL AS origem_filial, ND.TOTAL_NF AS origem_total_nf, ${data('ND.DATA_EMISSAO')} AS origem_emissao,
		IF(N.CLI_FOR = 'C', C.ESTADO, NULL) AS cli_estado, IF(N.CLI_FOR = 'C', C.FIS_JUR, NULL) AS cli_pessoa,
		IF(N.CLI_FOR = 'C', C.CONSUMIDOR_FINAL, NULL) AS cli_consumidor_final, IF(N.CLI_FOR = 'C', C.ATIV_EMPR, NULL) AS cli_atividade, E.ESTADO AS empresa_estado
		FROM ${b.PRI()}.cad_nf N
		LEFT JOIN ${b.PRI()}.cad_nf ND ON ND.CODIGO = N.NF_DEVOLVIDA
		LEFT JOIN ${b.PRI()}.transacoes T ON T.FILIAL = N.FILIAL AND T.CODIGO = N.TRANSACAO
		LEFT JOIN ${b.PRI()}.transacoes D ON D.FILIAL = ND.FILIAL AND D.CODIGO = ND.TRANSACAO
		LEFT JOIN ${b.PRI()}.series S ON S.CODIGO = N.SERIE
		LEFT JOIN ${b.PUB()}.cad_fpgt F ON F.CODIGO = N.FORMA_PAGAMENTO
		LEFT JOIN ${b.PUB()}.cad_clie C ON C.CODIGO = N.CODIGO_CLI_FOR
		LEFT JOIN ${b.PRI()}.empresas E ON E.FILIAL = N.FILIAL
		WHERE N.CODIGO = :codigo`, { codigo: n(codigo) }, tx);
	if (!c) return null;
	const nota = n(codigo);
	const par = ctx.parametros;
	const ac = par.LIBER_COMIS === 'AC';
	const repasse = par.LIBERAR_COMIS_REPASSE === 'S';

	const [produtos, servicos, vendedores, regiao, parc, gravadas] = await Promise.all([
		b.consultar(`SELECT PD.ITEM AS item, PD.PRODUTO AS produto, PD.VALOR_UNITARIO AS unitario, PD.QUANTIDADE AS quantidade, PD.VALOR_DESCONTO AS desconto,
			PD.STATUS AS status, PD.COD_TABELA AS tabela, PD.PRECO_TABELA AS preco_tabela, PD.CUSTO_MEDIO AS custo_medio, PD.ULT_CUSTO AS ult_custo,
			CP.GRUPO AS grupo, CP.SUBGRUPO AS subgrupo, CP.MARCA AS marca, CP.CLASS_FISCAL AS class_fiscal, CP.TIPO AS tipo
			FROM ${b.PRI()}.mvto_produtos PD LEFT JOIN ${b.PUB()}.cad_prod CP ON CP.CODIGO = PD.PRODUTO
			WHERE PD.TIPO = 'F' AND PD.CHAVE_MVTO = :nota ORDER BY PD.ITEM`, { nota }, tx),
		b.consultar(`SELECT PD.ITEM AS item, PD.SERVICO AS servico, PD.VALOR_UNITARIO AS unitario, PD.QUANTIDADE AS quantidade, PD.VALOR_DESCONTO AS desconto,
			PD.STATUS AS status, PD.PRECO_TABELA AS preco_tabela, PD.CUSTO_MEDIO AS custo_medio, PD.ULT_CUSTO AS ult_custo, CS.GRUPO AS grupo
			FROM ${b.PRI()}.mvto_servicos PD LEFT JOIN ${b.PUB()}.cad_serv CS ON CS.CODIGO = PD.SERVICO
			WHERE PD.CHAVE_MVTO = :nota ORDER BY PD.ITEM`, { nota }, tx),
		b.consultar(`SELECT VO.CODIGO AS codigo, VO.VENDEDOR AS vendedor, VO.SEQ AS seq, V.COMISSIONADO AS comissionado, V.TIPO AS tipo,
			${ctx.clienteDoVendedor ? 'IFNULL(V.CLIENTE_ID, 0)' : '0'} AS cliente_id, V.NOME AS nome
			FROM ${b.PRI()}.vend_nf VO LEFT JOIN ${b.PUB()}.cad_vend V ON V.CODIGO = VO.VENDEDOR WHERE VO.COD_NF = :nota ORDER BY VO.SEQ, VO.CODIGO`, { nota }, tx),
		c.cli_for === 'C' ? b.consultar(`SELECT CS.SUBREGIAO AS subregiao, SR.REGIAO AS regiao FROM ${b.PUB()}.clientes_subregiao CS
			LEFT JOIN ${b.PUB()}.subregioes SR ON SR.CODIGO = CS.SUBREGIAO WHERE CS.CLIENTE = :cliente ORDER BY CS.CODIGO LIMIT 1`, { cliente: n(c.cliente) }, tx) : [],
		parcelas(tx, nota, c.data_emissao, { cheques: ac, repasse }),
		comissoesGravadas(tx, nota),
	]);
	await vendedoresDosItens(tx, nota, produtos, servicos);
	const codigosProd = [...new Set(produtos.map((p) => n(p.produto)).filter(Boolean))];
	const fornecedores = codigosProd.length ? await b.consultar(`SELECT PRODUTO AS produto, FORNECEDOR AS fornecedor FROM ${b.PRI()}.for_prod WHERE PRODUTO IN (:lista)`,
		{ lista: codigosProd }, tx) : [];
	for (const p of produtos) p.fornecedores = fornecedores.filter((f) => n(f.produto) === n(p.produto)).map((f) => n(f.fornecedor));

	let origem = null;
	if (n(c.nf_devolvida) > 0 && n(c.origem_codigo) > 0) {
		const [po, pagOrigem, credOrigem] = await Promise.all([
			parcelas(tx, n(c.origem_codigo), c.origem_emissao),
			b.consultar(`SELECT VEND AS vend, COD_REC AS cod_rec, ${data('VENCIMENTO')} AS vencimento, LIBERADO AS liberado, BASE AS base, COMISSAO AS comissao
				FROM ${b.PRI()}.comis_pgto WHERE COD_NF = :origem ORDER BY COD_REC`, { origem: n(c.origem_codigo) }, tx),
			creditosDaNota(tx, n(c.origem_codigo)),
		]);
		origem = {
			codigo: n(c.origem_codigo), total_nf: n(c.origem_total_nf), transacao: n(c.origem_transacao), filial: n(c.origem_filial), parcelas: po.validas, pagamentos: pagOrigem,
			creditos: credOrigem.filter((x) => t(x.tipo) === 'C'),
		};
	}
	const reg = regiao[0] || {};
	return {
		cabecalho: c,
		transacao: {
			tipo: c.t_tipo, ent_sai: c.t_ent_sai, referenciar: c.t_referenciar, comissao: c.t_comissao, considerar_origem: c.t_considerar_origem,
			cortesia_prod: c.cortesia_prod, garantia_prod: c.garantia_prod, repasse_prod: c.repasse_prod,
			cortesia_serv: c.cortesia_serv, garantia_serv: c.garantia_serv, repasse_serv: c.repasse_serv,
		},
		origem_comissao: c.origem_comissao,
		cliente: { estado: c.cli_estado, pessoa: c.cli_pessoa, consumidor_final: c.cli_consumidor_final, atividade: c.cli_atividade, regiao: reg.regiao, subregiao: reg.subregiao },
		empresa: { estado: c.empresa_estado },
		produtos, servicos, vendedores,
		parcelas: parc.validas, em_aberto: parc.emAberto, cheque_pendente: parc.chequePendente,
		origem, gravadas,
	};
}

/**
 * Faixa de valores: base das comissões do vendedor por mês, no campo de PERIODO_COMISSAO_FAIXA_VALORES, sem as notas que
 * estão sendo geradas (somadas depois pelo cálculo da primeira passada). D10: sempre por vendedor.
 */
const CAMPO_PERIODO = { DATA_LANCAMENTO: 'DATA_CADASTRO', DATA_LIBERACAO: 'DATA_LIB', DATA_PAGAMENTO: 'DATA_PGTO', DATA_VENCIMENTO: 'VENCIMENTO' };
async function basesDoPeriodo(tx, ctx, { vendedores, meses, excluirNotas }) {
	const campo = CAMPO_PERIODO[ctx.parametros.PERIODO_COMISSAO_FAIXA_VALORES] || 'DATA_CADASTRO';
	if (!vendedores.length || !meses.length) return [];
	return b.consultar(`SELECT VEND AS vendedor, DATE_FORMAT(${campo}, '%Y-%m') AS mes, IFNULL(SUM(BASE), 0) AS base FROM ${b.PRI()}.comis_pgto
		WHERE VEND IN (:vendedores) AND DATE_FORMAT(${campo}, '%Y-%m') IN (:meses) ${excluirNotas.length ? 'AND COD_NF NOT IN (:excluir)' : ''}
		GROUP BY VEND, DATE_FORMAT(${campo}, '%Y-%m')`, { vendedores, meses, excluir: excluirNotas }, tx);
}

module.exports = { CONDICAO_TRANSACAO, contexto, listarNotas, carregarNota, vendedoresDosItens, comissoesGravadas, creditosDaNota, basesDoPeriodo, CAMPO_PERIODO, PARAMETROS };
