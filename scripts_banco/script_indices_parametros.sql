-- ==============================================================================
-- Parâmetros e Configurações: índices da revisão do banco (24/12/2026)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
--   1. principal.empresas_grupos (Grupos de produtos por empresa): só tinha a chave primária e aceitava o mesmo grupo
--      repetido na empresa. Remove as linhas repetidas (fica a de menor ID) e cria a chave única
--      UNQ_EMPRESA_GRUPO (EMPRESA_ID, GRUPO_ID)
--   2. xlog.log_prod (Eventos de custos e preços): índice IDX_LOG_PROD_DATA (DATA), usado pelo filtro por período
--
-- Os registros de log_prod de produtos já excluídos ficam como estão: a tabela é o histórico dos custos e preços.
-- Base sem a empresas_grupos (desktop antigo): a parte 1 não faz nada.
-- Impacto no SAX desktop: nenhum no uso; a tela dele já recusa o grupo repetido e regrava a lista inteira da empresa.
-- Reexecutável.
-- ==============================================================================

SET NAMES utf8;
USE `${DB_PREFIX}_principal`;

-- 1. grupos por empresa
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresas_grupos');
SET @sql := IF(@tabela = 1,
  'DELETE FROM `${DB_PREFIX}_principal`.`empresas_grupos` WHERE ID IN (SELECT x.ID FROM (SELECT eg.ID FROM `${DB_PREFIX}_principal`.`empresas_grupos` eg JOIN `${DB_PREFIX}_principal`.`empresas_grupos` outra ON outra.EMPRESA_ID = eg.EMPRESA_ID AND outra.GRUPO_ID = eg.GRUPO_ID AND outra.ID < eg.ID) x)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresas_grupos' AND INDEX_NAME = 'UNQ_EMPRESA_GRUPO');
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresas_grupos` ADD UNIQUE KEY `UNQ_EMPRESA_GRUPO` (`EMPRESA_ID`, `GRUPO_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

USE `${DB_PREFIX}_xlog`;

-- 2. eventos de custos e preços por data
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_xlog' AND TABLE_NAME = 'log_prod' AND INDEX_NAME = 'IDX_LOG_PROD_DATA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_xlog`.`log_prod` ADD INDEX `IDX_LOG_PROD_DATA` (`DATA`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
