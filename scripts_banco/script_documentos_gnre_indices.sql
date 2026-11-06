-- ==============================================================================
-- Documentos GNRe: índice da conferência de uso
-- Tabela: ${DB_PREFIX}_principal.gnre (DOCUMENTO_GNRE_ID)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Motivo: a tela Documentos GNRe (SAX Web) mostra quantas guias usam cada documento e confere esse uso antes de
-- excluir; a tabela gnre cresce com cada guia emitida e não tinha índice nessa coluna.
-- Pode rodar mais de uma vez: o índice só é criado se a coluna existir e ainda não houver índice nela.
--
-- Impacto no desktop: nenhum na lógica.
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'gnre' AND COLUMN_NAME = 'DOCUMENTO_GNRE_ID')
    AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'gnre' AND COLUMN_NAME = 'DOCUMENTO_GNRE_ID' AND SEQ_IN_INDEX = 1),
    'ALTER TABLE `${DB_PREFIX}_principal`.`gnre` ADD INDEX `IDX_GNRE_DOCUMENTO` (`DOCUMENTO_GNRE_ID`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
