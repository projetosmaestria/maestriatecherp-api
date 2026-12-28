/*
 * Indicadores de produção (PPCP): ordens de produção e apontamentos do chão de fábrica (banco de produção).
 *
 * Regras reaproveitadas dos painéis do PPCP (controllers/ppcp/analise_ppcp.js e utils/analise_producao.js):
 *   - empresa da ordem: producoes.FILIAL (a mesma de utils/visibilidade_producao.js);
 *   - produzido = quantidade das ordens encerradas com término no período;
 *   - perdido = perdas dos apontamentos das ordens encerradas no período (em qualquer operação) mais as perdas
 *     apontadas no período nas ordens ainda em aberto; % de perda = perdido ÷ (produzido + perdido);
 *   - no prazo = ordem encerrada com o término até a previsão;
 *   - a ordem do apontamento vem do próprio apontamento ou, quando o desktop não a grava, do código de barras da
 *     operação (trecho DETALHES de utils/analise_producao.js);
 *   - tempo do apontamento = fim − início dos apontamentos fechados, como o tempo gasto da operação
 *     (services/ppcp/apontamento.js, atualizarTempoGasto).
 *
 * Sem cálculo (conferido na base em 28/12/2026):
 *   - pausas: o motivo da pausa (cadastro de status) não diz se a parada é planejada ou não;
 *   - disponibilidade e OEE: o horário de trabalho existe no cadastro de células e recursos, mas o apontamento só
 *     guarda a operação (não a máquina) e o tempo padrão por peça quase não é preenchido no roteiro;
 *   - preparação (setup): o roteiro guarda só o tempo previsto; o apontamento não separa preparação de produção.
 * As tabelas de apontamento não têm índice pela data: são pequenas (uma linha por apontamento), e o período é
 * filtrado antes de buscar a ordem de cada linha.
 */
const { n, dividir, percentual, um, umaVez } = require('./apoio');

const MODULO = 'PPCP';
const VAZIA = '1900-01-01';

/** Data do apontamento: a do fim; sem ela, a do início (como DETALHES de utils/analise_producao.js). */
const DATA_APONTAMENTO = `IF(d.DATA_FIM > '${VAZIA}', d.DATA_FIM, d.DATA_INICIO)`;

/** Ordem de produção do apontamento d: a gravada nele ou a da operação do código de barras. */
const ordemDoApontamento = (prod) => `IF(d.PRODUCAO > 0, d.PRODUCAO, IFNULL(
		(SELECT MAX(a.PRODUCAO) FROM ${prod}.apontamento a WHERE a.COD_BARRAS = d.LIG_ID_OPERACAO),
		(SELECT MAX(o.PRODUCAO) FROM ${prod}.operacao_producao o WHERE o.COD_BARRAS = d.LIG_ID_OPERACAO)))`;

/** Produzido e perdido do período, pela regra do painel do PPCP. */
function producaoDoPeriodo(ctx) {
	return umaVez(ctx, 'producao|periodo', async () => {
		const prod = ctx.banco('producao');
		const datas = { ini: `${ctx.inicio} 00:00:00`, fim_dia: `${ctx.fim} 23:59:59` };
		const ordens = await um(ctx, `
			SELECT COUNT(*) AS encerradas, IFNULL(SUM(p.QUANTIDADE), 0) AS produzido
			  FROM ${prod}.producoes p
			 WHERE p.FILIAL = :filial AND p.SITUACAO = 'E' AND p.TERMINO BETWEEN :ini AND :fim_dia`, datas);
		// Perdas das ordens encerradas no período (todas as perdas da ordem) e das abertas apontadas no período
		const perdas = await um(ctx, `
			SELECT IFNULL(SUM(x.PERDIDO), 0) AS perdido
			  FROM (SELECT d.PERDIDO, ${DATA_APONTAMENTO} AS DATA, ${ordemDoApontamento(prod)} AS PRODUCAO
			          FROM ${prod}.apontamento_detalhe d WHERE d.PERDIDO <> 0) x
			  JOIN ${prod}.producoes p ON p.CODIGO = x.PRODUCAO
			 WHERE p.FILIAL = :filial
			   AND ((p.SITUACAO = 'E' AND p.TERMINO BETWEEN :ini AND :fim_dia)
			     OR (p.SITUACAO = 'A' AND x.DATA BETWEEN :inicio AND :fim))`, datas);
		return { encerradas: n(ordens.encerradas), produzido: n(ordens.produzido), perdido: n(perdas.perdido) };
	});
}

/** Ordens com a previsão de término no período: quantas foram encerradas até a previsão. */
async function aderencia(ctx) {
	const prod = ctx.banco('producao');
	const a = await um(ctx, `
		SELECT COUNT(*) AS programadas, IFNULL(SUM(p.SITUACAO = 'E' AND p.TERMINO > '${VAZIA}' AND p.TERMINO <= p.PREVISAO), 0) AS no_prazo
		  FROM ${prod}.producoes p
		 WHERE p.FILIAL = :filial AND p.PREVISAO BETWEEN :ini AND :fim_dia`,
	{ ini: `${ctx.inicio} 00:00:00`, fim_dia: `${ctx.fim} 23:59:59` });
	return percentual(a.no_prazo, a.programadas);
}

