-- ==============================================================================
-- Créditos de CBS/IBS: crédito presumido (services/fiscal/credito_ibscbs, docs/fiscal/creditos_cbs_ibs.md).
-- Revisão de 20/12/2026 com os XSDs oficiais da NF-e (grupo gCredPresOper): o crédito presumido da nota emitida pela
-- própria empresa (ex.: entrada de produtor rural) passa a entrar no crédito esperado.
--
-- Banco alvo: MySQL 5.6+ — troque ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad).
-- Reexecutável: colunas conferidas no information_schema. Depois do script_creditos_ibscbs.sql.
--
-- O que faz (${DB_PREFIX}_principal):
--   credito_ibscbs_documento.PRESUMIDO_CBS e PRESUMIDO_IBS, nulas por padrão. Nulo = nota lida antes desta regra: a API
--   lê o XML dessas notas de novo uma vez (também aplica a nova classificação das notas de débito e de crédito e dos
--   CST 510/515), sem mexer no que o usuário marcou como sem direito.
--
-- Impacto no SAX desktop: nenhum (o desktop não lê a tabela).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'credito_ibscbs_documento' AND COLUMN_NAME = 'PRESUMIDO_CBS');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`credito_ibscbs_documento` ADD COLUMN `PRESUMIDO_CBS` decimal(15,2) DEFAULT NULL COMMENT ''Crédito presumido da CBS na nota emitida pela própria empresa; nulo = lida antes da regra'' AFTER `DESTACADO_IBS_MUNICIPAL`',
  'SELECT ''PRESUMIDO_CBS já existe'' AS aviso');
PREPARE comando FROM @sql;
EXECUTE comando;
DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'credito_ibscbs_documento' AND COLUMN_NAME = 'PRESUMIDO_IBS');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`credito_ibscbs_documento` ADD COLUMN `PRESUMIDO_IBS` decimal(15,2) DEFAULT NULL COMMENT ''Crédito presumido do IBS (inclui o da ZFM) na nota emitida pela própria empresa'' AFTER `PRESUMIDO_CBS`',
  'SELECT ''PRESUMIDO_IBS já existe'' AS aviso');
PREPARE comando FROM @sql;
EXECUTE comando;
DEALLOCATE PREPARE comando;
