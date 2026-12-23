-- ==============================================================================
-- Lote contábil da baixa: índices para achar o lote do título (22/12/2026)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Levantamento e decisões: api/docs/contabilidade_rateios/01_levantamento.md
--
-- Gerar contabilidade, a baixa, o estorno e a exclusão de títulos procuram os lotes pelo código da baixa e pelo título,
-- e hoje as duas tabelas só têm a chave primária (e o lote, nos lançamentos): cada busca lê a tabela inteira.
--   contabil_lote      (principal): KEY IDX_CONTABIL_LOTE_BAIXA (MODULO, LIG_ID_CODBAIXA)
--   contabil_lote_mvto (principal): KEY IDX_CONTABIL_LOTE_MVTO_CHAVE (TIPO_LANCAMENTO, CHAVE_MVTO)
--
-- Impacto no SAX desktop: nenhum no funcionamento (nenhuma coluna muda e nenhum dado é alterado).
-- Reexecutável (o índice só é criado quando não existe).
-- ==============================================================================

SET NAMES utf8;
USE `${DB_PREFIX}_principal`;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'contabil_lote' AND INDEX_NAME = 'IDX_CONTABIL_LOTE_BAIXA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`contabil_lote` ADD KEY `IDX_CONTABIL_LOTE_BAIXA` (`MODULO`, `LIG_ID_CODBAIXA`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'contabil_lote_mvto' AND INDEX_NAME = 'IDX_CONTABIL_LOTE_MVTO_CHAVE');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`contabil_lote_mvto` ADD KEY `IDX_CONTABIL_LOTE_MVTO_CHAVE` (`TIPO_LANCAMENTO`, `CHAVE_MVTO`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
