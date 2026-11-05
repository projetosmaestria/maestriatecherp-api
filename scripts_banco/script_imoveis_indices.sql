-- ==============================================================================
-- Imobiliária > Cadastros > Imóveis: índices de busca e de vínculo
-- Tabelas: ${DB_PREFIX}_principal.boxes e ${DB_PREFIX}_principal.box_socios
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Motivo: a listagem de imóveis do SAX Web filtra por empresa e busca pela identificação (boxes.NUMERO),
-- confere a identificação repetida na empresa ao gravar, filtra pelo tipo de administração e pelo proprietário
-- (box_socios.LIG_CODIGO_SOCIO). As tabelas só tinham a chave primária (e a FK de box_socios.LIG_ID_BOX).
--
--   boxes(LIG_ID_FILIAL, NUMERO)      IDX_BOXES_FILIAL_NUMERO
--   boxes(LIG_ID_TIPOADMIN)           IDX_BOXES_TIPOADMIN
--   box_socios(LIG_CODIGO_SOCIO)      IDX_BOX_SOCIOS_SOCIO
--
-- Sem chave única na identificação: a base de clientes já tem imóveis repetidos na mesma empresa (o SAX Web só
-- avisa). Sem chave estrangeira nova: o desktop grava 0 para "sem tipo".
--
-- Pode rodar mais de uma vez: cada índice só é criado se a tabela existir e ainda não houver índice com a
-- mesma primeira coluna.
--
-- Impacto no desktop: nenhum na lógica (só leitura mais rápida). As tabelas são pequenas (centenas de linhas).
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'boxes')
    AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'boxes' AND COLUMN_NAME = 'LIG_ID_FILIAL' AND SEQ_IN_INDEX = 1),
    'ALTER TABLE `${DB_PREFIX}_principal`.`boxes` ADD INDEX `IDX_BOXES_FILIAL_NUMERO` (`LIG_ID_FILIAL`, `NUMERO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'boxes')
    AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'boxes' AND COLUMN_NAME = 'LIG_ID_TIPOADMIN' AND SEQ_IN_INDEX = 1),
    'ALTER TABLE `${DB_PREFIX}_principal`.`boxes` ADD INDEX `IDX_BOXES_TIPOADMIN` (`LIG_ID_TIPOADMIN`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'box_socios')
    AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'box_socios' AND COLUMN_NAME = 'LIG_CODIGO_SOCIO' AND SEQ_IN_INDEX = 1),
    'ALTER TABLE `${DB_PREFIX}_principal`.`box_socios` ADD INDEX `IDX_BOX_SOCIOS_SOCIO` (`LIG_CODIGO_SOCIO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Conferência: índices das duas tabelas
SELECT TABLE_NAME AS tabela, INDEX_NAME AS indice, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS colunas
  FROM information_schema.STATISTICS
 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME IN ('boxes', 'box_socios')
 GROUP BY TABLE_NAME, INDEX_NAME;
