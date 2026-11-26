/*
 * Constantes das Regras de Comissão Marketplace (SAX desktop: uFrmConsultaRegraComissaoMarketplace,
 * uFrmCadastroRegraComissaoMarketplace e uRegraComisMarketplace, permissão 695). Rótulos e códigos iguais aos do
 * desktop; as colunas são as de principal.regra_comis_marketplace.
 */

const PERMISSOES = { acessar: '695.01', novo: '695.02', alterar: '695.03', excluir: '695.04' };
const TAMANHO_DESCRICAO = 100;

const TIPOS_REGRA = { PRODUTO: 'Produto', FRETE: 'Frete' };
const FRETE_POR_CONTA = { E: 'Empresa', C: 'Canal de venda', R: 'Rateado' };
const APLICACOES = { N: 'Não aplicável', G: 'Geral', C: 'Condicional', E: 'Específica' };

/*
 * Dimensões de aplicação (as abas do cadastro do desktop). Cada uma é Geral ou Específica (lista de itens numa tabela
 * filha); produtos também pode ser Não aplicável ou Condicional, e a lista específica de produtos é escolhida pela
 * SUBAPLIC_PROD. `valor` é o número que o item leva na tabela filha (coparticipação da forma de pagamento, preço de
 * venda do produto); `grupo` = o item também guarda o grupo (subgrupos).
 */
const DIMENSOES = [
	{ chave: 'empresas', rotulo: 'Empresas/filiais', coluna: 'APLIC_EMPRESA', aplicacoes: ['G', 'E'],
		listas: { '': { rotulo: 'Empresas', tabela: 'regra_comis_marketplace_empresa', campo: 'EMPRESA_ID' } } },
	{ chave: 'regioes', rotulo: 'Regiões', coluna: 'APLIC_REGIAO', aplicacoes: ['G', 'E'],
		listas: { '': { rotulo: 'Regiões', tabela: 'regra_comis_marketplace_regiao', campo: 'REGIAO_ID' } } },
	{ chave: 'vendedores', rotulo: 'Vendedores/canais', coluna: 'APLIC_VENDEDOR', aplicacoes: ['G', 'E'],
		listas: { '': { rotulo: 'Vendedores/canais', tabela: 'regra_comis_marketplace_vendedor', campo: 'VENDEDOR_ID' } } },
	{ chave: 'formas_pagamento', rotulo: 'Formas de pagamento', coluna: 'APLIC_FORMAPGTO', aplicacoes: ['G', 'E'],
		listas: { '': { rotulo: 'Formas de pagamento', tabela: 'regra_comis_marketplace_formapgto', campo: 'FORMAPGTO_ID',
			valor: { coluna: 'COPAR_DESCONTO_FORMA_PAGAMENTO', rotulo: '% coparticipação desconto', maximo: 100 } } } },
	{ chave: 'produtos', rotulo: 'Produtos', coluna: 'APLIC_PRODUTO', sub: 'SUBAPLIC_PROD', aplicacoes: ['N', 'G', 'C', 'E'], padraoLista: 'P',
		listas: {
			C: { rotulo: 'Classificações fiscais', tabela: 'regra_comis_marketplace_clasfiscal', campo: 'CLASFISCAL_ID' },
			G: { rotulo: 'Grupos de produtos', tabela: 'regra_comis_marketplace_grupo', campo: 'GRUPO_ID' },
			M: { rotulo: 'Marcas de produtos', tabela: 'regra_comis_marketplace_marca', campo: 'MARCA_ID' },
			P: { rotulo: 'Produtos', tabela: 'regra_comis_marketplace_produto', campo: 'PRODUTO_ID',
				valor: { coluna: 'PRECO_VENDA', rotulo: 'Preço de venda', maximo: 9999999999 } },
			S: { rotulo: 'Subgrupos de produtos', tabela: 'regra_comis_marketplace_subgrupo', campo: 'SUBGRUPO_ID', grupo: 'GRUPO_ID' },
		} },
];
const DIMENSAO = Object.fromEntries(DIMENSOES.map((d) => [d.chave, d]));
/** Todas as listas (tabelas filhas): [{ dimensao, lista, ...def }]. */
const LISTAS = DIMENSOES.flatMap((d) => Object.entries(d.listas).map(([lista, def]) => ({ dimensao: d.chave, lista, ...def })));

// Condições do produto na aplicação condicional (colunas da própria regra; 0 = todos)
const CONDICIONAL = { grupo: 'GRUPO_ID', subgrupo: 'SUBGRUPO_ID', marca: 'MARCA_ID', classificacao_fiscal: 'CLASS_FISCAL_ID', fornecedor: 'FORNECEDOR_ID' };

/*
 * Ordem em que o cálculo do desktop escolhe as regras (TListaRegraComissaoMarketPlace.CreateRegras): específica por
 * produto, condicional, geral; dentro da específica, produto, classificação fiscal, grupo, subgrupo, marca; depois as
 * listas específicas de vendedor, forma de pagamento, empresa e região.
 */
const ORDEM_CALCULO = `(CASE a.APLIC_PRODUTO WHEN 'E' THEN 1 WHEN 'C' THEN 2 WHEN 'G' THEN 3 ELSE 4 END),
	(CASE a.SUBAPLIC_PROD WHEN 'P' THEN 1 WHEN 'C' THEN 2 WHEN 'G' THEN 3 WHEN 'S' THEN 4 ELSE 5 END),
	(CASE a.APLIC_VENDEDOR WHEN 'E' THEN 1 ELSE 2 END), (CASE a.APLIC_FORMAPGTO WHEN 'E' THEN 1 ELSE 2 END),
	(CASE a.APLIC_EMPRESA WHEN 'E' THEN 1 ELSE 2 END), (CASE a.APLIC_REGIAO WHEN 'E' THEN 1 ELSE 2 END)`;
const PRIORIDADE = "(CASE a.APLIC_PRODUTO WHEN 'E' THEN 1 WHEN 'C' THEN 2 WHEN 'G' THEN 3 ELSE 4 END)";
const PRIORIDADES = { 1: 'Específica', 2: 'Condicional', 3: 'Geral', 4: 'Fora do cálculo' };

const PADROES = {
	tipo_regra: 'PRODUTO', ativo: true, frete_por_conta: 'C', considerar_cancelamento: false, considerar_base_frete: false,
	permitir_aplicacao_conjunta: false,
};

module.exports = {
	PERMISSOES, TAMANHO_DESCRICAO, TIPOS_REGRA, FRETE_POR_CONTA, APLICACOES, DIMENSOES, DIMENSAO, LISTAS, CONDICIONAL,
	ORDEM_CALCULO, PRIORIDADE, PRIORIDADES, PADROES,
};
