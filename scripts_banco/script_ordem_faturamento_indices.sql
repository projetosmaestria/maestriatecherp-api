-- ==============================================================================
-- Ordem de faturamento: faturar e estornar pelo SAX Web (20/12/2026)
-- Tabelas: cad_orca e fatur_ordem (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Índices usados pelo faturar/estornar da ordem (services/vendas/ordem_faturamento/faturar.js e estornar.js,
-- docs/ordem_faturamento/02_faturar_estornar.md, decisão 15):
--   cad_orca(ORDEM_FATUR)  pedidos/contratos da ordem (prévia, faturar, faturar os pendentes, tela da ordem)
--   cad_orca(FATUR_ORDEM)  pedido faturado pela ordem: a exclusão da nota zera FATUR_ORDEM pelo código da nota
--   fatur_ordem(ORDEM)     notas da ordem (o índice INDEX_FATURORDEM começa por FATUR e não serve à busca pela ordem)
-- Sem os índices cada consulta percorre cad_orca/fatur_ordem inteiras. Nenhuma tabela nova: o andamento em segundo
-- plano usa a tabela de avisos (sino).
-- Reexecutável (só cria o que não existe). Impacto no desktop: nenhum na gravação (índices a mais); a tela de ordens
-- de faturamento do desktop também lê os pedidos por ORDEM_FATUR.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_orca' AND COLUMN_NAME = 'ORDEM_FATUR' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`cad_orca` ADD INDEX `IDX_CAD_ORCA_ORDEM_FATUR` (`ORDEM_FATUR`)',
  'SELECT ''cad_orca: índice por ORDEM_FATUR já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_orca' AND COLUMN_NAME = 'FATUR_ORDEM' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`cad_orca` ADD INDEX `IDX_CAD_ORCA_FATUR_ORDEM` (`FATUR_ORDEM`)',
  'SELECT ''cad_orca: índice por FATUR_ORDEM já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'fatur_ordem' AND COLUMN_NAME = 'ORDEM' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`fatur_ordem` ADD INDEX `IDX_FATUR_ORDEM_ORDEM` (`ORDEM`)',
  'SELECT ''fatur_ordem: índice por ORDEM já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
