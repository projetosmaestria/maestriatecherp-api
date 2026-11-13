const { ETAPAS } = require('../excecao_bloqueio/regras');

/*
 * Campos dos Parâmetros de bloqueio de vendas (SAX desktop: VENDAS/ParametrosBloqueiaVenda.pas, tabela
 * principal.bloq_venda, uma linha só). Cada campo: a chave da tela, a coluna, o tipo e os limites. A conferência que
 * usa os parâmetros fica no desktop em _Shared/uClienteUtils.pas (BloqueiaVenda / BloqueiaGrupo).
 *
 * Tipos: "sn" (S/N), "dias" (inteiro, 0 = não confere), "moeda" (R$, 0 = não confere), "percentual" (0 = não confere).
 * `opcional`: coluna que nem todo banco tem (37 bancos não têm CONTROLE_SUCATA e 1 nem MAXIMO_VARIACAO_ABAIXO).
 */

const MAX_DIAS = 999999; // há banco com 999999 ("nunca") gravado
const MAX_MOEDA = 99999999.99; // DECIMAL(10,2)

const GRUPOS = [
	{
		chave: 'cliente', rotulo: 'O que bloqueia a venda',
		campos: [
			{ chave: 'cliente_bloqueado', coluna: 'BLOQUEADO', tipo: 'sn', rotulo: 'Cliente bloqueado no cadastro' },
			{ chave: 'cliente_inativo', coluna: 'INATIVO', tipo: 'sn', rotulo: 'Cliente inativo' },
			{ chave: 'cheques_devolvidos', coluna: 'CHEQ_DEVOLVIDO', tipo: 'sn', rotulo: 'Cheques devolvidos em aberto' },
			{ chave: 'dias_atraso', coluna: 'LIMITE_DIAS', tipo: 'dias', max: MAX_DIAS, rotulo: 'Recebimentos atrasados há mais de (dias)' },
			{ chave: 'dias_sem_comprar', coluna: 'DIAS_INATIVIDADE', tipo: 'dias', max: MAX_DIAS, rotulo: 'Sem comprar há mais de (dias)' },
			{ chave: 'cheques_carteira', coluna: 'CHEQ_CARTEIRA', tipo: 'moeda', max: MAX_MOEDA, rotulo: 'Cheques em carteira acima de (R$)' },
			{ chave: 'dias_serasa', coluna: 'DIAS_SERASA', tipo: 'dias', max: MAX_DIAS, rotulo: 'Consulta ao SERASA com mais de (dias)' },
			{ chave: 'controle_sucata', coluna: 'CONTROLE_SUCATA', tipo: 'sn', opcional: true, rotulo: 'Débito de sucata vencido' },
		],
	},
	{
		chave: 'credito', rotulo: 'Limite de crédito',
		campos: [
			{ chave: 'comparar_a_vencer', coluna: 'COMP_CONTRECEBER', tipo: 'sn', rotulo: 'Recebimentos a vencer' },
			{ chave: 'comparar_vencidos', coluna: 'COMP_ATRAZADOS', tipo: 'sn', rotulo: 'Recebimentos vencidos' },
			{ chave: 'dias_vencidos', coluna: 'COMP_DIAS', tipo: 'dias', max: MAX_DIAS, rotulo: 'Vencidos há mais de (dias)' },
			{ chave: 'comparar_pedidos_abertos', coluna: 'COMP_PEDABERTOS', tipo: 'sn', rotulo: 'Pedidos em aberto' },
			{ chave: 'comparar_pedido_atual', coluna: 'COMP_PEDATUAL', tipo: 'sn', rotulo: 'Pedido atual' },
			{ chave: 'comparar_cheques_carteira', coluna: 'COMP_CHEQCARTEIRA', tipo: 'sn', rotulo: 'Cheques em carteira' },
			{ chave: 'comparar_cheques_devolvidos', coluna: 'COMP_CHEQDEVOLVIDO', tipo: 'sn', rotulo: 'Cheques devolvidos' },
			{ chave: 'credito_zerado', coluna: 'CREDITO_ZERADO', tipo: 'sn', rotulo: 'Comparar também quem tem limite de crédito zerado' },
		],
	},
	{
		chave: 'precos', rotulo: 'Preços e descontos',
		campos: [
			{ chave: 'desconto_maximo', coluna: 'DESC_MAXIMO', tipo: 'percentual', max: 100, casas: 2, rotulo: 'Desconto máximo (%)' },
			{ chave: 'variacao_maxima', coluna: 'MAXIMO_VARIACAO_ABAIXO', tipo: 'percentual', max: 100, casas: 2, opcional: true, rotulo: 'Preço abaixo da tabela: variação máxima (%)' },
			{ chave: 'margem_minima', coluna: 'MARGEM_MIN', tipo: 'percentual', max: 999.999, casas: 3, rotulo: 'Margem mínima no orçamento (%)' },
			{ chave: 'rentabilidade', coluna: 'RENTABILIDADE', tipo: 'sn', rotulo: 'Conferir a rentabilidade de cada item no orçamento' },
		],
	},
	{
		chave: 'grupo', rotulo: 'Grupo de empresas',
		campos: [
			{ chave: 'grupo_bloqueados', coluna: 'GRUPO_BLOQ', tipo: 'sn', rotulo: 'Empresa do grupo bloqueada' },
			{ chave: 'grupo_inativos', coluna: 'GRUPO_INATIVO', tipo: 'sn', rotulo: 'Empresa do grupo inativa' },
			{ chave: 'grupo_cheques_devolvidos', coluna: 'GRUPO_CHEQ_DEVOL', tipo: 'sn', rotulo: 'Cheques devolvidos de empresa do grupo' },
			{ chave: 'grupo_dias_atraso', coluna: 'GRUPO_DIAS_ATRASO', tipo: 'sn', rotulo: 'Recebimentos atrasados de empresa do grupo' },
		],
	},
	{
		chave: 'aviso', rotulo: 'Ao bloquear',
		campos: [
			{ chave: 'exibir_motivos', coluna: 'MSG', tipo: 'sn', rotulo: 'Exibir a mensagem com os motivos do bloqueio' },
			{ chave: 'exibir_consulta', coluna: 'EXIBIR_CONSULTA', tipo: 'sn', rotulo: 'Exibir a consulta detalhada do cliente' },
			{ chave: 'liberacao_manual', coluna: 'LIBMANUAL', tipo: 'sn', rotulo: 'Permitir a liberação manual por quem tem permissão' },
		],
	},
];

// Momento da conferência: em cada etapa da venda, só a mensagem ou a mensagem e o bloqueio (colunas <prefixo>_MSG/_BLOQ)
const PREFIXOS = {
	orcamento_inicio: 'ORC_INICIO', orcamento_fim: 'ORC_FIM', fin_orcamento: 'FIN_ORC', fin_pedido: 'FIN_PED',
	faturamento_inicio: 'FAT_INICIO', faturamento_fim: 'FAT_FIM', ordem_faturamento: 'ORDEM_FAT', alteracao_pedido: 'ALT_PED',
};
const MOMENTOS = ETAPAS.map((e) => ({ chave: e.chave, rotulo: e.rotulo, mensagem: `${PREFIXOS[e.chave]}_MSG`, bloqueio: `${PREFIXOS[e.chave]}_BLOQ` }));

const CAMPOS = GRUPOS.flatMap((g) => g.campos.map((c) => ({ ...c, grupo: g.chave })));
const COLUNAS = [...CAMPOS.map((c) => c.coluna), ...MOMENTOS.flatMap((m) => [m.mensagem, m.bloqueio])];

module.exports = { GRUPOS, CAMPOS, MOMENTOS, COLUNAS };
