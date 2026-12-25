/*
 * Valores fixos das telas da Integração Precode (SAX desktop: _Shared/uIntegracaoPrecode.pas e as telas
 * uFrmTransportadoraPrecode, uFrmMeioPagamentoPrecode, uFrmProdutosPrecode, uFrmImportarProdutoPrecode e
 * VENDAS/u_exportarProdutos).
 */

/**
 * Permissões. O desktop só pedia a 009.02 na importação; a web usa a 433.01 (Sincronizar Dados Precode) para as
 * telas da integração e a 009.01 (Produtos - Consultar) para exportar produtos. Importar usa a 009.02 (e a 300.02
 * quando o produto tem grade, conferidas pelo próprio cadastro).
 */
const PERMISSOES = { precode: '433.01', exportar: '009.01', importar: '009.02' };
const NOMES_PERMISSOES = { '433.01': 'Sincronizar Dados Precode', '009.01': 'Produtos - Cadastro > Consultar', '009.02': 'Produtos - Cadastro > Novo' };

/** Meios de pagamento da Precode (getListaMeioPagamentos do desktop: a lista é fixa, não vem da API). */
const MEIOS_PAGAMENTO = {
	'01': 'Dinheiro', '02': 'Cheque', '03': 'Cartão de Crédito', '04': 'Cartão de Débito', '05': 'Crédito Loja', '10': 'Vale Alimentação',
	'11': 'Vale Refeição', '12': 'Vale Presente', '13': 'Vale Combustível', '15': 'Boleto Bancário', '16': 'Depósito Bancário',
	'17': 'Pagamento Instantâneo (PIX)', '18': 'Transferência bancária, Carteira Digital', '19': 'Programa de fidelidade, Cashback, Crédito Virtual',
	'90': 'Sem pagamento', '99': 'Outros',
};

/** Caminhos da API Precode usados por estas telas (os do desktop). */
const URLS = {
	transportadoras: '/erp/transportadora',
	produtos: '/produtoLoja/ListaProduto',
	saldos: '/produtoLoja/saldoGeral',
	precos: '/produtoLoja/precoGeral',
	produtoSku: '/produtoLoja/ProdutoSku/',
	saldoSku: '/produtoLoja/saldo/sku/',
	precoSku: '/produtoLoja/preco/sku/',
	consultaSku: '/products/query/%s/sku', // v3
	consultaAgrupador: '/products/query/%s/group', // v3
	etiquetas: '/labels/generateLabels',
};

/** Tempo máximo de cada chamada à Precode. */
const TEMPO_LIMITE_MS = 60000;

/** Filtros e limite da exportação de produtos (u_exportarProdutos). */
const LIMITE_EXPORTACAO = 50000;

/** Fotos importadas da Precode por produto e tamanho máximo de cada uma. */
const FOTOS = { maximo: 20, bytes: 8 * 1024 * 1024 };

/** Notas por vez na impressão das etiquetas. */
const MAX_ETIQUETAS = 50;

module.exports = { MAX_ETIQUETAS, PERMISSOES, NOMES_PERMISSOES, MEIOS_PAGAMENTO, URLS, TEMPO_LIMITE_MS, LIMITE_EXPORTACAO, FOTOS };
