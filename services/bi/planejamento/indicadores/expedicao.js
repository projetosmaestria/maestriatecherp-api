/*
 * Indicadores de separação, conferência e expedição do BI > Planejamento estratégico.
 *
 * Separação: sessões de separação por leitor dos pedidos de venda (xlog.separacao_sessao, TIPO_PEDIDO 'V', do SAX
 * Separação e do aplicativo), concluídas (RESULTADO I completa ou P parcial), pelo início da sessão (com índice); as
 * leituras aceitas são as de Vendas > Ocorrências da separação (services/vendas/separacao_ocorrencia_resumo.js).
 * Conferência: diferenças entre o lido e o esperado na conferência às cegas (xlog.conferencia_diferenca,
 * services/vendas/conferencia/diferencas.js).
 * Entrega: ocorrências de entrega aplicadas a uma nota com o efeito "entregue" (principal.ocorrencia_entrega, do
 * arquivo da transportadora, services/vendas/ocoren/) e a previsão de entrega do pedido (cad_orca.PREVISAO_ENTREGA,
 * a mesma previsão usada em services/vendas/ocoren/importacao.js).
 * Expedição: data e hora da expedição (principal.expedicoes, services/vendas/expedicoes/) das notas dos pedidos.
 */
const { n, dividir, percentual, somarDias, um, umaVez } = require('./apoio');

const MODULO_SEPARACAO = 'Separação e conferência por leitor (MaestriaTech Separação ou aplicativo)';
const VAZIA = '1900-01-01';
/** Fim do período para colunas de data e hora: o dia seguinte, exclusivo. */
const depois = (ctx) => ({ limite: somarDias(ctx.fim, 1) });

/** Sessões de separação de pedidos de venda concluídas, iniciadas no período (apelido s). */
const sessoes = (ctx) => `
	  FROM ${ctx.banco('xlog')}.separacao_sessao s
	 WHERE s.INICIO >= :inicio AND s.INICIO < :limite AND s.TIPO_PEDIDO = 'V' AND s.EMPRESA_ID = :filial AND s.RESULTADO IN ('I', 'P')`;

/** Pedidos separados no período e quantos tiveram diferença na conferência (gravada assim mesmo ou relida). */
async function separadosSemErro(ctx) {
	const a = await um(ctx, `
		SELECT COUNT(DISTINCT s.ORCAMENTO) AS pedidos,
		       COUNT(DISTINCT IF(EXISTS (SELECT 1 FROM ${ctx.banco('xlog')}.conferencia_diferenca d WHERE d.SESSAO_ID = s.ID), s.ORCAMENTO, NULL)) AS com_diferenca
		${sessoes(ctx)}`, depois(ctx));
	return percentual(n(a.pedidos) - n(a.com_diferenca), a.pedidos);
}

async function leiturasPorHora(ctx) {
	const a = await um(ctx, `
		SELECT IFNULL(SUM(s.LEITURAS), 0) AS leituras, IFNULL(SUM(TIMESTAMPDIFF(SECOND, s.INICIO, s.FIM)), 0) / 3600 AS horas
		${sessoes(ctx)} AND s.FIM > s.INICIO`, depois(ctx));
	return dividir(a.leituras, a.horas);
}

/** Notas entregues no período (primeira ocorrência "entregue" de cada nota) com previsão de entrega no pedido. */
async function entregasNoPrazo(ctx) {
	const a = await um(ctx, `
		SELECT COUNT(*) AS entregas, IFNULL(SUM(x.entrega <= x.previsao), 0) AS no_prazo
		  FROM (SELECT oe.NOTA_ID, DATE(MIN(oe.DATA_HORA)) AS entrega, MAX(o.PREVISAO_ENTREGA) AS previsao
		          FROM ${ctx.banco('principal')}.ocorrencia_entrega oe
		          JOIN ${ctx.banco('principal')}.cad_orca o ON o.CODIGO = oe.PEDIDO_ID AND o.PREVISAO_ENTREGA > '${VAZIA}'
		         WHERE oe.DATA_HORA >= :inicio AND oe.DATA_HORA < :limite AND oe.FILIAL = :filial
		           AND oe.SITUACAO = 'A' AND oe.EFEITO = 'ENTREGUE' AND oe.NOTA_ID IS NOT NULL
		         GROUP BY oe.NOTA_ID) x`, depois(ctx));
	return percentual(a.no_prazo, a.entregas);
}

