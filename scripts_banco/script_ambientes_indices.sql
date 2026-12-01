-- ==============================================================================
-- Ambientes: índices nas colunas que guardam o ambiente
-- Tabelas: ${DB_PREFIX}_principal.pro_orca (AMBIENTE) e ${DB_PREFIX}_producao.ped_prod (AMBIENTE_ID)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Motivo: a exclusão de ambientes (SAX Web) confere se o ambiente está em itens de orçamento ou de produção.
-- Sem índice, cada conferência lê a pro_orca inteira (mais de 1 milhão de linhas em clientes grandes).
-- Pode rodar mais de uma vez: cada índice só é criado se ainda não existir (e se a tabela existir).
--
-- Impacto no desktop: nenhum na lógica. A criação do índice na pro_orca pode levar alguns minutos em
-- clientes grandes; no MySQL 5.6+ (InnoDB) o índice é criado sem bloquear leituras e gravações, mas
-- prefira um horário de pouco movimento.
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'pro_orca')
    AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'pro_orca' AND INDEX_NAME = 'IDX_PRO_ORCA_AMBIENTE'),
    'ALTER TABLE `${DB_PREFIX}_principal`.`pro_orca` ADD INDEX `IDX_PRO_ORCA_AMBIENTE` (`AMBIENTE`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

USE `${DB_PREFIX}_producao`;

SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_producao' AND TABLE_NAME = 'ped_prod')
    AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_producao' AND TABLE_NAME = 'ped_prod' AND INDEX_NAME = 'IDX_PED_PROD_AMBIENTE'),
    'ALTER TABLE `${DB_PREFIX}_producao`.`ped_prod` ADD INDEX `IDX_PED_PROD_AMBIENTE` (`AMBIENTE_ID`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
