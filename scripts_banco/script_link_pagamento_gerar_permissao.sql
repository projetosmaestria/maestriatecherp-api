-- ==============================================================================
-- Links de pagamento: permissão para gerar o link (XKEY Pagamentos e PIX Sicredi)
-- Tabela: permissoes_funcoes (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Pode rodar mais de uma vez. Acrescenta a função 1027.07 - Gerar link à permissão 1027 - Links de pagamento, usada em
-- Recebimentos, Orçamentos e Pedidos de venda > Mais ações > Gerar link de pagamento.
-- Ninguém recebe a permissão: os supervisores liberam em Colaboradores > Permissões.
-- No desktop, o item 1027 (com as 7 funções) entra no PERMISSOES.xml e no FINANCEIRO-TREEVIEW.TRV.
-- Rodar depois do script_link_pagamento_permissoes.sql.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT 0, '1027', 'Links de pagamento', 'Gerar link', '07', '1027.07', NULL FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1027.07');
