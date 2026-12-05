/*
 * Tabelas fixas do Ranqueamento de Vendas (SAX desktop: VENDAS/forms_consulta/u_dashboardRanqueamentoVendas.pas e
 * GESTAOVENDAS/entidades/uParametrosRanqueVendas.pas).
 */

/** Permissões do desktop (394 - Dashboard de Vendas). */
const PERMISSOES = {
	acessar: '394.01',
	outros_vendedores: '394.02',
	outros_departamentos: '394.03',
	valores: '394.04',
	periodo: '394.05',
};
const NOMES_PERMISSOES = {
	'394.01': 'Acessar', '394.02': 'Visualizar outros vendedores', '394.03': 'Visualizar outros departamentos',
	'394.04': 'Visualizar valores financeiros', '394.05': 'Filtrar período',
};

/** Visões do ranqueamento ("Visualizar ranqueamento por" do desktop). */
const VISOES = { vendedor: 'Vendedores', departamento: 'Departamentos' };

/** Parâmetros padrão (TParametrosRanqueVendas.Create sem linha em parametros_ranquevendas). */
const PARAMETROS_PADRAO = {
	casas_decimais: 2, divisor: 1, valor_minimo: 0, tipo_minimo: 'FIXO', exibir_apelido: false, descontar_devolucoes: false, somar_frete: false,
	com_transacoes: false, devolucoes_da_lista: false,
};

/** TIPO_VENDA_PROPORCIONAL: mínimo fixo do parâmetro ou proporcional à meta do vendedor (Metas de Vendas). */
const TIPOS_MINIMO = { FIXO: 'Valor mínimo fixo', CADASTRO_METAS: 'Proporcional à meta do vendedor' };

/** Limite de período: o desktop não tinha; um ano já percorre muitas notas nas bases grandes. */
const MAX_DIAS = 366;

module.exports = { PERMISSOES, NOMES_PERMISSOES, VISOES, PARAMETROS_PADRAO, TIPOS_MINIMO, MAX_DIAS };
