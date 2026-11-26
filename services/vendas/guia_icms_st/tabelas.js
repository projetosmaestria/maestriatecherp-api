/*
 * Tabelas fixas das Informações p/Guia Recolhimento ICMS-ST (SAX desktop:
 * VENDAS/form_cadastro/u_cadastroItensGuiaSubstituicaoTributaria.pas).
 */

/** O desktop não tem permissão no menu; gerar e excluir o pagamento usam as de Pagamentos - Lançamentos (115). */
const PERMISSOES = {
	gerar: { codigo: '115.02', nome: 'Novo', caminho: 'Aba Financeiro &gt; Pagamentos - Lançamentos' },
	excluir: { codigo: '115.04', nome: 'Excluir', caminho: 'Aba Financeiro &gt; Pagamentos - Lançamentos' },
};

/** Situação da guia na lista de notas. */
const SITUACOES = {
	todas: 'Todas',
	sem_guia: 'Sem valores de guia',
	com_valores: 'Com valores sem pagamento',
	com_pagamento: 'Com pagamento gerado',
};

/** De onde veio a linha de recuperacao_st (GERADO_POR). Só as da guia (ou sem linha) podem ser alteradas aqui. */
const ORIGENS = { NOTA: 'Nota fiscal', SPED: 'SPED', GUIA: 'Guia' };

/** Documento e histórico do título, como o desktop. */
const PREFIXO_DOCUMENTO = 'GENRE';
const HISTORICO = 'Guia Nacional de Recolhimento de Tributos Estaduais. Ref.ICMS_ST.';

/** Sem período e sem busca, a lista abre com os últimos 90 dias. */
const DIAS_PADRAO = 90;
const MAX_NOTAS = 5000;
const MAX_ITENS = 2000;

module.exports = { PERMISSOES, SITUACOES, ORIGENS, PREFIXO_DOCUMENTO, HISTORICO, DIAS_PADRAO, MAX_NOTAS, MAX_ITENS };
