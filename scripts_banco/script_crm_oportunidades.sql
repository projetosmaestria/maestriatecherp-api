-- ==============================================================================
-- CRM e BI > Oportunidades: índices e notas órfãs
-- Tabelas: ${DB_PREFIX}_principal.crm_oportunidade_auditoria e ${DB_PREFIX}_principal.cad_orca
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Motivo (revisão do banco da tela de oportunidades do CRM no SAX Web, etapa 3 da migração do CRM, 12/12/2026):
--   1. crm_oportunidade_auditoria (notas e registros automáticos da oportunidade) não tinha índice pela oportunidade:
--      a prévia, o cadastro e a exclusão leem as notas de uma oportunidade;
--   2. as notas de oportunidades que não existem mais (o desktop gravava o registro antes de confirmar a gravação e
--      excluía a oportunidade sem as notas) recebem NULL no vínculo; a coluna passa a aceitar nulo (órfãos não são
--      excluídos);
--   3. cad_orca.CRM (oportunidade que gerou o orçamento, pedido, contrato ou O.S.) não tinha índice: a exclusão da
--      oportunidade e o parâmetro "Permitir alterar a oportunidade depois do pedido" conferem os pedidos gerados.
-- Sem chave estrangeira nova: o desktop grava 0 em cad_orca.CRM para "sem oportunidade".
-- Pode rodar mais de uma vez: cada índice só é criado se ainda não existir (e se a tabela existir).
--
-- Impacto no desktop: nenhum na lógica (o desktop sempre grava a nota com a oportunidade; a nota órfã já não aparecia
-- em nenhuma tela).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- 1. Vínculo da nota com a oportunidade aceita nulo (para as notas órfãs)
SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'crm_oportunidade_auditoria'
            AND COLUMN_NAME = 'LIG_ID_OPORTUNIDADE' AND IS_NULLABLE = 'NO'),
    'ALTER TABLE `${DB_PREFIX}_principal`.`crm_oportunidade_auditoria` MODIFY `LIG_ID_OPORTUNIDADE` int(10) NULL COMMENT ''Codigo da oportunidade''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. Índice da nota pela oportunidade
SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'crm_oportunidade_auditoria')
    AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'crm_oportunidade_auditoria' AND INDEX_NAME = 'IX_OA_OPORTUNIDADE'),
    'ALTER TABLE `${DB_PREFIX}_principal`.`crm_oportunidade_auditoria` ADD INDEX `IX_OA_OPORTUNIDADE` (`LIG_ID_OPORTUNIDADE`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 3. Notas órfãs: o vínculo recebe NULL
UPDATE `${DB_PREFIX}_principal`.`crm_oportunidade_auditoria` a
   SET a.`LIG_ID_OPORTUNIDADE` = NULL
 WHERE a.`LIG_ID_OPORTUNIDADE` IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`crm_oportunidade` o WHERE o.`ID_OPORTUNIDADE` = a.`LIG_ID_OPORTUNIDADE`);

-- 4. Índice da oportunidade no orçamento/pedido
SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_orca' AND COLUMN_NAME = 'CRM')
    AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_orca' AND COLUMN_NAME = 'CRM' AND SEQ_IN_INDEX = 1),
    'ALTER TABLE `${DB_PREFIX}_principal`.`cad_orca` ADD INDEX `IDX_CAD_ORCA_CRM` (`CRM`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
