const b = require('./banco');
const { textoBlob: t } = require('../../../utils/texto_blob');

/*
 * Detalhes da baixa de um título a pagar (desktop: PAGAR.pas, ppImprimirDetalhesBaixaClick): os títulos pagos juntos, os
 * lançamentos de conta ou de caixa, os cheques próprios e de terceiros e os créditos do fornecedor. Só leitura; usado pela
 * janela "Detalhes da baixa" e pela impressão em PDF.
 *
 * Pagos juntos: o mesmo COD_BAIXA (único entre as cinco tabelas de vínculo) ou, nas baixas antigas sem ele, o mesmo
 * cheque ou lançamento. Títulos agrupados em outro não entram (os lançamentos são do título gerado).
 */

const n = (v) => Number(v) || 0;
const F = () => b.FIN();
const VINCULOS = [['contas_mvtos', 'MVTO_CONTA', ''], ['caixas_mvtos', 'MVTO_CAIXA', ''], ['contas_cheques', 'CHEQ_EMIT_RECEB', ' AND y.EMIT_RECEB = x.EMIT_RECEB'], ['contas_cred', 'CREDITO', ''], ['caixas_cred', 'CREDITO', '']];

/** Títulos pagos na mesma baixa (sem o próprio), com o fornecedor. */
async function titulosJuntos(codigo) {
	const partes = VINCULOS.map(([tabela]) => `SELECT COD_BAIXA AS c FROM ${F()}.${tabela} WHERE CT_PAGAR_RECEB = :codigo AND PAGAR_RECEB = 'P' AND COD_BAIXA > 0`);
	const baixas = [...new Set((await b.consultar(partes.join(' UNION '), { codigo })).map((l) => n(l.c)))].filter((c) => c > 0);
	const porBaixa = baixas.length ? VINCULOS.map(([tabela]) => `SELECT CT_PAGAR_RECEB AS c FROM ${F()}.${tabela} WHERE COD_BAIXA IN (:baixas) AND PAGAR_RECEB = 'P'`) : [];
	const porLancamento = VINCULOS.map(([tabela, coluna, extra]) => `SELECT y.CT_PAGAR_RECEB AS c FROM ${F()}.${tabela} x JOIN ${F()}.${tabela} y ON y.${coluna} = x.${coluna} AND y.PAGAR_RECEB = 'P'${extra}
		WHERE x.CT_PAGAR_RECEB = :codigo AND x.PAGAR_RECEB = 'P' AND x.${coluna} > 0`);
	const codigos = [...new Set((await b.consultar([...porBaixa, ...porLancamento].join(' UNION '), { codigo, baixas })).map((l) => n(l.c)))].filter((c) => c > 0 && c !== codigo);
	if (!codigos.length) return [];
	return b.consultar(`SELECT p.*, TRIM(f.RAZAO_SOCIAL) AS fornecedor_nome FROM ${F()}.ct_pagar p LEFT JOIN ${b.PUB()}.cad_forn f ON f.CODIGO = p.FORNECEDOR
		WHERE p.CODIGO IN (:codigos) AND IFNULL(p.AGRUP_DESTINO, 0) = 0 ORDER BY p.VENCIMENTO, p.CODIGO`, { codigos });
}

const linhaTitulo = (x, nome) => ({
	codigo: n(x.CODIGO), documento: t(x.DOCUMENTO), parcela: n(x.PARCELA), fornecedor: n(x.FORNECEDOR), fornecedor_nome: t(nome), valor: b.r2(x.VALOR), vencimento: b.dataValida(x.VENCIMENTO) || null,
	desconto: b.r2(x.DESCONTO), juros: b.r2(x.JUROS), multa: b.r2(x.VALOR_MULTA), valor_pago: b.r2(x.VALOR_PAGO), data_pagamento: b.dataValida(x.DATA_PGTO) || null,
});

