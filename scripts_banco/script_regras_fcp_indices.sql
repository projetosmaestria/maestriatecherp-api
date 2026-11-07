-- ==============================================================================
-- Regras de FCP: índices da conferência de uso
-- Tabelas: ${DB_PREFIX}_principal.mvto_produtos, mvto_produtos_espelho e pro_orca (REGRA_FCP)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Motivo: a exclusão de regras de FCP (SAX Web) confere se a regra está gravada em vendas, espelhos de nota ou
-- orçamentos; essas tabelas crescem com cada venda (mais de 1 milhão de linhas em clientes grandes) e não tinham
-- índice na coluna.
-- Pode rodar mais de uma vez: cada índice só é criado se a tabela e a coluna existirem e ainda não houver índice.
--
-- Impacto no desktop: nenhum na lógica. Em bases grandes a criação leva alguns minutos (rodar fora do horário).
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'mvto_produtos' AND COLUMN_NAME = 'REGRA_FCP')
    AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'mvto_produtos' AND COLUMN_NAME = 'REGRA_FCP' AND SEQ_IN_INDEX = 1),
    'ALTER TABLE `${DB_PREFIX}_principal`.`mvto_produtos` ADD INDEX `IDX_MVTO_PRODUTOS_REGRA_FCP` (`REGRA_FCP`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'mvto_produtos_espelho' AND COLUMN_NAME = 'REGRA_FCP')
    AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'mvto_produtos_espelho' AND COLUMN_NAME = 'REGRA_FCP' AND SEQ_IN_INDEX = 1),
    'ALTER TABLE `${DB_PREFIX}_principal`.`mvto_produtos_espelho` ADD INDEX `IDX_MVTO_PRODUTOS_ESPELHO_REGRA_FCP` (`REGRA_FCP`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'pro_orca' AND COLUMN_NAME = 'REGRA_FCP')
    AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'pro_orca' AND COLUMN_NAME = 'REGRA_FCP' AND SEQ_IN_INDEX = 1),
    'ALTER TABLE `${DB_PREFIX}_principal`.`pro_orca` ADD INDEX `IDX_PRO_ORCA_REGRA_FCP` (`REGRA_FCP`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
