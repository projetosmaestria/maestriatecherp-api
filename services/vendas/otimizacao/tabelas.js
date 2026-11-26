/*
 * Constantes da limpeza de vendas do desktop (menu Utilitários): Otimiza Orçamento e Otimiza Pedido de Venda
 * (VENDAS/ExcluirPed.pas, permissões 316 e 317) e Otimiza Faturamento (_Shared/ExcluirNotas.pas, permissão 384).
 * As tabelas e a ordem das exclusões são as do desktop.
 */

const TIPOS = {
	orcamento: { rotulo: 'Orçamentos de venda', singular: 'orçamento', log: 'ORÇAMENTO', permissao: '316.01', caminho: '316 - Limpeza - Orçamentos' },
	pedido: { rotulo: 'Pedidos de venda', singular: 'pedido', log: 'PEDIDO', permissao: '317.01', caminho: '317 - Limpeza - Pedidos' },
};
const PERMISSAO_NOTAS = { codigo: '384.01', caminho: '384 - Otimização > Limpeza de Notas Fiscais' };

// Situações que cada tela lista (os checkboxes do desktop, todos marcados ao abrir)
const SITUACOES = {
	orcamento: {
		sistema: { rotulo: 'Em aberto (gerado no sistema)', situacao: 'EA' },
		fora: { rotulo: 'Em aberto (gerado fora do sistema)', situacao: 'EA' },
		reprovado: { rotulo: 'Reprovado', situacao: 'RE' },
	},
	pedido: {
		AI: { rotulo: 'Em aberto (aprovado integralmente)', situacao: 'AI' },
		AP: { rotulo: 'Em aberto (aprovado parcialmente)', situacao: 'AP' },
		FI: { rotulo: 'Faturado integralmente', situacao: 'FI' },
		FP: { rotulo: 'Faturado parcialmente', situacao: 'FP' },
		BM: { rotulo: 'Baixado manualmente', situacao: 'BM' },
	},
};
const SITUACOES_NOMES = { EA: 'Em aberto', RE: 'Reprovado', AI: 'Aprovado integralmente', AP: 'Aprovado parcialmente', FI: 'Faturado integralmente', FP: 'Faturado parcialmente', BM: 'Baixado manualmente' };

// Exclusão do orçamento/pedido (btnExcluirClick), nesta ordem: [tabela, coluna do código]. A reserva de lotes do
// orçamento sai pela rotina única de estoque (lotes.excluirNaLimpeza), antes do cabeçalho.
const FILHAS_PEDIDO = [
	['grad_orca', 'ORCAMENTO'], ['pro_orca', 'ORCAMENTO'], ['comp_orca', 'ORCAMENTO'], ['carac_orca', 'ORCAMENTO'],
	['ser_orca', 'ORCAMENTO'], ['check_os', 'OS'], ['vend_orca', 'ORCAMENTO'], ['par_orca', 'ORCAMENTO'], ['obs_orc', 'ORCAMENTO'],
];

// Exclusão da nota (ExclusaoDados), nesta ordem: [tabela, coluna da nota]. Os lotes/séries do cadastro (publico), o
// movimento de lotes da nota e a reserva de lotes do faturamento saem pela rotina única de estoque
// (lotes.excluirNaLimpeza), entre as duas listas, como no desktop.
const FILHAS_NOTA_ANTES_LOTES = [
	['dados_exportacao', 'FATUR'], ['desp_fatur', 'FATUR'], ['mvto_produtos', 'CHAVE_MVTO'], ['mvto_servicos', 'CHAVE_MVTO'], ['mvto_tributos', 'CHAVE_MVTO'],
	['obs_mvto_prod', 'CHAVE_MVTO'], ['margem_mvto_prod', 'CHAVE_MVTO'],
];
const FILHAS_NOTA_DEPOIS_LOTES = [
	['mvto_saldos', 'CHAVE_MVTO'], ['ref_mvto', 'MOVIMENTACAO'], ['fatur_refer', 'REFERENCIADOR'], ['adic_fatur', 'FATUR'],
	['di_fatur', 'FATUR'], ['pedidos_nf', 'NF'], ['itens_ped_fatur', 'FATUR'], ['xml_fatur', 'FATUR'], ['vend_nf', 'COD_NF'],
];
const COMISSOES_NOTA = [['comis_pgto', 'COD_NF'], ['comis_ger', 'COD_NF']]; // só com a opção "Financeiro"
const DEPOIS_FINANCEIRO = [['fatur_cidade_servico', 'ID_FATUR']];

/*
 * Referências que o banco não deixa apagar (chave estrangeira RESTRICT) e o desktop não apaga: com elas o desktop
 * apagava os itens e falhava no cabeçalho, deixando o registro pela metade. Aqui o registro fica de fora com o motivo.
 * [banco ('pri'|'fin'), tabela, coluna, motivo]
 */
const BLOQUEIOS_PEDIDO = [
	['pri', 'hist_orc', 'ORCAMENTO', 'tem histórico de alterações'],
	['pri', 'ajuste_empenho_pedido', 'PEDIDO', 'tem ajuste de empenho'],
	['pri', 'pedidos_lotes_producao', 'idpedido', 'está em lote de produção'],
];
const BLOQUEIOS_NOTA = [
	['fin', 'contas_comis', 'COD_NF', 'tem comissão lançada no financeiro'],
	['pri', 'gnre', 'NOTA_FISCAL_ID', 'tem GNRE'],
	['pri', 'lote_produtorruralnotas', 'LIG_ID_NOTA', 'está em lote de produtor rural'],
	['pri', 'postagem_reversa_correios', 'NOTA_FISCAL_ID', 'tem postagem reversa nos Correios'],
];

const LIMITE_LISTA = 5000;
const LIMITE_LOTE = 200; // registros por requisição de exclusão (a tela manda em lotes, com progresso)

module.exports = {
	TIPOS, PERMISSAO_NOTAS, SITUACOES, SITUACOES_NOMES, FILHAS_PEDIDO, FILHAS_NOTA_ANTES_LOTES, FILHAS_NOTA_DEPOIS_LOTES, COMISSOES_NOTA, DEPOIS_FINANCEIRO,
	BLOQUEIOS_PEDIDO, BLOQUEIOS_NOTA, LIMITE_LISTA, LIMITE_LOTE,
};