/** `titulo`: linha de ct_pagar em maiúsculas, já conferida pela visibilidade; `visivel(linha)`: o usuário pode ver o outro título. */
async function montar(titulo, { visivel = async () => true } = {}) {
	const codigo = n(titulo.CODIGO);
	const r = { codigo, fornecedor: n(titulo.FORNECEDOR), tipo: n(titulo.TIPO_PAGAMENTO), filial: n(titulo.FILIAL) };
	const juntos = await titulosJuntos(codigo);
	const visiveis = [];
	for (const x of juntos) if (await visivel(x)) visiveis.push(x);
	// Conta e caixa têm um lançamento por título: entram os de todos os títulos da baixa que o usuário pode ver
	r.codigos = [codigo, ...visiveis.map((x) => n(x.CODIGO))];
	const [contas, caixa, proprios, terceiros, creditos, [nomes]] = await Promise.all([
		b.consultar(`SELECT DISTINCT m.CODIGO AS codigo, m.DATA_MVTO AS data, m.VALOR AS valor, m.CREDITO_DEBITO AS tipo, m.HISTORICO AS historico, TRIM(c.NOME) AS conta, TRIM(c.BANCO) AS banco, TRIM(c.AGENCIA) AS agencia,
				TRIM(c.CONTA) AS numero_conta, m.CONCILIADO AS conciliado, m.DATA_CONCILIACAO AS conciliacao, m.CENTRO_CUSTO AS plano, TRIM(SUBSTRING_INDEX(p.NOME, '\\r', 1)) AS plano_nome
			FROM ${F()}.contas_mvtos x JOIN ${F()}.mv_conta m ON m.CODIGO = x.MVTO_CONTA LEFT JOIN ${F()}.ct_mvto c ON c.CODIGO = m.CONTA
			LEFT JOIN ${b.PRI()}.plano_financeiro p ON p.CODIGO = m.CENTRO_CUSTO AND m.CENTRO_CUSTO > 0
			WHERE x.CT_PAGAR_RECEB IN (:codigos) AND x.PAGAR_RECEB = 'P' ORDER BY m.DATA_MVTO, m.CODIGO`, r),
		b.consultar(`SELECT DISTINCT m.CODIGO AS codigo, m.VALOR AS valor, m.CREDITO_DEBITO AS tipo, m.TIPO_RECEBIMENTO AS especie, m.HISTORICO AS historico, m.COD_MOVCAIXA AS sessao, TRIM(c.NOME) AS caixa
			FROM ${F()}.caixas_mvtos x JOIN ${F()}.mv_caixa m ON m.CODIGO = x.MVTO_CAIXA LEFT JOIN ${F()}.mov_caixa k ON k.CODIGO = m.COD_MOVCAIXA LEFT JOIN ${F()}.ct_mvto c ON c.CODIGO = k.COD_CX
			WHERE x.CT_PAGAR_RECEB IN (:codigos) AND x.PAGAR_RECEB = 'P' ORDER BY m.CODIGO`, r),
		b.consultar(`SELECT DISTINCT q.CODIGO AS codigo, TRIM(q.NUM_CHEQUE) AS numero, q.VALOR AS valor, q.VENCIMENTO AS vencimento, q.DATA_BAIXA AS baixa, TRIM(c.NOME) AS conta, TRIM(c.BANCO) AS banco,
				TRIM(c.AGENCIA) AS agencia, TRIM(c.CONTA) AS numero_conta
			FROM ${F()}.contas_cheques x JOIN ${F()}.che_emit q ON q.CODIGO = x.CHEQ_EMIT_RECEB LEFT JOIN ${F()}.ct_mvto c ON c.CODIGO = q.CONTA
			WHERE x.CT_PAGAR_RECEB IN (:codigos) AND x.PAGAR_RECEB = 'P' AND x.EMIT_RECEB = 'E' ORDER BY q.VENCIMENTO, q.CODIGO`, r),
		b.consultar(`SELECT DISTINCT q.CODIGO AS codigo, TRIM(q.NUM_CHEQUE) AS numero, q.VALOR AS valor, q.DATA_CADASTRO AS cadastro, q.VENCIMENTO AS vencimento, q.DATA_BAIXA AS baixa, TRIM(q.BANCO) AS banco,
				TRIM(q.EMITENTE) AS emitente, TRIM(k.NOME) AS cliente
			FROM ${F()}.contas_cheques x JOIN ${F()}.cheques q ON q.CODIGO = x.CHEQ_EMIT_RECEB LEFT JOIN ${b.PUB()}.cad_clie k ON k.CODIGO = q.CLIENTE AND q.CLIENTE > 0
			WHERE x.CT_PAGAR_RECEB IN (:codigos) AND x.PAGAR_RECEB = 'P' AND x.EMIT_RECEB = 'R' ORDER BY q.VENCIMENTO, q.CODIGO`, r),
		b.consultar(['contas_cred', 'caixas_cred'].map((tabela) => `SELECT q.CODIGO AS codigo, q.DATA AS data, q.VALOR AS valor, q.CREDITO_DEBITO AS tipo, q.HISTORICO AS historico
			FROM ${F()}.${tabela} x JOIN ${F()}.cred_forn q ON q.CODIGO = x.CREDITO WHERE x.CT_PAGAR_RECEB IN (:codigos) AND x.PAGAR_RECEB = 'P'`).join(' UNION '), r),
		b.consultar(`SELECT (SELECT TRIM(RAZAO_SOCIAL) FROM ${b.PUB()}.cad_forn WHERE CODIGO = :fornecedor) AS fornecedor, (SELECT TRIM(NOME) FROM ${F()}.tip_rece WHERE CODIGO = :tipo AND :tipo > 0) AS tipo,
			(SELECT TRIM(COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL)) FROM ${b.PRI()}.empresas WHERE FILIAL = :filial) AS empresa`, r),
	]);
	const data = b.dataValida(titulo.DATA_PGTO) || null;
	const titulos = [linhaTitulo(titulo, nomes && nomes.fornecedor), ...visiveis.map((x) => linhaTitulo(x, x.fornecedor_nome))];
	const soma = (campo) => b.r2(titulos.reduce((s, x) => s + x[campo], 0));
	const iso = (v) => b.dataValida(v) || null;
	return {
		data_pagamento: data, valor: b.r2(titulo.VALOR), valor_pago: b.r2(titulo.VALOR_PAGO), juros: b.r2(titulo.JUROS), desconto: b.r2(titulo.DESCONTO), multa: b.r2(titulo.VALOR_MULTA),
		historico: t(titulo.HISTORICO), tipo_pagamento: t(nomes && nomes.tipo), empresa: t(nomes && nomes.empresa), filial: r.filial, caixa: caixa.length > 0 || n(titulo.COD_CAIXA) > 0,
		// O primeiro é o próprio; ocultos: pagos juntos que o usuário não pode ver
		titulos, titulos_ocultos: juntos.length - visiveis.length, totais: { valor: soma('valor'), desconto: soma('desconto'), juros: soma('juros'), multa: soma('multa'), valor_pago: soma('valor_pago') },
		contas: contas.map((c) => ({ data: iso(c.data), valor: b.r2(c.valor), tipo: c.tipo, historico: t(c.historico), conta: t(c.conta), banco: t(c.banco), agencia: t(c.agencia), numero_conta: t(c.numero_conta),
			conciliado: c.conciliado === 'S', data_conciliacao: iso(c.conciliacao), plano: n(c.plano), plano_nome: t(c.plano_nome) })),
		// mv_caixa não tem data: vale a do pagamento
		lancamentos_caixa: caixa.map((c) => ({ data, valor: b.r2(c.valor), tipo: c.tipo, especie: c.especie, historico: t(c.historico), sessao: n(c.sessao), caixa: t(c.caixa) })),
		cheques: proprios.map((c) => ({ codigo: n(c.codigo), numero: t(c.numero), valor: b.r2(c.valor), vencimento: iso(c.vencimento), baixa: iso(c.baixa), conta: t(c.conta), banco: t(c.banco), agencia: t(c.agencia), numero_conta: t(c.numero_conta) })),
		cheques_terceiros: terceiros.map((c) => ({ codigo: n(c.codigo), numero: t(c.numero), valor: b.r2(c.valor), cadastro: iso(c.cadastro), vencimento: iso(c.vencimento), baixa: iso(c.baixa), banco: t(c.banco), emitente: t(c.emitente), cliente: t(c.cliente) === t(c.emitente) ? '' : t(c.cliente) })),
		creditos: creditos.map((c) => ({ data: iso(c.data), valor: b.r2(c.valor), tipo: c.tipo, historico: t(c.historico) })),
	};
}

module.exports = { montar };
