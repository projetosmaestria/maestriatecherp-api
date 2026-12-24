-- ==============================================================================
-- Encerramento contábil: campos de valor com 15 dígitos (24/12/2026)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Levantamento e decisões: api/docs/contabil/balanco_dre_encerramento/01_levantamento.md (decisão 14)
--
-- Hoje os lotes, os lançamentos e os saldos contábeis guardam no máximo 99.999.999,99 (decimal(10,2)). O saldo
-- acumulado de uma conta passa disso antes de um lançamento isolado passar, e o MySQL 5.6 fora do modo estrito grava o
-- valor cortado, sem erro. Passam a decimal(15,2):
--   contabil_lote.TOTAL_LOTE, contabil_lote_mvto.VALOR, contabil_saldos.SALDO, contabil_mvto_baixa.VALOR_UTILIZADO,
--   contabil_lote_exportacao_envio.VALOR e contabil_competencia.SALDO_ACUMULADO_PUBLICIDADE.
--
-- Impacto no SAX desktop: nenhum no funcionamento (ele lê e grava estes campos como número, sem campo de tamanho fixo).
-- Nenhum dado muda. A tabela fica bloqueada para gravação enquanto é alterada: em base com muitos lançamentos, aplique
-- fora do horário de uso. Reexecutável (só altera a coluna que ainda tem menos de 15 dígitos).
-- ==============================================================================

SET NAMES utf8;
USE `${DB_PREFIX}_principal`;

SET @curta := (SELECT COUNT(*) FROM information_schema.COLUMNS
                WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'contabil_lote' AND COLUMN_NAME = 'TOTAL_LOTE' AND NUMERIC_PRECISION < 15);
SET @sql := IF(@curta = 1, 'ALTER TABLE `${DB_PREFIX}_principal`.`contabil_lote` MODIFY `TOTAL_LOTE` decimal(15,2) NOT NULL DEFAULT 0.00 COMMENT ''Valor total do lote''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @curta := (SELECT COUNT(*) FROM information_schema.COLUMNS
                WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'contabil_lote_mvto' AND COLUMN_NAME = 'VALOR' AND NUMERIC_PRECISION < 15);
SET @sql := IF(@curta = 1, 'ALTER TABLE `${DB_PREFIX}_principal`.`contabil_lote_mvto` MODIFY `VALOR` decimal(15,2) NOT NULL DEFAULT 0.00', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @curta := (SELECT COUNT(*) FROM information_schema.COLUMNS
                WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'contabil_saldos' AND COLUMN_NAME = 'SALDO' AND NUMERIC_PRECISION < 15);
SET @sql := IF(@curta = 1, 'ALTER TABLE `${DB_PREFIX}_principal`.`contabil_saldos` MODIFY `SALDO` decimal(15,2) NOT NULL DEFAULT 0.00 COMMENT ''Saldo apurado no mes/ano''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @curta := (SELECT COUNT(*) FROM information_schema.COLUMNS
                WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'contabil_mvto_baixa' AND COLUMN_NAME = 'VALOR_UTILIZADO' AND NUMERIC_PRECISION < 15);
SET @sql := IF(@curta = 1, 'ALTER TABLE `${DB_PREFIX}_principal`.`contabil_mvto_baixa` MODIFY `VALOR_UTILIZADO` decimal(15,2) NOT NULL DEFAULT 0.00 COMMENT ''Valor utilizado''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @curta := (SELECT COUNT(*) FROM information_schema.COLUMNS
                WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'contabil_lote_exportacao_envio' AND COLUMN_NAME = 'VALOR' AND NUMERIC_PRECISION < 15);
SET @sql := IF(@curta = 1, 'ALTER TABLE `${DB_PREFIX}_principal`.`contabil_lote_exportacao_envio` MODIFY `VALOR` decimal(15,2) NOT NULL DEFAULT 0.00 COMMENT ''Valor enviado''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @curta := (SELECT COUNT(*) FROM information_schema.COLUMNS
                WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'contabil_competencia' AND COLUMN_NAME = 'SALDO_ACUMULADO_PUBLICIDADE' AND NUMERIC_PRECISION < 15);
SET @sql := IF(@curta = 1, 'ALTER TABLE `${DB_PREFIX}_principal`.`contabil_competencia` MODIFY `SALDO_ACUMULADO_PUBLICIDADE` decimal(15,2) NULL DEFAULT NULL', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
