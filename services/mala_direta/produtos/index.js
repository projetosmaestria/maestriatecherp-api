/*
 * Mala direta de produtos (Utilitários > Mala Direta > Produtos no desktop, TForm_EtiqProdutos): filtros, listagem
 * (cadastro ou itens de orçamento, pedido, faturamento e lote de montagem) e as linhas da etiqueta. A etiqueta em si
 * sai pelo motor de etiquetas (origem PRODUTO, services/etiquetas/).
 */
const regras = require('./regras');
const consulta = require('./consulta');

module.exports = {
	ErroMalaDireta: regras.ErroMalaDireta,
	ORIGENS: regras.ORIGENS,
	COPIAS: regras.COPIAS,
	COPIAS_DA_ORIGEM: regras.COPIAS_DA_ORIGEM,
	SITUACOES: regras.SITUACOES,
	INDEXADOS: regras.INDEXADOS,
	ORDENS: regras.ORDENS,
	MAX_LISTAGEM: regras.MAX_LISTAGEM,
	MAX_ESTOQUE_REAL: regras.MAX_ESTOQUE_REAL,
	MAX_COPIAS: regras.MAX_COPIAS,
	filtros: regras.filtros,
	registroDaGeracao: regras.registroDaGeracao,
	listar: consulta.listar,
	linhaAvulsa: consulta.linhaAvulsa,
	opcoes: consulta.opcoes,
	opcoesDoProduto: consulta.opcoesDoProduto,
	linhasDaEtiqueta: consulta.linhasDaEtiqueta,
	precos: consulta.precos,
	textoLote: consulta.textoLote,
};
