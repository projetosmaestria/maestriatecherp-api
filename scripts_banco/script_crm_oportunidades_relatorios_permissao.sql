-- ==============================================================================
-- CRM: permissão de relatórios das oportunidades
-- Tabela: permissoes_funcoes (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Função nova no item 190 - CRM Lista de Oportunidades (item do desktop, funções 01 a 10 já existem):
--   190.11 Relatórios
--          Exportação da listagem de oportunidades (XLSX, CSV e PDF) e o Relatório de oportunidades (PDF com
--          produtos, serviços, pedidos gerados e agrupamento) no SAX Web, em CRM e BI > Oportunidades.
-- Também incluída no PERMISSOES.xml do desktop (11ª linha do <Chave Item="190">), para não sumir quando o desktop
-- regerar o catálogo. Ninguém recebe a permissão: supervisores já têm acesso total.
-- Reexecutável (INSERT IGNORE pela chave única ITEM_IDX). Nenhuma tabela de cadastro é alterada.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '190', 'CRM Lista de Oportunidades', 'Relatórios', '11', '190.11', NULL);
