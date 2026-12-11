/*
 * Importação do arquivo CONEMB (Conhecimento de Embarque, EDI PROCEDA 3.1) — desktop uFrmImportacaoArquivoConemb.pas
 * (Compras > Arquivos Transportadora > Importação de Arquivo CONEMB, permissão 466). Levantamento e decisões em
 * docs/conemb/01_levantamento.md.
 *
 *   leitor.js    lê o arquivo (registros 000, 320, 321, 322 e 329)
 *   regras.js    regras puras (movimentos, parcelas, documento, colunas da cad_nf, conferência do rodapé)
 *   consulta.js  opções, buscas, cadastros conferidos e a prévia
 *   gravacao.js  a importação numa transação
 */
const consulta = require('./consulta');
const gravacao = require('./gravacao');
const regras = require('./regras');
const leitor = require('./leitor');

module.exports = {
	opcoes: consulta.opcoes,
	fornecedores: consulta.fornecedores,
	vendedores: consulta.vendedores,
	previa: consulta.previa,
	importar: gravacao.importar,
	ErroConemb: regras.ErroConemb,
	regras,
	leitor,
};
