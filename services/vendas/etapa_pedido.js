const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Etapa de entrega do pedido de venda (Vendas > Controle de pedidos), calculada a partir das notas e do rastreamento:
 *
 *   entregue  - alguma remessa com data de entrega e nenhuma em trânsito
 *   transito  - alguma remessa coletada (data de coleta) e ainda sem data de entrega
 *   faturado  - situação Faturado / Faturado parcial ou alguma nota válida emitida
 *   pedido    - o resto (aprovado, aguardando faturamento)
 *
 * Nota válida do pedido: cad_nf.PEDIDO = cad_orca.CODIGO, nota de cliente (CLI_FOR = 'C'), transação de saída, não
 * cancelada nem denegada. Atenção: cad_nf.PEDIDO também guarda o pedido de COMPRA nas notas de fornecedor (CLI_FOR = 'F'),
 * com códigos que coincidem com os de cad_orca — por isso a condição de cliente é obrigatória.
 *
 * Rastreamento (codigo_rastreamento, também atualizado pelas ocorrências de entrega OCOREN): o das notas válidas ou o
 * gravado só com o pedido (COD_NF = 0). Datas zeradas do desktop ('0000-00-00') valem como vazias.
 *
 * As expressões usam o apelido "c" para cad_orca.
 */

const P = () => bancoEmpresa.prefixo();

const ETAPAS = {
	pedido: 'Pedido',
	faturado: 'Faturado',
	transito: 'Em trânsito',
	entregue: 'Entregue',
};

/** Condição da nota válida do pedido (apelido da nota: n). */
function notaValida(n = 'n') {
	return `${n}.PEDIDO = c.CODIGO AND ${n}.CLI_FOR = 'C' AND ${n}.CANCELADA <> 'S' AND ${n}.SITUACAO_NFE NOT IN ('C', 'D')
		AND COALESCE((SELECT t.ENT_SAI FROM ${P()}_principal.transacoes t WHERE t.CODIGO = ${n}.TRANSACAO
		              ORDER BY (t.FILIAL = ${n}.FILIAL) DESC LIMIT 1), 'S') = 'S'`;
}

/** Condição do rastreamento do pedido (apelido do rastreamento: r). */
function rastreamentoDoPedido(r = 'r') {
	return `(${r}.COD_NF IN (SELECT nv.CODIGO FROM ${P()}_principal.cad_nf nv WHERE ${notaValida('nv')})
		OR (${r}.COD_NF = 0 AND ${r}.COD_ORCAMENTO = c.CODIGO))`;
}

const existeRastreio = (extra) => `EXISTS (SELECT 1 FROM ${P()}_principal.codigo_rastreamento r WHERE ${rastreamentoDoPedido('r')} AND ${extra})`;
const COLETADO = "r.DATA_COLETA > '1900-01-01'";
const ENTREGUE = "r.DATA_ENTREGA > '1900-01-01'";

/** Expressão SQL da etapa (pedido | faturado | transito | entregue). */
function etapaSql() {
	return `(CASE
		WHEN ${existeRastreio(`${COLETADO} AND NOT (${ENTREGUE})`)} THEN 'transito'
		WHEN ${existeRastreio(ENTREGUE)} THEN 'entregue'
		WHEN c.SITUACAO IN ('FI', 'FP') OR EXISTS (SELECT 1 FROM ${P()}_principal.cad_nf n WHERE ${notaValida('n')}) THEN 'faturado'
		ELSE 'pedido' END)`;
}

const dataOuNulo = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;

/** Campos de entrega da linha: notas válidas, rastreamento (último), transportadora e e-commerce. */
function selectEntrega() {
	const prin = `${P()}_principal`;
	const ultimo = (campo) => `(SELECT r.${campo} FROM ${prin}.codigo_rastreamento r WHERE ${rastreamentoDoPedido('r')} ORDER BY r.CODIGO DESC LIMIT 1)`;
	const maior = (campo) => `(SELECT MAX(r.${campo}) FROM ${prin}.codigo_rastreamento r WHERE ${rastreamentoDoPedido('r')})`;
	return `
		(SELECT COUNT(*) FROM ${prin}.cad_nf n WHERE ${notaValida('n')}) AS notas_qtd,
		(SELECT GROUP_CONCAT(CONCAT_WS('-', NULLIF(TRIM(s.NOME), ''), n.NUMERO_NF) ORDER BY n.CODIGO SEPARATOR ', ')
		   FROM ${prin}.cad_nf n LEFT JOIN ${prin}.series s ON s.CODIGO = n.SERIE AND s.FILIAL = n.FILIAL
		  WHERE ${notaValida('n')}) AS notas,
		${dataOuNulo(`(SELECT MAX(n.DATA_EMISSAO) FROM ${prin}.cad_nf n WHERE ${notaValida('n')})`)} AS ultima_emissao,
		NULLIF(TRIM(${ultimo('COD_RASTREIO')}), '') AS cod_rastreio,
		${dataOuNulo(maior('DATA_COLETA'))} AS data_coleta,
		${dataOuNulo(maior('DATA_PREVISAO_ENTREGA'))} AS previsao_rastreio,
		${dataOuNulo(maior('DATA_ENTREGA'))} AS data_entrega_rastreio,
		c.TRANSPORTADORA AS transportadora_codigo,
		(SELECT COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), TRIM(f.RAZAO_SOCIAL)) FROM ${P()}_publico.cad_forn f WHERE f.CODIGO = c.TRANSPORTADORA AND c.TRANSPORTADORA > 0) AS transportadora_nome,
		c.ID_PROJETO AS projeto_codigo,
		(SELECT TRIM(pj.DESCRICAO) FROM ${P()}_publico.projeto pj WHERE pj.ID_PROJETO = c.ID_PROJETO AND c.ID_PROJETO > 0) AS projeto_nome,
		${canalSql()} AS canal`;
}

/** Canal de e-commerce do pedido (vazio = venda direta). */
function canalSql() {
	return `(CASE WHEN c.PLUG4MARKET = 'S' THEN 'Plug4Market' WHEN c.VTEX = 'S' THEN 'VTEX' WHEN c.WAPSTORE = 'S' THEN 'WapStore' ELSE NULL END)`;
}

const ECOMMERCE_SQL = "(c.WAPSTORE = 'S' OR c.VTEX = 'S' OR c.PLUG4MARKET = 'S')";

/**
 * Prazo da entrega: previsão do rastreamento ou, sem ela, a do pedido. Entregue não tem prazo.
 * Devolve { previsao, dias, prazo: 'atrasado' | 'proximo' | 'em_dia' | null }.
 */
function prazo(linha, hoje) {
	if (linha.etapa === 'entregue') return { previsao: linha.previsao_rastreio || linha.previsao_entrega || null, dias: null, prazo: null };
	const previsao = linha.previsao_rastreio || linha.previsao_entrega || null;
	if (!previsao) return { previsao: null, dias: null, prazo: null };
	const dias = Math.round((Date.parse(`${previsao}T00:00:00Z`) - Date.parse(`${hoje}T00:00:00Z`)) / 86400000);
	return { previsao, dias, prazo: dias < 0 ? 'atrasado' : dias <= 2 ? 'proximo' : 'em_dia' };
}

module.exports = { ETAPAS, etapaSql, notaValida, rastreamentoDoPedido, selectEntrega, canalSql, ECOMMERCE_SQL, prazo, dataOuNulo };
