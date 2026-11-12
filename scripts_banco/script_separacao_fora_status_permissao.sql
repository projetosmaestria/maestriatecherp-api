-- ==============================================================================
-- SAX Separação: separar pedido fora dos status disponíveis para separação
-- Tabela: permissoes_funcoes (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Função nova no item do desktop 580 - Vendas - Separação de pedidos (o item já existe em permissoes_item):
--   580.04 Separar pedido fora dos status disponíveis
-- Exigida pelo SAX Separação (Windows) para abrir um pedido cujo status não está em "Status disponíveis para
-- separação" (Empresas > Parâmetros da empresa) depois de F4 "todos os pedidos"; sem ela, um supervisor ou quem a
-- tem autoriza na hora. Também incluída no PERMISSOES.xml do desktop (4ª linha do <Chave Item="580">), para não
-- sumir quando o desktop regerar o catálogo. Ninguém recebe a permissão: supervisores já têm acesso total.
-- Reexecutável (INSERT IGNORE pela chave única ITEM_IDX). Nenhuma tabela de cadastro é alterada.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- NUMERO_LINHA_ARQUIVO nulo: criada pelo SAX Web (o desktop grava o número de linhas do arquivo ao regerar)
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '580', 'Vendas - Separação de pedidos', 'Separar pedido fora dos status disponíveis', '04', '580.04', NULL);