async function refugo(ctx) {
	const p = await producaoDoPeriodo(ctx);
	return percentual(p.perdido, p.produzido + p.perdido);
}

async function pecasPerdidas(ctx) {
	const p = await producaoDoPeriodo(ctx);
	// Sem ordem encerrada e sem perda apontada no período não há base
	return p.encerradas || p.perdido ? p.perdido : null;
}

/** Peças boas ÷ horas dos apontamentos fechados no período (pela data do fim do apontamento). */
async function pecasBoasPorHora(ctx) {
	const prod = ctx.banco('producao');
	const a = await um(ctx, `
		SELECT IFNULL(SUM(x.PRODUZIDO), 0) AS boas, IFNULL(SUM(x.SEGUNDOS), 0) AS segundos
		  FROM (SELECT d.PRODUZIDO, ${ordemDoApontamento(prod)} AS PRODUCAO,
		               GREATEST(TIMESTAMPDIFF(SECOND, TIMESTAMP(d.DATA_INICIO, d.HORA_INICIO), TIMESTAMP(d.DATA_FIM, d.HORA_FIM)), 0) AS SEGUNDOS
		          FROM ${prod}.apontamento_detalhe d
		         WHERE d.DATA_FIM BETWEEN :inicio AND :fim AND d.HORA_FIM IS NOT NULL
		           AND d.DATA_INICIO > '${VAZIA}' AND d.HORA_INICIO IS NOT NULL) x
		  JOIN ${prod}.producoes p ON p.CODIGO = x.PRODUCAO
		 WHERE p.FILIAL = :filial`);
	return dividir(a.boas, n(a.segundos) / 3600);
}

const base = { perspectiva: 'PROCESSOS', modulo: MODULO };

module.exports = [
	{
		...base, chave: 'eficiencia_global_maquinas', nome: 'Eficiência global das máquinas (OEE)', unidade: 'percentual', sentido: 'MAIOR', area: 'Produção',
		origem: 'Apontamentos de produção, paradas e perdas',
		formula: 'Disponibilidade × desempenho × qualidade',
		calculo: null,
		pendente: 'Faltam duas das três partes: a disponibilidade (o apontamento não guarda a máquina nem o tempo programado dela) e o desempenho (o tempo padrão por peça quase não é preenchido no roteiro). Só a qualidade (perdas) tem lançamento',
	},
	{
		...base, chave: 'aderencia_plano_producao', nome: 'Aderência ao plano de produção', unidade: 'percentual', sentido: 'MAIOR', area: 'Produção',
		origem: 'Ordens de produção com a previsão de término no período',
		formula: 'Ordens encerradas até a previsão de término ÷ ordens programadas para o período',
		calculo: aderencia,
	},
	{
		...base, chave: 'refugo_retrabalho', nome: 'Refugo e retrabalho', unidade: 'percentual', sentido: 'MENOR', area: 'Qualidade',
		origem: 'Perdas apontadas nas ordens de produção (o retrabalho não tem lançamento próprio)',
		formula: 'Quantidade perdida ÷ (quantidade produzida nas ordens encerradas + quantidade perdida)',
		calculo: refugo,
	},
	{
		...base, chave: 'disponibilidade_maquinas', nome: 'Disponibilidade das máquinas', unidade: 'percentual', sentido: 'MAIOR', area: 'Manutenção',
		origem: 'Pausas apontadas, por motivo',
		formula: 'Tempo produzindo ÷ tempo programado',
		calculo: null,
		pendente: 'O apontamento guarda a operação, não a máquina, e não há regra para o tempo programado de cada máquina a partir do horário de trabalho',
	},
	{
		...base, chave: 'pecas_boas_por_hora', nome: 'Peças boas por hora apontada', unidade: 'numero', sentido: 'MAIOR', area: 'Produção',
		origem: 'Apontamentos de produção encerrados no período (aplicativo, coletor e tela)',
		formula: 'Peças boas ÷ horas entre o início e o fim dos apontamentos',
		calculo: pecasBoasPorHora,
	},
	{
		...base, chave: 'tempo_medio_setup', nome: 'Tempo médio de preparação (setup), em minutos', unidade: 'numero', sentido: 'MENOR', area: 'Produção',
		origem: 'Apontamentos de preparação',
		formula: 'Média de minutos entre o fim de uma ordem e o início da próxima',
		calculo: null,
		pendente: 'O apontamento não separa a preparação da produção nem guarda a máquina; o roteiro tem só o tempo de preparação previsto',
	},
	{
		...base, chave: 'horas_parada_nao_planejada', nome: 'Horas de parada não planejada', unidade: 'horas', sentido: 'MENOR', area: 'Manutenção',
		origem: 'Pausas com motivo no apontamento',
		formula: 'Soma das pausas não planejadas',
		calculo: null,
		pendente: 'O motivo da pausa não diz se a parada é planejada ou não planejada',
	},
	{
		...base, chave: 'pecas_perdidas', nome: 'Peças perdidas', unidade: 'numero', sentido: 'MENOR', area: 'Produção',
		origem: 'Perdas lançadas no apontamento',
		formula: 'Soma das perdas das ordens encerradas no período e das perdas apontadas no período nas ordens em aberto',
		calculo: pecasPerdidas,
	},
];
