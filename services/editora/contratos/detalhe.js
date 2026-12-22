const c = require('../comum');
const lista = require('./lista');

/*
 * Abas da consulta de contratos da Editora (udmPlanoContrato.dfm: qryEdicoes, qryAssinaturas, qryParcelas...): edições
 * com envio e reenvio, assinaturas, outros itens, parcelas e notas.
 */

const PRI = c.PRI;
const PUB = c.PUB;
const FIN = () => c.b.FIN();
const TIPOS_ITEM = { A: 'Convencional', C: 'Cortesia', G: 'Garantia' };

/** Data da última nota (`campo` de cad_nf) do contrato com o produto, de envio (N) ou de reenvio (S). */
const ultimaNota = (campo, reenvio) => `(SELECT ${campo} FROM ${PRI()}.cad_nf nf JOIN ${PRI()}.mvto_produtos m ON m.CHAVE_MVTO = nf.CODIGO
	JOIN ${PRI()}.transacoes t ON t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL
	WHERE nf.PEDIDO = i.ORCAMENTO AND m.PRODUTO = i.PRODUTO AND nf.CANCELADA <> 'S' AND IFNULL(t.REENVIO_PRODUTO_EDICOES, 'N') ${reenvio ? "= 'S'" : "<> 'S'"} ORDER BY nf.CODIGO DESC LIMIT 1)`;

async function edicoes(contrato, t = null) {
	const linhas = await c.b.consultar(`SELECT i.SEQUENCIA AS sequencia, i.PRODUTO AS produto, TRIM(p.DESCRICAO) AS nome, i.PERIODICO_ID AS periodico, TRIM(per.nomePeriodico) AS periodico_nome, ${c.DATA('e.dataLancamento')} AS lancamento,
			e.nroedicao AS numero, e.volume AS volume, e.status AS edicao_status, i.APROVADO AS tipo, i.QUANTIDADE AS quantidade, i.UNITARIO AS unitario, i.DESCONTO AS desconto,
			ROUND(i.QUANTIDADE * i.UNITARIO - i.DESCONTO, 2) AS total, i.QTDE_FATURADA AS faturada, i.QTDE_SEPARADA AS separada, i.QUANTIDADE_EDICOES AS quantidade_edicoes,
			${c.DATA(ultimaNota('nf.DATA_EMISSAO', false))} AS data_envio, ${c.DATA(ultimaNota('nf.DATA_EMISSAO', true))} AS data_reenvio, ${ultimaNota('nf.OBSERVACOES', true)} AS motivo_reenvio,
			(SELECT MAX(x.IdLoteEnvio) FROM ${PRI()}.editora_loteenvioedicoes x WHERE x.IdOrcamento = i.ORCAMENTO AND x.IdEdicao = i.PRODUTO) AS lote_envio
		FROM ${PRI()}.pro_orca i
		LEFT JOIN ${PRI()}.editora_edicao e ON e.id = i.PRODUTO
		LEFT JOIN ${PRI()}.editora_periodico per ON per.id = i.PERIODICO_ID
		LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = i.PRODUTO
		WHERE i.ORCAMENTO = :contrato AND i.PERIODICO_ID > 0 ORDER BY per.nomePeriodico, e.dataLancamento, i.SEQUENCIA`, { contrato }, t);
	return linhas.map((l) => ({
		...l, ...Object.fromEntries(['sequencia', 'produto', 'periodico', 'numero', 'volume', 'quantidade', 'unitario', 'desconto', 'total', 'faturada', 'separada', 'quantidade_edicoes', 'lote_envio'].map((k) => [k, Number(l[k]) || 0])),
		envio: Number(l.faturada) > 0 ? 'ENVIADA' : 'PENDENTE', tipo_nome: TIPOS_ITEM[l.tipo] || '', motivo_reenvio: Number(l.faturada) > 0 ? String(l.motivo_reenvio || '').trim() : '',
	}));
}

const assinaturas = (contrato) => c.b.consultar(`SELECT per.id AS periodico, TRIM(per.nomePeriodico) AS periodico_nome, TRIM(MAX(pd.periodicidade)) AS periodicidade, TRIM(MAX(md.descricao)) AS midia, TRIM(MAX(tp.DESCRICAO)) AS tabela,
		TRIM(MAX(ed.DESCRICAO)) AS edicao_inicial, MAX(i.QUANTIDADE_EDICOES) AS edicoes, SUM(i.QTDE_FATURADA > 0) AS enviadas, COUNT(*) AS itens, 'PRODUTO' AS origem
	FROM ${PRI()}.pro_orca i JOIN ${PRI()}.editora_periodico per ON per.id = i.PERIODICO_ID
	LEFT JOIN ${PRI()}.editora_periodicidade pd ON pd.id = i.Id_Periodicidade LEFT JOIN ${PRI()}.editora_midias md ON md.id = i.Id_Midia
	LEFT JOIN ${PUB()}.tab_precos tp ON tp.CODIGO = i.Id_TabPreco LEFT JOIN ${PUB()}.cad_prod ed ON ed.CODIGO = i.EDICAO_INICIAL_ID AND i.EDICAO_INICIAL_ID > 0
	WHERE i.ORCAMENTO = :contrato GROUP BY per.id, per.nomePeriodico
	UNION ALL SELECT per.id, TRIM(per.nomePeriodico), NULL, NULL, NULL, TRIM(s.APLICACAO), 0, 0, 1, 'SERVICO' FROM ${PRI()}.ser_orca i
	JOIN ${PRI()}.editora_periodico per ON per.id = i.PERIODICO_ID LEFT JOIN ${PUB()}.cad_serv s ON s.CODIGO = i.SERVICO WHERE i.ORCAMENTO = :contrato`, { contrato });

