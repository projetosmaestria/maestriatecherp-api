/*
 * Venda e Faturamento > Vendas > Otimiza Orçamento, Otimiza Pedido de Venda e Otimiza Faturamento (SAX desktop:
 * VENDAS/ExcluirPed.pas e _Shared/ExcluirNotas.pas, permissões 316, 317 e 384): a limpeza da base de vendas.
 *   tabelas.js   tipos, situações, tabelas apagadas (na ordem do desktop) e o que o banco não deixa apagar
 *   regras.js    filtros, condições, códigos e o motivo do erro de chave estrangeira (puras)
 *   consulta.js  estrutura do banco, listas com os bloqueios de cada registro e as opções da tela de notas
 *   exclusao.js  exclusão de orçamentos/pedidos, reprovação de orçamentos e exclusão de notas (com o financeiro)
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const consulta = require('./consulta');
const exclusao = require('./exclusao');

module.exports = { tabelas, regras, consulta, exclusao };
