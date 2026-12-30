-- Credito presumido (beneficio fiscal da UF) na regra de ICMS: codigo e percentual (chamado 51330).
-- Pode ser executado mais de uma vez. Colunas novas e vazias: nenhuma regra existente muda.
--   publico.regras_icms  CODIGO_CREDITO_PRESUMIDO e PERCENTUAL_CREDITO_PRESUMIDO, do mesmo tipo de mvto_produtos

SET NAMES utf8;
USE `${DB_PREFIX}_publico`;

-- ADICIONANDO CAMPO CODIGO_CREDITO_PRESUMIDO EM REGRAS_ICMS
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'regras_icms' AND COLUMN_NAME = 'CODIGO_CREDITO_PRESUMIDO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`regras_icms` ADD COLUMN `CODIGO_CREDITO_PRESUMIDO` VARCHAR(10) DEFAULT NULL COMMENT ''Codigo do beneficio fiscal da UF (cCredPresumido da NF-e)''',
  'SELECT ''CODIGO_CREDITO_PRESUMIDO: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- ADICIONANDO CAMPO PERCENTUAL_CREDITO_PRESUMIDO EM REGRAS_ICMS
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'regras_icms' AND COLUMN_NAME = 'PERCENTUAL_CREDITO_PRESUMIDO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`regras_icms` ADD COLUMN `PERCENTUAL_CREDITO_PRESUMIDO` DECIMAL(5,2) DEFAULT NULL COMMENT ''Percentual do credito presumido''',
  'SELECT ''PERCENTUAL_CREDITO_PRESUMIDO: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