const outros = (contrato) => c.b.consultar(`SELECT 'PRODUTO' AS origem, i.SEQUENCIA AS sequencia, i.PRODUTO AS codigo, TRIM(p.DESCRICAO) AS nome, i.QUANTIDADE AS quantidade, i.UNITARIO AS unitario, i.DESCONTO AS desconto,
		ROUND(i.QUANTIDADE * i.UNITARIO - i.DESCONTO, 2) AS total, i.QTDE_FATURADA AS faturada
	FROM ${PRI()}.pro_orca i LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = i.PRODUTO WHERE i.ORCAMENTO = :contrato AND IFNULL(i.PERIODICO_ID, 0) = 0
	UNION ALL SELECT 'SERVICO', i.SEQUENCIA, i.SERVICO, TRIM(s.APLICACAO), i.QUANTIDADE, i.UNITARIO, i.DESCONTO, ROUND(i.QUANTIDADE * i.UNITARIO - i.DESCONTO, 2), i.QTDE_FATURADA
	FROM ${PRI()}.ser_orca i LEFT JOIN ${PUB()}.cad_serv s ON s.CODIGO = i.SERVICO WHERE i.ORCAMENTO = :contrato`, { contrato });

/** Títulos das notas do contrato e, enquanto não faturadas, as parcelas previstas no contrato. */
const parcelas = (contrato) => c.b.consultar(`SELECT r.CODIGO AS titulo, r.PARCELA AS parcela, TRIM(r.DOCUMENTO) AS documento, ${c.DATA('r.VENCIMENTO')} AS vencimento, ${c.DATA('r.DATA_PGTO')} AS pagamento, r.VALOR AS valor, r.VALOR_PAGO AS pago,
		(SELECT MAX(TRIM(tr.NOME)) FROM ${FIN()}.tip_rece tr WHERE tr.CODIGO = r.TIPO_RECEBIMENTO) AS tipo_recebimento, nf.NUMERO_NF AS nota,
		CASE WHEN r.PROVISAO = 'S' THEN 'PREVISTA' WHEN r.DATA_PGTO > '1900-01-01' OR r.VALOR_PAGO > 0 THEN 'RECEBIDA' WHEN r.VENCIMENTO < CURDATE() THEN 'VENCIDA' ELSE 'A_VENCER' END AS situacao
	FROM ${PRI()}.cad_nf nf JOIN ${FIN()}.ct_receb r ON r.CHAVE_MVTO = nf.CODIGO
	WHERE nf.CANCELADA <> 'S' AND (nf.PEDIDO = :contrato OR nf.CODIGO IN (SELECT pn.NF FROM ${PRI()}.pedidos_nf pn WHERE pn.PEDIDO = :contrato AND pn.COMP_VEND = 'V'))
	UNION ALL SELECT 0, i.PARCELA, '', ${c.DATA('i.VENCIMENTO')}, NULL, i.VALOR, 0, (SELECT MAX(TRIM(tr.NOME)) FROM ${FIN()}.tip_rece tr WHERE tr.CODIGO = i.TIPO_RECEB), 0, 'PREVISTA'
	FROM ${PRI()}.par_orca i WHERE i.ORCAMENTO = :contrato AND IFNULL(i.FATURADO, 'N') <> 'S' ORDER BY vencimento, parcela`, { contrato });

const notas = (contrato) => c.b.consultar(`SELECT nf.CODIGO AS codigo, nf.NUMERO_NF AS numero, TRIM(s.NOME) AS serie, ${c.DATA('nf.DATA_EMISSAO')} AS emissao, TRIM(t.NOME) AS transacao, nf.TOTAL_NF AS valor, nf.CANCELADA AS cancelada,
		IFNULL(t.REENVIO_PRODUTO_EDICOES, 'N') AS reenvio
	FROM ${PRI()}.cad_nf nf LEFT JOIN ${PRI()}.series s ON s.FILIAL = nf.FILIAL AND s.CODIGO = nf.SERIE LEFT JOIN ${PRI()}.transacoes t ON t.FILIAL = nf.FILIAL AND t.CODIGO = nf.TRANSACAO
	WHERE nf.PEDIDO = :contrato OR nf.CODIGO IN (SELECT pn.NF FROM ${PRI()}.pedidos_nf pn WHERE pn.PEDIDO = :contrato AND pn.COMP_VEND = 'V') ORDER BY nf.CODIGO DESC`, { contrato });

const TEXTOS = ['nome', 'documento', 'situacao', 'origem', 'cancelada', 'reenvio', 'vencimento', 'pagamento', 'emissao', 'serie', 'transacao', 'tipo_recebimento', 'periodico_nome', 'periodicidade', 'midia', 'tabela', 'edicao_inicial'];
const limpar = (linhas) => linhas.map((l) => Object.fromEntries(Object.entries(l).map(([k, v]) => [k, TEXTOS.includes(k) ? v || '' : Number(v) || 0])));

async function completo(id, acesso) {
	const contrato = await lista.ler(id, acesso);
	const [ed, as, ou, pa, no] = await Promise.all([edicoes(contrato.codigo), assinaturas(contrato.codigo), outros(contrato.codigo), parcelas(contrato.codigo), notas(contrato.codigo)]);
	return { ...contrato, lista_edicoes: ed, assinaturas: limpar(as), outros: limpar(ou), parcelas: limpar(pa), notas: limpar(no) };
}

module.exports = { TIPOS_ITEM, edicoes, completo };
