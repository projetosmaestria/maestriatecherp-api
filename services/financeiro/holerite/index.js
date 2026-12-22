/*
 * Financeiro > Gestão de pessoal > Holerites (SAX desktop: TFRM_ConsultaHolerite em FINANCEIRO/forms_consulta/
 * u_consultaHolerite.pas, com o cadastro u_cadastroHolerite.pas, o pagamento PgtoHolerite.pas e o pagamento em lote
 * u_PagtoHoleriteLote.pas; permissão 138). Levantamento e decisões em docs/holerite/01_levantamento.md.
 *   regras.js     competência, totais, IRRF pela tabela e validação (sem banco)
 *   catalogo.js   expressões SQL, colunas da grid e filtro avançado
 *   consulta.js   listagem, holerite com itens, funcionário, fornecedor pelo CPF, IRRF, lote e opções do pagamento
 *   gravacao.js   incluir/alterar, excluir (com o título em aberto) e estornar a importação da planilha
 *   importacao/   importar os holerites do arquivo da folha (Domínio, Pholha e Questor)
 *   pagamento.js  gerar o título (um holerite ou o lote) e estornar
 *   impressao.js  recibo de pagamento com o texto configurado na empresa
 */
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');
const pagamento = require('./pagamento');
const importacao = require('./importacao');
const impressao = require('./impressao');

module.exports = {
	regras, catalogo, ErroHolerite: regras.ErroHolerite, SITUACOES: regras.SITUACOES,
	listar: consulta.listar, ler: consulta.lerOuFalhar, funcionario: consulta.funcionario, irrf: consulta.irrf,
	lote: consulta.lote, opcoesPagamento: consulta.opcoesPagamento, estrutura: consulta.estrutura,
	salvar: gravacao.salvar, excluir: gravacao.excluir, previaImportacao: gravacao.previaImportacao, estornarImportacao: gravacao.estornarImportacao,
	opcoesImportacao: importacao.opcoes, analisarImportacao: importacao.analisar, importar: importacao.importar, regrasImportacao: importacao.regras,
	prepararPagamento: pagamento.preparar, gerarPagamento: pagamento.gerar, gerarLote: pagamento.gerarLote, estornarPagamento: pagamento.estornar,
	imprimir: impressao.imprimir,
};
