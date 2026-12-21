/*
 * Mala direta de clientes (Utilitários > Etiquetas > 086 - Clientes no desktop): filtros, listagem e os registros da
 * etiqueta. A etiqueta em si sai pelo motor de etiquetas (origem CLIENTE, services/etiquetas/).
 */
const regras = require('./regras');
const consulta = require('./consulta');

module.exports = {
	ErroMalaDireta: regras.ErroMalaDireta,
	ENDERECOS: regras.ENDERECOS,
	TIPOS: regras.TIPOS,
	PESSOAS: regras.PESSOAS,
	ATIVOS: regras.ATIVOS,
	COMPRAS: regras.COMPRAS,
	ORDENS: regras.ORDENS,
	MAX_LISTAGEM: regras.MAX_LISTAGEM,
	filtros: regras.filtros,
	listar: consulta.listar,
	opcoes: consulta.opcoes,
	linhasDaEtiqueta: consulta.linhasDaEtiqueta,
	registro: consulta.registro,
};
