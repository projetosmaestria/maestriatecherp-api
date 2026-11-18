-- ==============================================================================
-- Formar lote (lotes de orçamentos/pedidos de venda) no SAX Web (18/11/2026)
-- Tabela: cad_orca (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Índice em cad_orca.LOTE_PED: a lista de lotes soma os pedidos de cada lote e a tela do lote lê os pedidos dele.
-- Sem o índice cada consulta percorre cad_orca inteira (no eletran2015, 25 lotes somados um a um levavam 27 s; a API
-- soma a página numa consulta só, mas ainda percorre a tabela). O SAX desktop também ganha: a lista de lotes dele
-- soma os pedidos lote a lote.
-- Reexecutável (só cria se não existir). Impacto no desktop: nenhum na gravação (um índice a mais em cad_orca).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_orca' AND COLUMN_NAME = 'LOTE_PED' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`cad_orca` ADD INDEX `IDX_CAD_ORCA_LOTE_PED` (`LOTE_PED`)',
  'SELECT ''cad_orca: índice por LOTE_PED já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
