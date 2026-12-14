-- ==============================================================================
-- Gerar SPED Fiscal: marcar o arquivo como transmitido
-- Tabela: permissoes_funcoes (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Função nova no item 383 - Sped Fiscal e Sped Pis/Cofins (do desktop; já tem 383.01 Acessar e 383.02 "Excuir"):
--   383.03 Marcar como transmitida
--          Na tela Gerar SPED Fiscal do SAX Web, marca o arquivo concluído como transmitido à Receita (data e recibo).
--          Depois disso o período só aceita arquivo substituto. Exige também a 383.01.
-- Também incluída no PERMISSOES.xml do desktop (3ª linha do <Chave Item="383">), para não sumir quando o desktop
-- regerar o catálogo. Ninguém recebe a permissão: supervisores já têm acesso total.
-- Reexecutável (INSERT IGNORE pela chave única ITEM_IDX). Nenhuma tabela de cadastro é alterada.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '383', 'Sped Fiscal e Sped Pis/Cofins', 'Marcar como transmitida', '03', '383.03', NULL);
