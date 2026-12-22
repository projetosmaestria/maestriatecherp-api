/* Pagamentos de CBS: pagamentos e recolhimentos informados pela Receita, ligados ao DARF e ao título do SAX. */
module.exports = {
	estrutura: require('./estrutura'), regras: require('./regras'), arquivos: require('./arquivos'), gravacao: require('./gravacao'),
	ligacao: require('./ligacao'), receita: require('./receita'), avisos: require('./avisos'), catalogo: require('./catalogo'), consulta: require('./consulta'),
};
