-- ==============================================================================
-- Remoção dos cadastros Dispositivos e Modelos de dispositivos (SAX Web, 24/12/2026)
-- Tabelas (${DB_PREFIX}_principal): device e dispositivo_modelo
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Reexecutável: a tabela que não existe mais é ignorada.
--
-- Só apaga a tabela VAZIA: com algum registro, ela fica como está (o SELECT do fim mostra as que ficaram).
-- Aplicar DEPOIS de subir a API sem as rotas /device e /dispositivo_model.
-- A coluna ${DB_PREFIX}_publico.cad_veic.DEVICE_ID continua: o desktop a lê e grava (uVeiculo.pas, VEICULOS.pas e
-- u_cadastroMDFE.pas), sempre 0.
-- Impacto no desktop: nenhum (ele não usa as duas tabelas).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- 1. device -----------------------------------------------------------------------

SET @existe := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'device');
SET @sql := IF(@existe = 1, 'SELECT COUNT(*) INTO @registros FROM `${DB_PREFIX}_principal`.`device`', 'SELECT 0 INTO @registros');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;
SET @sql := IF(@existe = 1 AND @registros = 0, 'DROP TABLE `${DB_PREFIX}_principal`.`device`', 'DO 0');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- 2. dispositivo_modelo -------------------------------------------------------------

SET @existe := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'dispositivo_modelo');
SET @sql := IF(@existe = 1, 'SELECT COUNT(*) INTO @registros FROM `${DB_PREFIX}_principal`.`dispositivo_modelo`', 'SELECT 0 INTO @registros');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;
SET @sql := IF(@existe = 1 AND @registros = 0, 'DROP TABLE `${DB_PREFIX}_principal`.`dispositivo_modelo`', 'DO 0');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- Conferência: nenhuma linha = as duas foram removidas
SELECT TABLE_NAME AS ficou_por_ter_registros FROM information_schema.TABLES
 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME IN ('device', 'dispositivo_modelo');
