/*
 * Indicadores comuns a todos os perfis: satisfação do cliente (NPS) e pessoas.
 * Cada perfil informa os alvos: `clientes` (resultado de clientes da diretoria que a satisfação influencia) e
 * `gerencia` (indicador da gerência que a equipe influencia).
 */
function comuns({ clientes, gerencia }) {
	return {
		DIRETORIA: [
			{ chave: 'satisfacao_clientes_nps', nivel: 'DIRETORIA', influencia: { [clientes]: 30 } },
		],
		GERENCIA: [
			{ chave: 'rotatividade_equipe', nivel: 'GERENCIA', influencia: { [gerencia]: 30 } },
			{ chave: 'satisfacao_equipe_enps', nivel: 'GERENCIA', influencia: { satisfacao_clientes_nps: 20, rotatividade_equipe: 50 } },
		],
		SUPERVISAO: [
			{ chave: 'faltas_afastamentos', nivel: 'SUPERVISAO', influencia: { [gerencia]: 30 } },
			{ chave: 'horas_treinamento_por_pessoa', nivel: 'SUPERVISAO', influencia: { [gerencia]: 20, satisfacao_equipe_enps: 30 } },
			{ chave: 'insatisfeitos_retorno_2_dias', nivel: 'SUPERVISAO', influencia: { satisfacao_clientes_nps: 40 } },
		],
		OPERACAO: [
			{ chave: 'avaliacoes_desempenho_no_prazo', nivel: 'OPERACAO', influencia: { satisfacao_equipe_enps: 30 } },
			{ chave: 'treinamentos_concluidos_no_prazo', nivel: 'OPERACAO', influencia: { horas_treinamento_por_pessoa: 60 } },
			{ chave: 'pesquisas_enviadas_apos_entrega', nivel: 'OPERACAO', influencia: { insatisfeitos_retorno_2_dias: 30 } },
		],
	};
}

const NIVEIS = ['DIRETORIA', 'GERENCIA', 'SUPERVISAO', 'OPERACAO'];

/**
 * Monta o modelo do perfil: em cada nível, os indicadores do perfil e depois os comuns.
 * `linhas`: [nível, chave, { indicador acima: peso de 0 a 100 }].
 */
function montar(linhas, alvos) {
	const extras = comuns(alvos);
	const itens = linhas.map(([nivel, chave, influencia = {}]) => ({ chave, nivel, influencia }));
	return NIVEIS.flatMap((nivel) => [...itens.filter((i) => i.nivel === nivel), ...extras[nivel]]);
}

module.exports = { comuns, montar };
