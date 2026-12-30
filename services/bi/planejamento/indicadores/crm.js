/*
 * Indicadores do funil de vendas (CRM): leads e oportunidades.
 *
 * Oportunidade: principal.crm_oportunidade; a empresa é a da estratégia (crm_estrategia.LIG_ID_EMPRESA), como a
 * visibilidade em controllers/crm/oportunidade.js. Lead que virou oportunidade: LEAD_ORIGEM_ID (controllers/crm/lead.js).
 * Contatos: notas manuais dos leads e das oportunidades (crm_lead_auditoria e crm_oportunidade_auditoria; automático =
 * REGISTRO 'True' ou STATUS 'HISTORICO', como controllers/crm/lead_historico_filtros.js).
 * O status e a fase da oportunidade dizem só se ela está encerrada, não se foi ganha ou perdida: por isso a conversão e
 * o ciclo de venda ficam sem cálculo.
 */
const { n, dividir, diasUteis, um } = require('./apoio');

const MODULO = 'CRM';
const SEM_GANHA = 'A oportunidade registra só que foi encerrada (status e fase), sem dizer se foi ganha ou perdida: falta esse lançamento no CRM';
const MANUAL = (a) => `COALESCE(${a}.REGISTRO, 'False') <> 'True' AND COALESCE(${a}.STATUS, '') <> 'HISTORICO'`;

async function oportunidadesQualificadas(ctx) {
	const pri = ctx.banco('principal');
	const a = await um(ctx, `
		SELECT COUNT(*) AS oportunidades
		  FROM ${pri}.crm_estrategia e
		  JOIN ${pri}.crm_oportunidade o ON o.LIG_ID_ESTRATEGIA = e.ID_ESTRATEGIA
		 WHERE e.LIG_ID_EMPRESA = :filial AND o.LEAD_ORIGEM_ID > 0 AND o.DATA_CADASTRO BETWEEN :inicio AND :fim`);
	return n(a.oportunidades);
}

/** Notas manuais em leads e oportunidades das estratégias da empresa, por colaborador que registrou e por dia útil. */
async function contatosProspeccao(ctx) {
	const pri = ctx.banco('principal');
	const linhas = await ctx.consultar(`
		SELECT a.LIG_ID_USUARIO AS usuario, COUNT(*) AS contatos
		  FROM ${pri}.crm_estrategia e
		  JOIN ${pri}.crm_lead l ON l.LIG_ID_ESTRATEGIA = e.ID_ESTRATEGIA
		  JOIN ${pri}.crm_lead_auditoria a ON a.LIG_ID_LEAD = l.ID_LEAD
		 WHERE e.LIG_ID_EMPRESA = :filial AND a.DATA_REGISTRO BETWEEN :inicio AND :fim AND ${MANUAL('a')}
		 GROUP BY a.LIG_ID_USUARIO
		UNION ALL
		SELECT a.LIG_ID_USUARIO AS usuario, COUNT(*) AS contatos
		  FROM ${pri}.crm_estrategia e
		  JOIN ${pri}.crm_oportunidade o ON o.LIG_ID_ESTRATEGIA = e.ID_ESTRATEGIA
		  JOIN ${pri}.crm_oportunidade_auditoria a ON a.LIG_ID_OPORTUNIDADE = o.ID_OPORTUNIDADE
		 WHERE e.LIG_ID_EMPRESA = :filial AND a.DATA_REGISTRO BETWEEN :inicio AND :fim AND ${MANUAL('a')}
		 GROUP BY a.LIG_ID_USUARIO`);
	const contatos = linhas.reduce((s, l) => s + n(l.contatos), 0);
	const vendedores = new Set(linhas.map((l) => n(l.usuario))).size;
	return dividir(contatos, vendedores * diasUteis(ctx.inicio, ctx.fim));
}

module.exports = [
	{
		chave: 'conversao_oportunidades', nome: 'Conversão de oportunidades', unidade: 'percentual', sentido: 'MAIOR', perspectiva: 'CLIENTES', area: 'Vendas', modulo: MODULO,
		origem: 'Funil de vendas (oportunidades do CRM)',
		formula: 'Oportunidades ganhas ÷ oportunidades encerradas',
		calculo: null,
		pendente: SEM_GANHA,
	},
	{
		chave: 'ciclo_venda', nome: 'Ciclo de venda', unidade: 'dias', sentido: 'MENOR', perspectiva: 'PROCESSOS', area: 'Vendas', modulo: MODULO,
		origem: 'Datas de abertura e de ganho da oportunidade',
		formula: 'Média de dias entre abrir e ganhar a oportunidade',
		calculo: null,
		pendente: SEM_GANHA,
	},
	{
		chave: 'oportunidades_qualificadas', nome: 'Oportunidades qualificadas', unidade: 'numero', sentido: 'MAIOR', perspectiva: 'CLIENTES', area: 'Marketing', modulo: MODULO,
		origem: 'Leads convertidos em oportunidade no CRM',
		formula: 'Oportunidades criadas no período a partir de um lead',
		calculo: oportunidadesQualificadas,
	},
	{
		chave: 'contatos_prospeccao_vendedor_dia', nome: 'Contatos de prospecção por vendedor ao dia', unidade: 'numero', sentido: 'MAIOR', perspectiva: 'CLIENTES', area: 'Vendas', modulo: MODULO,
		origem: 'Anotações registradas nos leads e nas oportunidades do CRM',
		formula: 'Anotações registradas no período ÷ colaboradores que registraram ÷ dias úteis do período',
		calculo: contatosProspeccao,
	},
];
