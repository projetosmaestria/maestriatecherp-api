-- ==============================================================================
-- Tabela CEST: índice da conferência de uso
-- Tabela: ${DB_PREFIX}_publico.cad_prod (CEST)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Motivo: a Tabela CEST (SAX Web) mostra quantos produtos usam cada CEST e confere esse uso antes de trocar o
-- CEST ou excluir a última linha dele; o produto guarda o CEST e a coluna não tinha índice.
-- Pode rodar mais de uma vez: o índice só é criado se a tabela existir e ainda não houver índice na coluna.
--
-- Impacto no desktop: nenhum na lógica.
-- ==============================================================================

USE `${DB_PREFIX}_publico`;

SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_prod' AND COLUMN_NAME = 'CEST')
    AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_prod' AND COLUMN_NAME = 'CEST' AND SEQ_IN_INDEX = 1),
    'ALTER TABLE `${DB_PREFIX}_publico`.`cad_prod` ADD INDEX `IDX_CAD_PROD_CEST` (`CEST`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
