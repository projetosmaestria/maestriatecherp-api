/*
 * Tabelas fixas do Controle de Sucata (SAX desktop: VENDAS/forms_consulta/uFrmConsultaControleSucata,
 * data_module/uDmControleSucata, forms_filtro/uFrmFiltroControleSucata, form_cadastro/uFrmCadastroControleSucata,
 * _Shared/forms_cadastro/uFrmAlterarVencimentoControleSucata e _Shared/entidade/uLancamentoSucata).
 */

/** Tipos de documento (lancamento_sucata.TIPO_DOCUMENTO). O faturamento é gerado pela NF (TControleSucataUtils). */
const TIPOS_DOCUMENTO = { FATURAMENTO: 'Faturamento', LANCAMENTO_DIRETO: 'Lançamento direto' };
const SALDO_ANTERIOR = 'SALDO_ANTERIOR';
const LANCAMENTO_DIRETO = 'LANCAMENTO_DIRETO';

/** Movimentos (TIPO_MOVIMENTO): o crédito soma e o débito subtrai a quantidade de sucata do cliente. */
const MOVIMENTOS = { CREDITO: 'Crédito', DEBITO: 'Débito' };

/** Aceite (o filtro do desktop não chegava à consulta: mostrava todos; aqui o padrão é Todos). */
const ACEITES = { todos: 'Todos', S: 'Aceitos', N: 'Não aceitos' };

/** Data do período e do saldo anterior: vencimento (padrão do desktop), lançamento ou faturamento. */
const DATAS = { vencimento: 'Vencimento', lancamento: 'Lançamento', faturamento: 'Faturamento' };

/** Máximo das faixas de valor e de quantidade do filtro do desktop. */
const FAIXA_MAXIMA = 9999999.99;
/** decimal(15,2) */
const MAXIMO_LANCAMENTO = 9999999999999.99;

/** Permissões. A 718.06 e a 718.08, conferidas também pelo desktop, entraram no catálogo por script_permissoes_sem_catalogo.sql. */
const PERMISSOES = {
	acessar: '718.01',
	novo: '718.02',
	alterar: '718.03',
	excluir: '718.04',
	alterar_vencimento: '718.06',
	aceitar: '718.08',
	outros_vendedores: '464.10', // o filtro do desktop prende o vendedor ao usuário sem esta (a da Conta Corrente do Vendedor)
};

module.exports = { TIPOS_DOCUMENTO, SALDO_ANTERIOR, LANCAMENTO_DIRETO, MOVIMENTOS, ACEITES, DATAS, FAIXA_MAXIMA, MAXIMO_LANCAMENTO, PERMISSOES };
