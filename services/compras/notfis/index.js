const consulta = require('./consulta');
const gravacao = require('./gravacao');
const layout = require('./layout');
const regras = require('./regras');

/*
 * Compras > Arquivos transportadora > Geração do arquivo NOTFIS (uFrmConsultaGeracaoNotfis + uFrmGeracaoArquivoNotfis):
 * arquivo das notas fiscais de saída para a transportadora, no layout PROCEDA 3.1 ou 5.0, com histórico em cad_notfis.
 */

module.exports = {
	opcoes: consulta.opcoes,
	expedicoes: consulta.expedicoes,
	previa: consulta.previa,
	historico: consulta.historico,
	gerar: gravacao.gerar,
	baixar: gravacao.baixar,
	excluir: gravacao.excluir,
	ErroNotfis: regras.ErroNotfis,
	regras,
	layout,
};
