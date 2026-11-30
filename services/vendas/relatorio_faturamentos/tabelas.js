/*
 * Valores fixos do Relatório Gerenciador de Faturamento (TRel_NotasFiscais do desktop, VENDAS/RELNOTASFISCAIS.pas).
 * As descrições são as das listas da tela do desktop.
 */

/** Menu do desktop: Gerenciador de faturamentos > 05 - Relatórios. */
const PERMISSOES = { acessar: '033.05' };

/** Tipo da transação (cmbTipoMov). */
const TIPOS = {
	L: 'Complemento', C: 'Compra/aquisição', H: 'Conhecimento de transporte', D: 'Devolução', O: 'Outra', T: 'Transferência', V: 'Venda/prestação', P: 'Permuta',
};

/** Situação da nota (cmbSituacao); "normal" = nem cancelada, nem denegada, nem rejeitada. */
const SITUACOES = { A: 'Autorizada', N: 'Não transmitida', C: 'Cancelada', D: 'Denegada', R: 'Rejeitada', normal: 'Normal' };

/** Data do período (cmbFiltroData). */
const DATAS = { emissao: 'Data de emissão', saida: 'Data de saída/entrada' };

/** Entrada ou saída (cmbEntSai, pela transação). */
const ENT_SAI = { E: 'Entradas', S: 'Saídas' };

/** Ordenar por (cmbOrdenar). */
const ORDENS = {
	cliente: 'Cliente/fornecedor', saida: 'Data de saída/entrada', numero: 'Número do faturamento', emissao: 'Data de emissão', codigo: 'Código do cliente/fornecedor', cfop: 'CFOP',
};

/** Agrupar por (cmbAgrupar). */
const AGRUPAMENTOS = { cliente: 'Cliente/fornecedor', vendedor: 'Vendedor', projeto: 'Projeto', plano: 'Plano financeiro', cfop: 'CFOP' };

/** Exibir nome do cliente/fornecedor (cmbExibirNomeCliForGerenc; o padrão vem do parâmetro EXIBIR_NOME_CLI_FOR_GERENC). */
const NOMES_CLIFOR = { R: 'Razão social', F: 'Fantasia', RF: 'Razão social / fantasia', FR: 'Fantasia / razão social' };

/** Exibir nome do vendedor (cmbExibirNomeVende). */
const NOMES_VENDEDOR = { nome: 'Nome', apelido: 'Apelido' };

/** Coluna de contato (rdgExibirCNPJ). */
const CONTATOS = { documento: 'CPF/CNPJ', telefone: 'Telefones' };

/** Situação do item (grupo Produtos do desktop); "Z" (sem situação) sempre entra. */
const STATUS_PRODUTO = { A: 'Aprovados', C: 'Cortesia', G: 'Garantia', P: 'Produção', D: 'Repasse direto' };

/** Código do produto mostrado (grupo Exibir código). */
const CODIGOS_PRODUTO = { codigo: 'Código', barras: 'Código de barras', ident1: 'Identificação 1', outro: 'Outro código', referencia: 'Referência' };

/** O que o relatório mostra abaixo de cada nota (grupo Exibir do desktop, mais a linha de impostos). */
const DETALHES = { impostos: 'Impostos retidos', produtos: 'Produtos', servicos: 'Serviços', parcelas: 'Parcelas', vendedores: 'Vendedores' };

/** Planilhas do desktop (botões Excel e Excel produtos). */
const PLANILHAS = {
	geral: 'Planilha geral',
	transacao: 'Agrupada por transação',
	plano: 'Agrupada por plano financeiro',
	transportadora: 'Notas, transportadora e pedidos',
	produtos: 'Faturamentos por produto',
	categorias: 'Faturamentos por transação, produto e categoria',
};

const LIMITES = { pagina: 500, relatorio: 2000, relatorio_detalhes: 600, planilha: 20000, planilha_produtos: 50000, dias: 1100 };

module.exports = {
	PERMISSOES, TIPOS, SITUACOES, DATAS, ENT_SAI, ORDENS, AGRUPAMENTOS, NOMES_CLIFOR, NOMES_VENDEDOR, CONTATOS, STATUS_PRODUTO, CODIGOS_PRODUTO, DETALHES, PLANILHAS, LIMITES,
};
