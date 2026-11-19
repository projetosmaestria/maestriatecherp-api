/*
 * Tabelas fixas da Conta Corrente do Vendedor (SAX desktop: VENDAS/forms_consulta/u_FrmConsultaContaCorrenteVendedor,
 * u_dm_ContaCorrenteVendedor, uFrmFiltroContaCorrenteVendedor, u_FrmCadastroContaCorrenteVendedor e
 * FINANCEIRO/entidade/uLancamentoContaCorrente).
 */

/** Tipos de documento (lancamento_conta_corrente.TIPO_DOCUMENTO, TEnumTipoDocumentoContaCorrente). */
const TIPOS_DOCUMENTO = {
	FATURAMENTO: 'Faturamento',
	FRETE: 'Frete',
	DESCONTO: 'Desconto',
	CONHECIMENTO_FRETE: 'Conhecimento de frete',
	BRINDE: 'Brinde',
	LANCAMENTO_DIRETO: 'Lançamento direto',
};
const SALDO_ANTERIOR = 'SALDO_ANTERIOR';
const LANCAMENTO_DIRETO = 'LANCAMENTO_DIRETO';

/** Movimentos (TIPO_MOVIMENTO). */
const MOVIMENTOS = { CREDITO: 'Crédito', DEBITO: 'Débito' };

/** "Aceitos" do filtro do desktop (padrão: Sim). */
const ACEITES = { S: 'Aceitos', N: 'Não aceitos', todos: 'Todos' };

/** Data do período: a do faturamento (padrão do desktop) ou a do lançamento. */
const DATAS = { faturamento: 'Data do faturamento', lancamento: 'Data do lançamento' };

/** Valor máximo das faixas de valor do filtro do desktop. */
const VALOR_MAXIMO = 9999999.99;

/** Permissões da tela (464 - Conta Corrente do Vendedor). */
const PERMISSOES = {
	acessar: '464.01',
	lancamento_direto: '464.02', // incluir lançamento direto, escolher o vendedor e ver os produtos do lançamento direto
	alterar: '464.06',
	excluir: '464.07',
	aceitar: '464.08',
	verificacao_financeira: '464.09',
	outros_vendedores: '464.10',
	todos_departamentos: '464.15',
};

module.exports = { TIPOS_DOCUMENTO, SALDO_ANTERIOR, LANCAMENTO_DIRETO, MOVIMENTOS, ACEITES, DATAS, VALOR_MAXIMO, PERMISSOES };
