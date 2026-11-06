-- ==============================================================================
-- Tabela ANP: índice da conferência de uso
-- Tabela: ${DB_PREFIX}_publico.cad_prod (CODIGO_ANP)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Motivo: a Tabela ANP (SAX Web) mostra quantos produtos usam cada código e confere esse uso antes de trocar o
-- código ou excluir o item; o produto guarda o código ANP e a coluna não tinha índice.
-- Pode rodar mais de uma vez: o índice só é criado se a tabela existir e ainda não houver índice na coluna.
--
-- Impacto no desktop: nenhum na lógica.
-- ==============================================================================

USE `${DB_PREFIX}_publico`;

SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_prod' AND COLUMN_NAME = 'CODIGO_ANP')
    AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_prod' AND COLUMN_NAME = 'CODIGO_ANP' AND SEQ_IN_INDEX = 1),
    'ALTER TABLE `${DB_PREFIX}_publico`.`cad_prod` ADD INDEX `IDX_CAD_PROD_CODIGO_ANP` (`CODIGO_ANP`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
