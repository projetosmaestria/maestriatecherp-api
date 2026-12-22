/*
 * Venda e Faturamento > Cadastros > Parâmetros de bloqueio de vendas (SAX desktop: VENDAS/ParametrosBloqueiaVenda.pas,
 * permissão 362): o que bloqueia a venda (cliente, crédito, preços, grupo de empresas), em que etapas da venda e o que
 * mostrar ao bloquear. A conferência que usa os parâmetros fica no desktop em _Shared/uClienteUtils.pas.
 *   campos.js       os campos, por assunto, e as etapas (colunas de bloq_venda)
 *   regras.js       linha → tela e tela → colunas, com a conferência (funções puras)
 *   repositorio.js  estrutura do banco, leitura e gravação (numa transação)
 *   conferencia.js  conferência do bloqueio ao faturar um pedido e nas etapas do orçamento (regras puras em conferencia_regras.js)
 */
const campos = require('./campos');
const regras = require('./regras');
const repositorio = require('./repositorio');
const { conferirFaturamento, conferirEtapa } = require('./conferencia');

module.exports = { campos, regras, ler: repositorio.ler, gravar: repositorio.gravar, conferirFaturamento, conferirEtapa };
