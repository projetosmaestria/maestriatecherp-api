/*
 * Indicadores da carteira de clientes.
 *
 * Compra do cliente: a regra única de utils/compras_cliente.js (nota de cliente não cancelada, de transação de saída,
 * pela data de emissão), usada pelo dashboard Reativação de clientes (controllers/vendas/clientes_reativacao.js),
 * aqui só com as notas da empresa do indicador. Carteira: clientes ativos no cadastro, sem bloqueio e sem os "cliente
 * contato" (prospects), como naquele dashboard. O cadastro de clientes é compartilhado entre as empresas.
 * Dias para cliente em risco e inativo: parâmetros da empresa (principal.empresa_parametros), padrão 90 e 180.
 * Contatos: "Efetuar contato" da Gestão de Vendas (publico.cad_clie_auditoria, registro manual com o canal em STATUS;
 * services/vendas/gestao_vendas/dashboard_acoes.js).
 */
const { n, dividir, percentual, diasUteis, um, umaVez } = require('./apoio');

// Carregado só no cálculo: o utilitário traz os módulos de permissão e de filiais
const compras = () => require('../../../../utils/compras_cliente');
const FILIAL = ' AND nf.FILIAL = :filial';
const CARTEIRA = "cl.ATIVO = 'S' AND IFNULL(cl.BLOQUEADO, 'N') <> 'S' AND IFNULL(cl.CLIENTE_CONTATO, 'N') <> 'S'";
const CANAIS = ['TELEFONE', 'WHATSAPP', 'EMAIL', 'OUTRO']; // CANAIS_NOVOS de dashboard_acoes_regras.js
const PADRAO_RISCO = 90;
const PADRAO_INATIVO = 180;

/** Dias de risco e de inativo da empresa, com a mesma validação do dashboard de reativação. */
function diasDaEmpresa(ctx) {
	return umaVez(ctx, 'clientes|dias', async () => {
		let p = {};
		try {
			p = await um(ctx, `SELECT reativacao_dias_risco AS risco, reativacao_dias_inativo AS inativo FROM ${ctx.banco('principal')}.empresa_parametros WHERE empresa_id = :filial`);
		} catch (erro) { p = {}; } // base sem as colunas do parâmetro: vale o padrão
		let risco = n(p.risco) || PADRAO_RISCO;
		let inativo = n(p.inativo) || PADRAO_INATIVO;
		if (!(risco >= 1 && inativo > risco)) { risco = PADRAO_RISCO; inativo = PADRAO_INATIVO; }
		return { risco, inativo };
	});
}

/** Clientes da carteira com compra dentro dos dias de risco, contados até o fim do período. */
async function clientesAtivos(ctx) {
	const { risco } = await diasDaEmpresa(ctx);
	const a = await um(ctx, `
		SELECT COUNT(DISTINCT nf.CODIGO_CLI_FOR) AS clientes
		${compras().DE(FILIAL)} AND nf.DATA_EMISSAO > :fim - INTERVAL :risco DAY AND nf.DATA_EMISSAO <= :fim
		   AND nf.CODIGO_CLI_FOR IN (SELECT cl.CODIGO FROM ${ctx.banco('publico')}.cad_clie cl WHERE ${CARTEIRA})`, { risco });
	return n(a.clientes);
}

async function positivacaoCarteira(ctx) {
	const pub = ctx.banco('publico');
	const a = await um(ctx, `
		SELECT (SELECT COUNT(*) FROM ${pub}.cad_clie cl WHERE ${CARTEIRA}) AS carteira,
		       (SELECT COUNT(DISTINCT nf.CODIGO_CLI_FOR) ${compras().DE(FILIAL)} AND nf.DATA_EMISSAO BETWEEN :inicio AND :fim
		           AND nf.CODIGO_CLI_FOR IN (SELECT cl.CODIGO FROM ${pub}.cad_clie cl WHERE ${CARTEIRA})) AS compraram`);
	return percentual(a.compraram, a.carteira);
}

