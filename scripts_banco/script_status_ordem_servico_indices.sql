-- ==============================================================================
-- Status da ordem de serviço: índice da matriz de transições
-- Tabela: ${DB_PREFIX}_publico.movimento_status_ordem_servico (STATUS_ID, STATUS_PROXIMO_ID)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Motivo: o desktop (VENDAS/ORCAMENTOS.pas) consulta a matriz a cada troca de status da OS por STATUS_ID e
-- STATUS_PROXIMO_ID, e a tabela só tinha a chave primária.
-- Pode rodar mais de uma vez: o índice só é criado se a tabela existir e ainda não houver índice em STATUS_ID.
--
-- Impacto no desktop: nenhum na lógica.
-- ==============================================================================

USE `${DB_PREFIX}_publico`;

SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'movimento_status_ordem_servico')
    AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'movimento_status_ordem_servico' AND COLUMN_NAME = 'STATUS_ID' AND SEQ_IN_INDEX = 1),
    'ALTER TABLE `${DB_PREFIX}_publico`.`movimento_status_ordem_servico` ADD INDEX `IDX_MOV_STATUS_OS_STATUS` (`STATUS_ID`, `STATUS_PROXIMO_ID`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
