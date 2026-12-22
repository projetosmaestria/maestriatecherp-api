/* DARF da CBS: saldo do período (contribuinte) e notas do fornecedor (adquirente), com o título no contas a pagar. */
module.exports = {
	estrutura: require('./estrutura'), regras: require('./regras'), consulta: require('./consulta'), receita: require('./receita'),
	titulo: require('./titulo'), conferencia: require('./conferencia'),
};
