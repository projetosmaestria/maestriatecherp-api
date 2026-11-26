/*
 * Valores fixos da Importação Planilha de Serviços (SAX desktop: _Shared/forms_consulta/uFrmConsultaImportacaoPlanilhaServicos.pas,
 * TFrmConsultaImportacaoPlanilhaServicos, e o cadastro _Shared/uFrmImportacaoPlanilhaServicos.pas).
 */

/**
 * Permissões. O desktop não pedia nenhuma (a 432.01 estava comentada). A web usa a de consultar os pedidos de ordens
 * de serviço (019.04), que é o que a planilha gera, e a de incluir lote de pedidos de venda (331.02) para formar o lote.
 */
const PERMISSOES = { acessar: '019.04', lote: '331.02' };
const NOMES_PERMISSOES = { '019.04': 'Vendas - Pedidos > Consultar Pedidos (orig. de Ordens de Serviços)', '331.02': 'Lotes de pedidos de venda > Novo' };
const CAMINHOS = { '019.04': '019 - Vendas - Pedidos', '331.02': '331 - Lotes de pedidos de venda' };

/**
 * Situação da planilha. O desktop só grava N (aberta) e P (pedidos gerados); "em lote" e "faturada" são deduzidas:
 * lote quando a planilha ou um pedido dela está num lote, faturada quando algum pedido tem NFS-e válida.
 */
const SITUACOES = { N: 'Aberta', P: 'Pedidos gerados', L: 'Em lote', F: 'Faturada' };

/** Colunas da planilha do cliente (A..J), na ordem que o desktop lê. */
const COLUNAS = [
	{ campo: 'servico', titulo: 'SERVIÇO' },
	{ campo: 'estado', titulo: 'UF' },
	{ campo: 'cidade', titulo: 'CIDADE' },
	{ campo: 'centro_custo', titulo: 'CENTRO DE CUSTO' },
	{ campo: 'projeto', titulo: 'PROJETO' },
	{ campo: 'contrato', titulo: 'CONTRATO' },
	{ campo: 'pedido', titulo: 'PEDIDO' },
	{ campo: 'item_pedido', titulo: 'ITEM' },
	{ campo: 'valor', titulo: 'VALOR' },
	{ campo: 'cliente', titulo: 'NOVA FILIAL (código do cliente)' },
];

/** Valores gravados nos pedidos gerados (gravarCadOrca do desktop). */
const PEDIDO = {
	situacao: 'AI', // aprovado integral
	tipo: 1, // ordem de serviço
	extIntOs: 'I',
	complementoMaterial: 'FORNECIMENTO DE MATERIAL',
	loteSituacao: 'FECHADO', // TEnumSituacaoLotePedido.slpFechado
};

/** Situações de NFS-e que liberam a exclusão (cancelada e rejeitada, como no desktop). */
const NFSE_LIBERA = ['C', 'R'];

/** Tamanhos das colunas de importacao_planilha_servicos(_itens). */
const TAMANHOS = { arquivo: 200, contrato: 20, nova_filial: 10, servico: 50, cidade: 100, pedido: 10, item_pedido: 5 };

const LIMITE_LINHAS = 5000;
const LIMITE_PAGINA = 500;

/** Código IBGE da UF (municipios.UF é o código numérico). */
const UF_CODIGO = {
	RO: 11, AC: 12, AM: 13, RR: 14, PA: 15, AP: 16, TO: 17, MA: 21, PI: 22, CE: 23, RN: 24, PB: 25, PE: 26, AL: 27, SE: 28, BA: 29,
	MG: 31, ES: 32, RJ: 33, SP: 35, PR: 41, SC: 42, RS: 43, MS: 50, MT: 51, GO: 52, DF: 53,
};

module.exports = {
	PERMISSOES, NOMES_PERMISSOES, CAMINHOS, SITUACOES, COLUNAS, PEDIDO, NFSE_LIBERA, TAMANHOS, LIMITE_LINHAS, LIMITE_PAGINA, UF_CODIGO,
};