/** Média de horas entre a aprovação do pedido e a data e hora da expedição das notas dele, expedições do período. */
async function tempoAteExpedicao(ctx) {
	const pri = ctx.banco('principal');
	const a = await um(ctx, `
		SELECT AVG(x.minutos) / 60 AS horas
		  FROM (SELECT o.CODIGO, TIMESTAMPDIFF(MINUTE, TIMESTAMP(o.DATA_APROV, o.HORA_APROV), MIN(e.DATA_HORA_EXPEDICAO)) AS minutos
		          FROM ${pri}.expedicoes e
		          JOIN ${pri}.fatur_exped fe ON fe.EXPED = e.CODIGO
		          JOIN ${pri}.cad_nf nf ON nf.CODIGO = fe.FATUR AND nf.FILIAL = :filial AND IFNULL(nf.CANCELADA, 'N') <> 'S'
		          JOIN ${pri}.pedidos_nf pn ON pn.NF = nf.CODIGO AND pn.COMP_VEND = 'V'
		          JOIN ${pri}.cad_orca o ON o.CODIGO = pn.PEDIDO AND o.DATA_APROV > '${VAZIA}'
		         WHERE e.DATA_HORA_EXPEDICAO >= :inicio AND e.DATA_HORA_EXPEDICAO < :limite AND e.DATA_HORA_CANCEL < '${VAZIA}'
		         GROUP BY o.CODIGO, o.DATA_APROV, o.HORA_APROV
		        HAVING minutos >= 0) x`, depois(ctx));
	return a.horas === null || a.horas === undefined ? null : n(a.horas);
}

module.exports = [
	{
		chave: 'pedidos_separados_sem_erro', nome: 'Pedidos separados sem erro', unidade: 'percentual', sentido: 'MAIOR', perspectiva: 'PROCESSOS', area: 'Expedição',
		origem: 'Separação por leitor dos pedidos de venda e diferenças apontadas na conferência',
		formula: 'Pedidos separados sem diferença na conferência ÷ pedidos separados',
		modulo: MODULO_SEPARACAO,
		calculo: separadosSemErro,
	},
	{
		chave: 'entregas_no_prazo', nome: 'Entregas no prazo', unidade: 'percentual', sentido: 'MAIOR', perspectiva: 'CLIENTES', area: 'Expedição',
		origem: 'Previsão de entrega do pedido e ocorrências de entrega recebidas da transportadora',
		formula: 'Notas entregues até a previsão de entrega do pedido ÷ notas entregues no período',
		modulo: 'Ocorrências de entrega (arquivo da transportadora)',
		calculo: entregasNoPrazo,
	},
	{
		chave: 'linhas_separadas_por_hora', nome: 'Linhas separadas por hora', unidade: 'numero', sentido: 'MAIOR', perspectiva: 'PROCESSOS', area: 'Expedição',
		origem: 'Separação por leitor dos pedidos de venda',
		formula: 'Leituras aceitas na separação ÷ horas de separação (do início ao fim de cada separação)',
		modulo: MODULO_SEPARACAO,
		calculo: leiturasPorHora,
	},
	{
		chave: 'tempo_pedido_expedicao', nome: 'Tempo do pedido à expedição', unidade: 'horas', sentido: 'MENOR', perspectiva: 'PROCESSOS', area: 'Expedição',
		origem: 'Data e hora da aprovação do pedido e da expedição das notas dele',
		formula: 'Média de horas entre a aprovação do pedido e a expedição',
		modulo: 'Expedição (mapas de entrega)',
		calculo: tempoAteExpedicao,
	},
	{
		chave: 'devolucoes_erro_separacao', nome: 'Devoluções por erro de separação', unidade: 'numero', sentido: 'MENOR', perspectiva: 'PROCESSOS', area: 'Expedição',
		origem: 'Notas de devolução por motivo',
		formula: 'Devoluções com motivo de erro de separação',
		calculo: null,
		pendente: 'A nota de devolução não tem motivo: falta um cadastro de motivos de devolução e o motivo em cada devolução para separar as que foram erro de separação',
	},
];
