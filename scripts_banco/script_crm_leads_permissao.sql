-- ==============================================================================
-- CRM: permissão de relatórios dos leads
-- Tabela: permissoes_funcoes (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Função nova no item 191 - CRM Lista de Leads (item do desktop, funções 01 a 16 já existem):
--   191.17 Relatórios
--          Exportação da listagem de leads (XLSX, CSV e PDF) e o relatório de leads no SAX Web, em CRM e BI > Leads.
-- Precisa entrar também no PERMISSOES.xml do desktop (17ª linha do <Chave Item="191">), para não sumir quando o
-- desktop regerar o catálogo. Ninguém recebe a permissão: supervisores já têm acesso total.
-- Reexecutável (INSERT IGNORE pela chave única ITEM_IDX). Nenhuma tabela de cadastro é alterada.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '191', 'CRM Lista de Leads', 'Relatórios', '17', '191.17', NULL);