/** Como o dashboard de reativação: comprou no período depois de ficar mais que os dias de inativo sem comprar. */
async function clientesReativados(ctx) {
	const { inativo } = await diasDaEmpresa(ctx);
	const c = compras();
	const a = await um(ctx, `
		SELECT COUNT(DISTINCT x.cliente) AS clientes
		  FROM (SELECT nf.CODIGO_CLI_FOR cliente, nf.DATA_EMISSAO data,
		               (SELECT MAX(u.DATA_EMISSAO) ${c.DE(' AND u.FILIAL = :filial', 'u', 'tu')} AND u.CODIGO_CLI_FOR = nf.CODIGO_CLI_FOR AND u.DATA_EMISSAO < nf.DATA_EMISSAO) anterior
		          ${c.DE(FILIAL)} AND nf.DATA_EMISSAO BETWEEN :inicio AND :fim
		           AND nf.CODIGO_CLI_FOR IN (SELECT cl.CODIGO FROM ${ctx.banco('publico')}.cad_clie cl WHERE ${CARTEIRA})) x
		 WHERE x.anterior IS NOT NULL AND DATEDIFF(x.data, x.anterior) > :inativo`, { inativo });
	return n(a.clientes);
}

/**
 * Contatos efetuados com clientes no período, por colaborador que registrou e por dia útil. O contato não guarda a
 * empresa: valem os registrados por colaboradores com a empresa liberada (Liberação de filial).
 */
async function contatosPorVendedorDia(ctx) {
	const a = await um(ctx, `
		SELECT COUNT(*) AS contatos, COUNT(DISTINCT a.LIG_ID_USUARIO) AS vendedores
		  FROM ${ctx.banco('publico')}.cad_clie_auditoria a
		 WHERE a.DATA_REGISTRO BETWEEN :inicio AND :fim AND COALESCE(a.REGISTRO, 'False') <> 'True' AND a.\`STATUS\` IN (:canais)
		   AND EXISTS (SELECT 1 FROM ${ctx.banco('principal')}.usuario_filial uf WHERE uf.LIG_ID_USUARIO = a.LIG_ID_USUARIO AND uf.LIG_ID_FILIAL = :filial)`,
	{ canais: CANAIS });
	return dividir(a.contatos, n(a.vendedores) * diasUteis(ctx.inicio, ctx.fim));
}

module.exports = [
	{
		chave: 'clientes_ativos', nome: 'Clientes ativos', unidade: 'numero', sentido: 'MAIOR', perspectiva: 'CLIENTES', area: 'Diretoria',
		origem: 'Notas fiscais de venda por cliente e os dias para cliente em risco dos parâmetros da empresa',
		formula: 'Clientes da carteira com compra nos últimos 90 dias (ou nos dias para cliente em risco da empresa), até o fim do período',
		calculo: clientesAtivos,
	},
	{
		chave: 'positivacao_carteira', nome: 'Positivação da carteira', unidade: 'percentual', sentido: 'MAIOR', perspectiva: 'CLIENTES', area: 'Comercial',
		origem: 'Cadastro de clientes ativos e notas fiscais de venda do período',
		formula: 'Clientes da carteira que compraram no período ÷ clientes da carteira',
		calculo: positivacaoCarteira,
	},
	{
		chave: 'clientes_reativados', nome: 'Clientes reativados', unidade: 'numero', sentido: 'MAIOR', perspectiva: 'CLIENTES', area: 'Vendas',
		origem: 'Notas fiscais de venda por cliente e os dias para cliente inativo dos parâmetros da empresa',
		formula: 'Clientes inativos (sem comprar há mais de 180 dias, ou os dias da empresa) que voltaram a comprar no período',
		calculo: clientesReativados,
	},
	{
		chave: 'contatos_por_vendedor_dia', nome: 'Contatos e visitas por vendedor ao dia', unidade: 'numero', sentido: 'MAIOR', perspectiva: 'CLIENTES', area: 'Vendas',
		origem: 'Contatos efetuados registrados nos clientes',
		formula: 'Contatos registrados no período ÷ colaboradores que registraram contato ÷ dias úteis do período',
		calculo: contatosPorVendedorDia,
	},
];
