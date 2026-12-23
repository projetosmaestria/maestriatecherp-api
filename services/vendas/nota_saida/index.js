/*
 * Nota de saída manual pela API (etapa 2 do faturamento de saída, 05/12/2026; levantamento e decisões em
 * docs/faturamento_saida/02_nota_saida_manual.md). Serviço único: a tela "Nota de saída" do SAX Web (e, depois, o
 * aplicativo) passam por aqui. O que é comum com o faturar pedido fica em services/vendas/nota_saida_nucleo.
 *   regras.js       regras puras (corpo, tipos, parcelas da forma, transporte, exportação, permissões)
 *   dados.js        leitura (transação, série, destinatário, forma, produtos, notas de origem/referenciadas)
 *   conferencia.js  conferência completa (422 com a lista; permissões que faltam; 404 de filial não liberada)
 *   previa.js       POST /faturamentos/saida/previa (sem gravar)
 *   gravacao.js     POST /faturamentos/saida (grava numa transação)
 *   composicao.js   composição padrão dos produtos (comp_nf), gravada com a nota
 *   opcoes.js       GET /faturamentos/saida/opcoes e /saida/devolucao/:nota (apoio da tela, só leitura)
 */
const regras = require('./regras');
const previa = require('./previa');
const gravacao = require('./gravacao');
const opcoes = require('./opcoes');
const { ErroNotaSaida } = require('./conferencia');

module.exports = {
	regras, previa: previa.montar, gravar: gravacao.gravar, opcoes: opcoes.opcoes, itensDevolucao: opcoes.itensDevolucao,
	ErroNotaSaida, PERMISSOES: regras.PERMISSOES,
};
