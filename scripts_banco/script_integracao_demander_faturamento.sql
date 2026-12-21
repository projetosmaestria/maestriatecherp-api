-- ==============================================================================
-- Integração Demander no SAX Web, etapa 3 (19/12/2026): faturamento automático dos pedidos importados pela web
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Depende de script_integracao_demander.sql (tabela pedido_demander). Decisões: api/docs/integracao_demander/decisoes.md
--
--   pedido_demander (principal, só da web)  colunas novas, todas aceitam nulo: FATURAMENTO (situação do faturamento
--                                            automático, valores legíveis), NOTA_ID (cad_nf.CODIGO da nota gerada),
--                                            FATURAMENTO_MENSAGEM (último erro ou aviso) e DATA_FATURAMENTO; índices em
--                                            (EMPRESA_ID, FATURAMENTO) e NOTA_ID.
--
-- Impacto no SAX desktop: nenhum (tabela só da web). Sem backup: só acrescenta colunas e índices.
-- Reexecutável (colunas e índices conferidos antes).
-- ==============================================================================

SET NAMES utf8;
USE `${DB_PREFIX}_principal`;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'pedido_demander' AND COLUMN_NAME = 'FATURAMENTO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`pedido_demander` ADD COLUMN `FATURAMENTO` ENUM(''FATURADO'',''TRANSMITIDO'',''TRANSMISSAO_PENDENTE'',''ERRO_FATURAMENTO'',''ERRO_TRANSMISSAO'') DEFAULT NULL COMMENT ''Faturamento automatico (etapa 3): NULL = nao faturado pela integracao''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'pedido_demander' AND COLUMN_NAME = 'NOTA_ID');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`pedido_demander` ADD COLUMN `NOTA_ID` INT(10) DEFAULT NULL COMMENT ''cad_nf.CODIGO da nota gerada pelo faturamento automatico''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'pedido_demander' AND COLUMN_NAME = 'FATURAMENTO_MENSAGEM');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`pedido_demander` ADD COLUMN `FATURAMENTO_MENSAGEM` TEXT COMMENT ''Ultimo erro ou aviso do faturamento ou da transmissao''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'pedido_demander' AND COLUMN_NAME = 'DATA_FATURAMENTO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`pedido_demander` ADD COLUMN `DATA_FATURAMENTO` DATETIME DEFAULT NULL COMMENT ''Ultima tentativa de faturar ou transmitir''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'pedido_demander' AND INDEX_NAME = 'IDX_PEDIDO_DEMANDER_FATURAMENTO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`pedido_demander` ADD KEY `IDX_PEDIDO_DEMANDER_FATURAMENTO` (`EMPRESA_ID`, `FATURAMENTO`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'pedido_demander' AND INDEX_NAME = 'IDX_PEDIDO_DEMANDER_NOTA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`pedido_demander` ADD KEY `IDX_PEDIDO_DEMANDER_NOTA` (`NOTA_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
