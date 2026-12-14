/*
 * Importação do arquivo DOCCOB (Documento de Cobrança, EDI PROCEDA 3.0A) — desktop uFrmImportacaoArquivoDoccob.pas
 * (Compras > Arquivos Transportadora > Importação de Arquivo DOCCOB, permissão 491). Levantamento e decisões em
 * docs/doccob/01_levantamento.md.
 *
 *   leitor.js    lê o arquivo (registros 000, 350, 351, 352, 353, 354 e 355)
 *   regras.js    regras puras (documento e histórico do título, colunas do ct_pagar, conferência dos dados)
 *   consulta.js  opções, cadastros conferidos e a prévia
 *   gravacao.js  a importação numa transação
 */
const consulta = require('./consulta');
const gravacao = require('./gravacao');
const regras = require('./regras');
const leitor = require('./leitor');

module.exports = {
	opcoes: consulta.opcoes,
	previa: consulta.previa,
	importar: gravacao.importar,
	ErroDoccob: regras.ErroDoccob,
	regras,
	leitor,
};
