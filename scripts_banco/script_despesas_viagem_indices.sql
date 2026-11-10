-- ==============================================================================
-- Financeiro > Cadastros > Despesas de viagem: índice para a conferência de uso
-- Tabela: item_solicitacao_viagem (${DB_PREFIX}_financeiro)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- A exclusão de uma despesa de viagem no SAX Web confere se ela está em algum item de solicitação de viagem
-- (item_solicitacao_viagem.DESPESAS_VIAGEM_ID), coluna que não tinha índice. Cria o índice só se a tabela
-- existir e a coluna ainda não for a primeira de nenhum índice. Reexecutável. Sem chave estrangeira (o desktop
-- grava 0 para "sem vínculo"). Impacto no desktop: nenhum (só acelera a consulta da solicitação de viagem).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_financeiro`;

-- 1. item_solicitacao_viagem.DESPESAS_VIAGEM_ID ---------------------------------------------------------------
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'item_solicitacao_viagem');
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'item_solicitacao_viagem'
                   AND COLUMN_NAME = 'DESPESAS_VIAGEM_ID' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@tabela = 0,
  'SELECT ''item_solicitacao_viagem não existe neste banco'' AS aviso',
  IF(@existe = 0,
    'ALTER TABLE `${DB_PREFIX}_financeiro`.`item_solicitacao_viagem` ADD INDEX `IDX_ITEM_SOLIC_VIAGEM_DESPESA` (`DESPESAS_VIAGEM_ID`)',
    'SELECT ''Índice em DESPESAS_VIAGEM_ID já existe'' AS aviso'));
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
