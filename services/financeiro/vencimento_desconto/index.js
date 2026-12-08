/*
 * Financeiro > Gestão de pessoal > Vencimentos/descontos (SAX desktop: FINANCEIRO/VencDesc.pas e CadVencDesc.pas;
 * permissão 139). Eventos do holerite (vencimento ou desconto) com os códigos de cada sistema de folha externo, usados
 * na importação da planilha de holerites. Levantamento e decisões em docs/vencimento_desconto/01_levantamento.md.
 *   regras.js    leitura e conferência do formulário (sem banco)
 *   catalogo.js  expressões SQL, filtro avançado e colunas da grid
 *   consulta.js  listagem com os códigos nos sistemas, um evento com conflitos e uso nos holerites
 *   gravacao.js  incluir/alterar (numa transação) e excluir (tudo ou nada, só sem holerites)
 */
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');

module.exports = {
	regras, catalogo, ErroVencDesc: regras.ErroVencDesc,
	listar: consulta.listar, ler: consulta.lerOuFalhar, opcoesSistema: consulta.opcoesSistema,
	salvar: gravacao.salvar, excluir: gravacao.excluir,
};
