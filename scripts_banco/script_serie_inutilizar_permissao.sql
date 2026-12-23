-- ==============================================================================
-- Séries: permissão para inutilizar a numeração
-- Tabela: permissoes_funcoes (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Função nova no item 037 - Séries (do desktop; já tem de 037.01 a 037.06):
--   037.07 Inutilizar numeração
--          Inutiliza na SEFAZ, pelo SysNF, os números da NF-e e da NFC-e que ficaram sem nota (Cadastros > Séries >
--          Mais ações). O SAX desktop previu esta função no código (SeriesFatur.pas), mas não a cadastrou, e faz a
--          inutilização sem conferir permissão.
-- Também incluída no PERMISSOES.xml do desktop (7ª linha do <Chave Item="037">), para não sumir quando o desktop
-- regerar o catálogo. Ninguém recebe a permissão: supervisores e acesso restrito já têm acesso total; os demais
-- dependem de liberação em Colaboradores > Configurar Permissões.
-- Reexecutável (INSERT IGNORE pela chave única ITEM_IDX). Nenhuma tabela de cadastro é alterada.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '037', 'Series', 'Inutilizar numeração', '07', '037.07', NULL);
