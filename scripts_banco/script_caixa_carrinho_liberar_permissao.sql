-- ==============================================================================
-- Caixas / carrinhos: liberar carrinho manualmente
-- Tabela: permissoes_funcoes (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Função nova no item 1001 - Caixas / Carrinhos (faixa do SAX Web; o item já existe, script_motoristas_caixas_permissoes.sql):
--   1001.07 Liberar carrinho manualmente
--          Libera o carrinho em uso no celular ou aguardando conferência, com motivo: na tela Caixas / carrinhos do
--          SAX Web e no aplicativo (desvincular o carrinho de outra pessoa). A liberação pela tecla de atalho da
--          conferência no SAX Separação segue a permissão da conferência (019.35).
-- Também incluída no PERMISSOES.xml do desktop (7ª linha do <Chave Item="1001">), para não sumir quando o desktop
-- regerar o catálogo. Ninguém recebe a permissão: supervisores já têm acesso total.
-- Reexecutável (INSERT IGNORE pela chave única ITEM_IDX). Nenhuma tabela de cadastro é alterada.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1001', 'Caixas / Carrinhos', 'Liberar carrinho manualmente', '07', '1001.07', NULL);
