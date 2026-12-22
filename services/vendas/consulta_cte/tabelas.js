/*
 * Valores fixos da Consulta CTE (SAX desktop: VENDAS/forms_consulta/u_consultaCTE.pas, TFRM_ConsultaCTE). As
 * descrições de situação, tipo, serviço e tomador são as do Relatório CTE (services/vendas/relatorio_cte/tabelas).
 */
const relatorio = require('../relatorio_cte/tabelas');

/** Permissões do desktop usadas pela tela (033 - Faturamento - Consultas). */
const PERMISSOES = {
	consultar: '033.01',
	dacte: '033.02',
	transmitir: '033.20',
	cancelar: '033.03',
	excluir_saida: '033.04',
	excluir_entrada: '033.09',
	totalizar: '033.22',
};
/** Transmissão em lote (471 - Transmissão de NF em Lote): abrir as operações, transmitir e a relação de divergências. */
const PERMISSOES_LOTE = { acessar: '471.01', transmitir: '471.02', relatorio: '471.03' };
const NOMES_PERMISSOES_LOTE = { '471.01': 'Consultar', '471.02': 'Transmitir', '471.03': 'Relatórios' };
const NOMES_PERMISSOES = { '033.01': 'Consultar', '033.02': '(Re)Imprimir faturamento', '033.20': 'Nota Fiscal Eletrônica (NF-e)', '033.03': 'Cancelar (Saída)', '033.04': 'Excluir (Saída)', '033.09': 'Excluir (Entrada)', '033.22': 'Totalizar Registros' };

/** Situações filtráveis (os checkboxes do desktop); P (pendente) e T (transmitida) entram sempre, como no desktop. */
const SITUACOES_FILTRO = { A: 'Autorizadas', N: 'Não transmitidas', D: 'Denegadas', R: 'Rejeitadas', C: 'Canceladas' };
const SITUACOES_SEMPRE = ['P', 'T'];

/** "Situação" do desktop (CANCELADA): todas, só canceladas, só não canceladas. */
const CANCELAMENTO = { todas: 'Todas', canceladas: 'Canceladas', nao_canceladas: 'Não canceladas' };

/** Ambiente e forma de emissão (os CASE do ExibirDados do desktop). */
const AMBIENTES = { 1: 'Produção', 2: 'Homologação' };
const EMISSOES = { 1: 'Normal', 2: 'Contingência FS', 3: 'Contingência SCAN', 4: 'Contingência DPEC', 5: 'Contingência FS-DA', 7: 'Contingência SVC-RS', 8: 'Contingência SVC-SP' };
const IND_IE_TOMADOR = { 1: 'Contribuinte ICMS', 2: 'Contribuinte isento de inscrição', 9: 'Não contribuinte' };

/**
 * Situações em que o CT-e pode ser excluído na web: não transmitido ou rejeitado. O desktop só barrava autorizado e
 * cancelado; transmitido/pendente (a SEFAZ ainda pode autorizar) e denegado (o número fica usado) não são excluídos.
 */
const EXCLUIVEIS = ['N', 'R'];

/** O desktop abre com os últimos 30 dias. */
const DIAS_PADRAO = 30;
const LIMITE_PAGINA = 500;
const LIMITE_EXPORTACAO = 20000;

module.exports = {
	PERMISSOES, NOMES_PERMISSOES, PERMISSOES_LOTE, NOMES_PERMISSOES_LOTE, SITUACOES: relatorio.SITUACOES, TIPOS_CTE: relatorio.TIPOS_CTE, TIPOS_SERVICO: relatorio.TIPOS_SERVICO,
	MODAIS: relatorio.MODAIS, TOMADORES: relatorio.TOMADORES, SITUACOES_FILTRO, SITUACOES_SEMPRE, CANCELAMENTO, AMBIENTES, EMISSOES, IND_IE_TOMADOR,
	EXCLUIVEIS, DIAS_PADRAO, LIMITE_PAGINA, LIMITE_EXPORTACAO,
};
