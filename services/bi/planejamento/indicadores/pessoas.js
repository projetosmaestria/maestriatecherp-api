/*
 * Indicadores comuns a todos os perfis: satisfação do cliente (NPS) e pessoas.
 *
 * Só a rotatividade tem cálculo hoje: vem do cadastro de colaboradores (publico.cad_vend, TIPO 'F' = funcionário,
 * DATA_CONTRAT, DATA_DEMISSAO e ATIVO). Os demais dependem das pesquisas de satisfação e dos lançamentos de pessoas
 * (faltas, treinamentos e avaliações), que ainda não existem no sistema.
 *
 * Empresa do colaborador: o cadastro não guarda a empresa em que ele trabalha; valem as empresas liberadas para ele
 * em Colaboradores > Liberação de filial (principal.usuario_filial), como as outras telas fazem.
 */
const { n, percentual, somarDias, um } = require('./apoio');

const PENDENTE = 'Depende das pesquisas de satisfação e dos lançamentos de pessoas, que entram em etapa própria';
const VAZIA = '1900-01-01'; // o desktop grava 1899-12-30 em data vazia

/**
 * Rotatividade: desligamentos do período ÷ média de colaboradores (no dia anterior ao início e no fim do período).
 * Colaborador na data X: admitido até X (data de contratação; sem ela, a do cadastro) e não desligado até X; quem
 * está inativo sem data de desligamento não conta (não dá para saber quando saiu).
 */
async function rotatividade(ctx) {
	const pub = ctx.banco('publico');
	const pri = ctx.banco('principal');
	const naData = (p) => `SUM(IF(v.DATA_CONTRAT > '${VAZIA}', v.DATA_CONTRAT, IFNULL(v.DATA_CADASTRO, '${VAZIA}')) <= ${p}
		AND (v.DATA_DEMISSAO > ${p} OR (IFNULL(v.DATA_DEMISSAO, '${VAZIA}') <= '${VAZIA}' AND v.ATIVO = 'S')))`;
	const a = await um(ctx, `
		SELECT SUM(v.DATA_DEMISSAO BETWEEN :inicio AND :fim) AS desligados, ${naData(':antes')} AS no_inicio, ${naData(':fim')} AS no_fim
		  FROM ${pub}.cad_vend v
		 WHERE v.TIPO = 'F'
		   AND EXISTS (SELECT 1 FROM ${pri}.usuario_filial uf WHERE uf.LIG_ID_USUARIO = v.CODIGO AND uf.LIG_ID_FILIAL = :filial)`,
	{ antes: somarDias(ctx.inicio, -1) });
	return percentual(a.desligados, (n(a.no_inicio) + n(a.no_fim)) / 2);
}

const pendente = (dados) => ({ ...dados, calculo: null, pendente: PENDENTE });

module.exports = [
	pendente({
		chave: 'satisfacao_clientes_nps', nome: 'Satisfação dos clientes (NPS)', unidade: 'numero', sentido: 'MAIOR', perspectiva: 'CLIENTES', area: 'Diretoria',
		origem: 'Pesquisa de satisfação respondida pelo cliente',
		formula: '% de promotores (notas 9 e 10) − % de detratores (notas 0 a 6), em pontos',
	}),
	{
		chave: 'rotatividade_equipe', nome: 'Rotatividade da equipe', unidade: 'percentual', sentido: 'MENOR', perspectiva: 'PESSOAS', area: 'Pessoas',
		origem: 'Admissões e desligamentos no cadastro de colaboradores (funcionários com a empresa liberada)',
		formula: 'Desligamentos do período ÷ média de colaboradores (início e fim do período)',
		calculo: rotatividade,
	},
	pendente({
		chave: 'satisfacao_equipe_enps', nome: 'Satisfação da equipe (eNPS)', unidade: 'numero', sentido: 'MAIOR', perspectiva: 'PESSOAS', area: 'Pessoas',
		origem: 'Pesquisa de clima anônima respondida pela equipe',
		formula: '% de promotores − % de detratores entre os colaboradores, em pontos',
	}),
	pendente({
		chave: 'faltas_afastamentos', nome: 'Faltas e afastamentos', unidade: 'percentual', sentido: 'MENOR', perspectiva: 'PESSOAS', area: 'Pessoas',
		origem: 'Faltas e afastamentos lançados por colaborador',
		formula: 'Horas de falta ÷ horas previstas',
	}),
	pendente({
		chave: 'horas_treinamento_por_pessoa', nome: 'Horas de treinamento por pessoa', unidade: 'horas', sentido: 'MAIOR', perspectiva: 'PESSOAS', area: 'Pessoas',
		origem: 'Treinamentos registrados, com participantes',
		formula: 'Horas de treinamento no período ÷ colaboradores',
	}),
	pendente({
		chave: 'insatisfeitos_retorno_2_dias', nome: 'Clientes insatisfeitos com retorno em 2 dias', unidade: 'percentual', sentido: 'MAIOR', perspectiva: 'CLIENTES', area: 'Atendimento',
		origem: 'Respostas com nota de 0 a 6 e contato registrado no cliente',
		formula: 'Detratores com contato em até 2 dias ÷ detratores',
	}),
	pendente({
		chave: 'avaliacoes_desempenho_no_prazo', nome: 'Avaliações de desempenho feitas no prazo', unidade: 'percentual', sentido: 'MAIOR', perspectiva: 'PESSOAS', area: 'Pessoas',
		origem: 'Avaliações de desempenho registradas',
		formula: 'Avaliações concluídas na data ÷ avaliações previstas',
	}),
	pendente({
		chave: 'treinamentos_concluidos_no_prazo', nome: 'Treinamentos concluídos no prazo', unidade: 'percentual', sentido: 'MAIOR', perspectiva: 'PESSOAS', area: 'Pessoas',
		origem: 'Treinamentos previstos e concluídos',
		formula: 'Participações concluídas ÷ participações previstas',
	}),
	pendente({
		chave: 'pesquisas_enviadas_apos_entrega', nome: 'Pesquisas enviadas após a entrega', unidade: 'percentual', sentido: 'MAIOR', perspectiva: 'CLIENTES', area: 'Atendimento',
		origem: 'Envio automático da pesquisa ao concluir a venda ou o serviço',
		formula: 'Pesquisas enviadas ÷ entregas concluídas',
	}),
];
