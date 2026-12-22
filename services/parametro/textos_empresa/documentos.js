/*
 * Os documentos com o texto configurado por empresa (principal.empresas), como no SAX desktop:
 *   declaracao  ConfigDeclaracao.pas  impressa no Gerenciador de faturamentos (033.18)
 *   recibo      ConfigRecibo.pas      Emissão de recibo
 *   termo       ConfigTermo.pas       termos de abertura e encerramento dos livros fiscais
 *   holerite    ConfigHolerite.pas    recibo de pagamento do funcionário (na web, impresso em Holerites)
 */
const permissao = require('../../../utils/permissao_configuracoes');

const DOCUMENTOS = {
	declaracao: { nome: 'Declaração de CSLL e PIS/Pasep', permissao: permissao.DECLARACAO, colunas: { texto: 'CONFIG_DECLAR', forma: 'FORMA_DECLAR' } },
	recibo: { nome: 'Recibo', permissao: permissao.RECIBO, colunas: { texto: 'CONFIG_RECIBO', forma: 'FORMA_RECIBO', formulario_razao: 'RAZAO_RECIBO' } },
	termo: { nome: 'Termo de abertura/encerramento dos livros fiscais', permissao: permissao.TERMO, colunas: { texto: 'CONFIG_TERMO', forma: 'FORMA_TERMO' } },
	holerite: { nome: 'Holerite', permissao: permissao.HOLERITE, colunas: { texto: 'CONFIG_HOLERITE', forma: 'FORMA_HOLERITE' } },
};

/** Definição do documento, ou null quando o nome não é de um documento. */
const definicao = (documento) => (Object.prototype.hasOwnProperty.call(DOCUMENTOS, documento) ? DOCUMENTOS[documento] : null);

module.exports = { DOCUMENTOS, definicao };
