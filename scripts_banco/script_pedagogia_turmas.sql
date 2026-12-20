-- ==============================================================================
-- Pedagogia > Turmas no SAX Web (20/12/2026)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Depende de: nada (a permissão 434 - Turmas já existe no catálogo do desktop)
--
--   1. turma.LIG_ID_EMPRESA        empresa (filial) da turma, para as empresas liberadas ao usuário (Liberação de
--                                  filial) e os feriados da geração das pré-pautas. Aceita nulo (o desktop não grava a
--                                  coluna: turma incluída por ele fica nula e a API usa a empresa da sala dos
--                                  horários); preenchida aqui pela empresa da sala dos horários (a menor, quando há
--                                  salas de empresas diferentes). Índice IX_TURMA_EMPRESA. Sem chave estrangeira.
--   2. Índices repetidos de turma  LIG_ID_STATUS, LIG_ID_CURSO e LIG_ID_PACOTE saem quando o IX_TURMA_* da mesma
--                                  coluna existe; DESCRICAO sai quando o único UNQ_TURMA_DESCRICAO existe.
--   3. feriado.TURMA_ID            índice IX_FERIADO_TURMA (feriados da turma na geração); TURMA_ID de turma que não
--                                  existe mais vira NULL (nada é excluído).
--
-- Revisão do banco: turma, turma_horario, contrato_turma e pauta já têm as chaves estrangeiras (horários em cascata;
-- contratos, pautas e turma de origem bloqueiam a exclusão); nome único (UNQ_TURMA_DESCRICAO, conferido antes na API
-- sem diferenciar maiúsculas); demo (2 turmas) e engepad (nenhuma) sem órfãos nem nomes repetidos.
-- Impacto no SAX desktop: nenhum (o desktop não lê nem grava a coluna nova; os índices removidos eram cópias).
-- Reexecutável (tudo conferido antes).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_pedagogico`;

-- 1. Empresa da turma
SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE `${DB_PREFIX}_pedagogico`.`turma` ADD COLUMN `LIG_ID_EMPRESA` int(10) NULL DEFAULT NULL COMMENT ''Empresa (filial) da turma - SAX Web'' AFTER `ID_TURMA`', 'SELECT 1')
  FROM information_schema.COLUMNS
 WHERE TABLE_SCHEMA = '${DB_PREFIX}_pedagogico' AND TABLE_NAME = 'turma' AND COLUMN_NAME = 'LIG_ID_EMPRESA');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE `${DB_PREFIX}_pedagogico`.`turma` ADD INDEX `IX_TURMA_EMPRESA` (`LIG_ID_EMPRESA`)', 'SELECT 1')
  FROM information_schema.STATISTICS
 WHERE TABLE_SCHEMA = '${DB_PREFIX}_pedagogico' AND TABLE_NAME = 'turma' AND INDEX_NAME = 'IX_TURMA_EMPRESA');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

UPDATE `${DB_PREFIX}_pedagogico`.`turma` t
   SET t.LIG_ID_EMPRESA = (SELECT MIN(s.LIG_ID_EMPRESA)
                             FROM `${DB_PREFIX}_pedagogico`.`turma_horario` h
                             JOIN `${DB_PREFIX}_pedagogico`.`sala` s ON s.ID_SALA = h.LIG_ID_SALA
                            WHERE h.LIG_ID_TURMA = t.ID_TURMA AND s.LIG_ID_EMPRESA > 0)
 WHERE t.LIG_ID_EMPRESA IS NULL OR t.LIG_ID_EMPRESA = 0;

-- Empresa que não existe vira NULL
UPDATE `${DB_PREFIX}_pedagogico`.`turma` t
   SET t.LIG_ID_EMPRESA = NULL
 WHERE t.LIG_ID_EMPRESA IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`empresas` e WHERE e.FILIAL = t.LIG_ID_EMPRESA);

-- 2. Índices repetidos
SET @sql := (SELECT IF(COUNT(DISTINCT INDEX_NAME) = 2,
  'ALTER TABLE `${DB_PREFIX}_pedagogico`.`turma` DROP INDEX `LIG_ID_STATUS`', 'SELECT 1')
  FROM information_schema.STATISTICS
 WHERE TABLE_SCHEMA = '${DB_PREFIX}_pedagogico' AND TABLE_NAME = 'turma' AND INDEX_NAME IN ('LIG_ID_STATUS', 'IX_TURMA_STATUS'));
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @sql := (SELECT IF(COUNT(DISTINCT INDEX_NAME) = 2,
  'ALTER TABLE `${DB_PREFIX}_pedagogico`.`turma` DROP INDEX `LIG_ID_CURSO`', 'SELECT 1')
  FROM information_schema.STATISTICS
 WHERE TABLE_SCHEMA = '${DB_PREFIX}_pedagogico' AND TABLE_NAME = 'turma' AND INDEX_NAME IN ('LIG_ID_CURSO', 'IX_TURMA_CURSO'));
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @sql := (SELECT IF(COUNT(DISTINCT INDEX_NAME) = 2,
  'ALTER TABLE `${DB_PREFIX}_pedagogico`.`turma` DROP INDEX `LIG_ID_PACOTE`', 'SELECT 1')
  FROM information_schema.STATISTICS
 WHERE TABLE_SCHEMA = '${DB_PREFIX}_pedagogico' AND TABLE_NAME = 'turma' AND INDEX_NAME IN ('LIG_ID_PACOTE', 'IX_TURMA_PACOTE'));
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @sql := (SELECT IF(COUNT(DISTINCT INDEX_NAME) = 2,
  'ALTER TABLE `${DB_PREFIX}_pedagogico`.`turma` DROP INDEX `DESCRICAO`', 'SELECT 1')
  FROM information_schema.STATISTICS
 WHERE TABLE_SCHEMA = '${DB_PREFIX}_pedagogico' AND TABLE_NAME = 'turma' AND INDEX_NAME IN ('DESCRICAO', 'UNQ_TURMA_DESCRICAO'));
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 3. Feriados da turma
SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE `${DB_PREFIX}_pedagogico`.`feriado` ADD INDEX `IX_FERIADO_TURMA` (`TURMA_ID`)', 'SELECT 1')
  FROM information_schema.STATISTICS
 WHERE TABLE_SCHEMA = '${DB_PREFIX}_pedagogico' AND TABLE_NAME = 'feriado' AND INDEX_NAME = 'IX_FERIADO_TURMA');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

UPDATE `${DB_PREFIX}_pedagogico`.`feriado` f
   SET f.TURMA_ID = NULL
 WHERE f.TURMA_ID IS NOT NULL AND f.TURMA_ID <> 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_pedagogico`.`turma` t WHERE t.ID_TURMA = f.TURMA_ID);
