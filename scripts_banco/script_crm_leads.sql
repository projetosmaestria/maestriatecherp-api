-- ==============================================================================
-- CRM e BI > Leads no SAX Web (etapa 4a da migração do CRM; controllers/crm/lead.js): revisão do banco da tela
-- Decisões de 12/12/2026: docs/crm/01_leads_levantamento.md (decisão 22).
-- Bancos: ${DB_PREFIX}_principal (crm_lead e tabelas do lead, crm_tarefa, crm_parametros, crm_oportunidade,
--         empresa_parametros) e ${DB_PREFIX}_publico (cad_clie.LIG_ID_LEAD, a conversão do lead em cliente).
-- Banco alvo: MySQL 5.6+ — troque ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad).
--
-- O que faz:
--   1. Índices de busca e de vínculo: notas do lead (crm_lead_auditoria.LIG_ID_LEAD, 400 mil linhas numa base sem
--      índice), cliente convertido (cad_clie.LIG_ID_LEAD), lead (quem cadastrou, cadastro, vencimento, e-mail,
--      duplicidade e retorno) e tarefas antigas do desktop (crm_tarefa RELATIVO + LIG_ID_RELATIVO).
--   2. Vínculos órfãos e zerados recebem NULL (nada é excluído): notas e pedagógico de lead que não existe mais
--      (as colunas passam a aceitar nulo), lead de origem da duplicidade, cliente ligado a lead que não existe,
--      fase/situação/evento/estratégia/responsáveis/indicado gravados como 0 no lead, tarefa antiga de lead que não
--      existe (ou com 0) e os códigos 0 dos parâmetros do CRM.
--   3. Unicidade: uma linha de parâmetros do CRM por empresa (crm_parametros.EMPRESA_ID) e um padrão por evento
--      (crm_parametros_evento.LIG_ID_EVENTO); as linhas repetidas saem antes (fica a de menor código, a que o desktop
--      lia).
--   4. Colunas novas: crm_oportunidade.LEAD_ORIGEM_ID (lead que originou a oportunidade, com índice, sem chave
--      estrangeira), crm_parametros.SITUACAO_ENCERRA_LEAD (situação do lead ao encerrar a estratégia, aceita nulo) e
--      empresa_parametros.crm_lead_dias_vencimento (dias até o vencimento do lead novo, padrão 30; só do SAX Web).
-- Reexecutável: cada coluna e índice só é criado se ainda não existir (e se a tabela existir).
--
-- Impacto no desktop: nenhum na lógica. O desktop lê os vínculos com AsInteger (nulo vale 0, como antes); continua
-- gravando 0 nos campos sem chave estrangeira; o parâmetro de empresa repetido não pode mais ser gravado (o desktop
-- grava uma linha por empresa).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- ------------------------------------------------------------------------------
-- 1. Notas e histórico do lead (crm_lead_auditoria)
-- ------------------------------------------------------------------------------
SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'crm_lead_auditoria'
            AND COLUMN_NAME = 'LIG_ID_LEAD' AND IS_NULLABLE = 'NO'),
    'ALTER TABLE `${DB_PREFIX}_principal`.`crm_lead_auditoria` MODIFY `LIG_ID_LEAD` int(10) NULL COMMENT ''Codigo do lead''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'crm_lead_auditoria')
    AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'crm_lead_auditoria' AND INDEX_NAME = 'IX_LA_LEAD'),
    'ALTER TABLE `${DB_PREFIX}_principal`.`crm_lead_auditoria` ADD INDEX `IX_LA_LEAD` (`LIG_ID_LEAD`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

UPDATE `${DB_PREFIX}_principal`.`crm_lead_auditoria` a
   SET a.`LIG_ID_LEAD` = NULL
 WHERE a.`LIG_ID_LEAD` IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`crm_lead` l WHERE l.`ID_LEAD` = a.`LIG_ID_LEAD`);

-- ------------------------------------------------------------------------------
-- 2. Dados pedagógicos do lead (crm_lead_pedagogico): vínculo aceita nulo e órfãos recebem NULL
-- ------------------------------------------------------------------------------
SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'crm_lead_pedagogico'
            AND COLUMN_NAME = 'LIG_ID_CRM_LEAD' AND IS_NULLABLE = 'NO'),
    'ALTER TABLE `${DB_PREFIX}_principal`.`crm_lead_pedagogico` MODIFY `LIG_ID_CRM_LEAD` int(11) NULL',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

UPDATE `${DB_PREFIX}_principal`.`crm_lead_pedagogico` p
   SET p.`LIG_ID_CRM_LEAD` = NULL
 WHERE p.`LIG_ID_CRM_LEAD` IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`crm_lead` l WHERE l.`ID_LEAD` = p.`LIG_ID_CRM_LEAD`);

-- ------------------------------------------------------------------------------
-- 3. Índices do lead (crm_lead)
-- ------------------------------------------------------------------------------
SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'crm_lead')
    AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'crm_lead' AND INDEX_NAME = 'IX_LEAD_COLABORADOR'),
    'ALTER TABLE `${DB_PREFIX}_principal`.`crm_lead` ADD INDEX `IX_LEAD_COLABORADOR` (`LIG_ID_COLABORADOR`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'crm_lead')
    AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'crm_lead' AND INDEX_NAME = 'IX_LEAD_CADASTRO'),
    'ALTER TABLE `${DB_PREFIX}_principal`.`crm_lead` ADD INDEX `IX_LEAD_CADASTRO` (`DATA_CADASTRO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'crm_lead')
    AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'crm_lead' AND INDEX_NAME = 'IX_LEAD_VENCIMENTO'),
    'ALTER TABLE `${DB_PREFIX}_principal`.`crm_lead` ADD INDEX `IX_LEAD_VENCIMENTO` (`data_vencimento`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'crm_lead')
    AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'crm_lead' AND INDEX_NAME = 'IX_LEAD_EMAIL'),
    'ALTER TABLE `${DB_PREFIX}_principal`.`crm_lead` ADD INDEX `IX_LEAD_EMAIL` (`EMAIL`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'crm_lead')
    AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'crm_lead' AND INDEX_NAME = 'IX_LEAD_DUPLICIDADE'),
    'ALTER TABLE `${DB_PREFIX}_principal`.`crm_lead` ADD INDEX `IX_LEAD_DUPLICIDADE` (`LEAD_DUPLICIDADE_ORIGEM_ID`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'crm_lead')
    AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'crm_lead' AND INDEX_NAME = 'IX_LEAD_RETORNO'),
    'ALTER TABLE `${DB_PREFIX}_principal`.`crm_lead` ADD INDEX `IX_LEAD_RETORNO` (`USUARIO_RETORNO_ID`, `DATA_HORA_RETORNO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- ------------------------------------------------------------------------------
-- 4. Vínculos do lead gravados como 0 (ou órfãos) recebem NULL
-- ------------------------------------------------------------------------------
UPDATE `${DB_PREFIX}_principal`.`crm_lead` l
   SET l.`LEAD_DUPLICIDADE_ORIGEM_ID` = NULL
 WHERE l.`LEAD_DUPLICIDADE_ORIGEM_ID` IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM (SELECT `ID_LEAD` FROM `${DB_PREFIX}_principal`.`crm_lead`) o WHERE o.`ID_LEAD` = l.`LEAD_DUPLICIDADE_ORIGEM_ID`);

UPDATE `${DB_PREFIX}_principal`.`crm_lead` SET `LIG_ID_FASE` = NULL WHERE `LIG_ID_FASE` = 0;
UPDATE `${DB_PREFIX}_principal`.`crm_lead` SET `status_lead` = NULL WHERE `status_lead` = 0;
UPDATE `${DB_PREFIX}_principal`.`crm_lead` SET `LIG_ID_EVENTO` = NULL WHERE `LIG_ID_EVENTO` = 0;
UPDATE `${DB_PREFIX}_principal`.`crm_lead` SET `LIG_ID_ESTRATEGIA` = NULL WHERE `LIG_ID_ESTRATEGIA` = 0;
UPDATE `${DB_PREFIX}_principal`.`crm_lead` SET `lig_id_responsavel` = NULL WHERE `lig_id_responsavel` = 0;
UPDATE `${DB_PREFIX}_principal`.`crm_lead` SET `lig_id_operador` = NULL WHERE `lig_id_operador` = 0;
UPDATE `${DB_PREFIX}_principal`.`crm_lead` SET `LIG_ID_CAPTADOR` = NULL WHERE `LIG_ID_CAPTADOR` = 0;
UPDATE `${DB_PREFIX}_principal`.`crm_lead` SET `lig_id_lead` = NULL WHERE `lig_id_lead` = 0;
UPDATE `${DB_PREFIX}_principal`.`crm_lead` SET `USUARIO_RETORNO_ID` = NULL WHERE `USUARIO_RETORNO_ID` = 0;

-- ------------------------------------------------------------------------------
-- 5. Tarefas antigas do desktop (crm_tarefa): vínculo aceita nulo, índice e órfãos de lead recebem NULL
-- ------------------------------------------------------------------------------
SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'crm_tarefa'
            AND COLUMN_NAME = 'LIG_ID_RELATIVO' AND IS_NULLABLE = 'NO'),
    'ALTER TABLE `${DB_PREFIX}_principal`.`crm_tarefa` MODIFY `LIG_ID_RELATIVO` int(10) NULL DEFAULT NULL',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'crm_tarefa')
    AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'crm_tarefa' AND INDEX_NAME = 'IX_TAREFA_RELATIVO'),
    'ALTER TABLE `${DB_PREFIX}_principal`.`crm_tarefa` ADD INDEX `IX_TAREFA_RELATIVO` (`RELATIVO`, `LIG_ID_RELATIVO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

UPDATE `${DB_PREFIX}_principal`.`crm_tarefa` SET `LIG_ID_RELATIVO` = NULL WHERE `LIG_ID_RELATIVO` = 0;

UPDATE `${DB_PREFIX}_principal`.`crm_tarefa` t
   SET t.`LIG_ID_RELATIVO` = NULL
 WHERE t.`RELATIVO` = 'LEAD' AND t.`LIG_ID_RELATIVO` IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`crm_lead` l WHERE l.`ID_LEAD` = t.`LIG_ID_RELATIVO`);

-- ------------------------------------------------------------------------------
-- 6. Parâmetros do CRM: zeros viram NULL, uma linha por empresa e um padrão por evento
-- ------------------------------------------------------------------------------
UPDATE `${DB_PREFIX}_principal`.`crm_parametros` SET `STATUS_ENCERRA_TAREFA` = NULL WHERE `STATUS_ENCERRA_TAREFA` = 0;
UPDATE `${DB_PREFIX}_principal`.`crm_parametros` SET `estrategia_padrao` = NULL WHERE `estrategia_padrao` = 0;
UPDATE `${DB_PREFIX}_principal`.`crm_parametros` SET `fase_vendedor` = NULL WHERE `fase_vendedor` = 0;
UPDATE `${DB_PREFIX}_principal`.`crm_parametros` SET `SITUACAO_PADRAO_VENDEDOR` = NULL WHERE `SITUACAO_PADRAO_VENDEDOR` = 0;
UPDATE `${DB_PREFIX}_principal`.`crm_parametros` SET `evento_padrao` = NULL WHERE `evento_padrao` = 0;

-- Linhas repetidas da mesma empresa: fica a de menor ID (a que o desktop lia)
DELETE FROM `${DB_PREFIX}_principal`.`crm_parametros`
 WHERE `ID` IN (SELECT x.`ID` FROM (SELECT r.`ID` FROM `${DB_PREFIX}_principal`.`crm_parametros` r
                  JOIN `${DB_PREFIX}_principal`.`crm_parametros` o ON o.`EMPRESA_ID` = r.`EMPRESA_ID` AND o.`ID` < r.`ID`) x);

SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'crm_parametros')
    AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'crm_parametros' AND INDEX_NAME = 'UNQ_CRM_PARAMETROS_EMPRESA'),
    'ALTER TABLE `${DB_PREFIX}_principal`.`crm_parametros` ADD UNIQUE INDEX `UNQ_CRM_PARAMETROS_EMPRESA` (`EMPRESA_ID`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Padrões repetidos do mesmo evento: fica o de menor ID
DELETE FROM `${DB_PREFIX}_principal`.`crm_parametros_evento`
 WHERE `ID_REGISTRO` IN (SELECT x.`ID_REGISTRO` FROM (SELECT r.`ID_REGISTRO` FROM `${DB_PREFIX}_principal`.`crm_parametros_evento` r
                  JOIN `${DB_PREFIX}_principal`.`crm_parametros_evento` o ON o.`LIG_ID_EVENTO` = r.`LIG_ID_EVENTO` AND o.`ID_REGISTRO` < r.`ID_REGISTRO`) x);

SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'crm_parametros_evento')
    AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'crm_parametros_evento' AND INDEX_NAME = 'UNQ_CRM_PARAMETROS_EVENTO'),
    'ALTER TABLE `${DB_PREFIX}_principal`.`crm_parametros_evento` ADD UNIQUE INDEX `UNQ_CRM_PARAMETROS_EVENTO` (`LIG_ID_EVENTO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Situação do lead ao encerrar a estratégia (publico.cad_status marcado como situação do lead)
SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'crm_parametros')
    AND NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'crm_parametros' AND COLUMN_NAME = 'SITUACAO_ENCERRA_LEAD'),
    'ALTER TABLE `${DB_PREFIX}_principal`.`crm_parametros` ADD COLUMN `SITUACAO_ENCERRA_LEAD` INT(10) NULL DEFAULT NULL COMMENT ''Situacao do lead (cad_status mostrar_lead) ao entrar numa fase que encerra a estrategia''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- ------------------------------------------------------------------------------
-- 7. Lead que originou a oportunidade (crm_oportunidade.LEAD_ORIGEM_ID)
-- ------------------------------------------------------------------------------
SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'crm_oportunidade')
    AND NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'crm_oportunidade' AND COLUMN_NAME = 'LEAD_ORIGEM_ID'),
    'ALTER TABLE `${DB_PREFIX}_principal`.`crm_oportunidade` ADD COLUMN `LEAD_ORIGEM_ID` INT(11) NULL DEFAULT NULL COMMENT ''Lead (crm_lead.ID_LEAD) convertido que originou a oportunidade''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'crm_oportunidade' AND COLUMN_NAME = 'LEAD_ORIGEM_ID')
    AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'crm_oportunidade' AND INDEX_NAME = 'IX_OPORTUNIDADE_LEAD_ORIGEM'),
    'ALTER TABLE `${DB_PREFIX}_principal`.`crm_oportunidade` ADD INDEX `IX_OPORTUNIDADE_LEAD_ORIGEM` (`LEAD_ORIGEM_ID`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- ------------------------------------------------------------------------------
-- 8. Dias até o vencimento do lead novo (parâmetro da empresa, só do SAX Web)
-- ------------------------------------------------------------------------------
SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros')
    AND NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'crm_lead_dias_vencimento'),
    'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `crm_lead_dias_vencimento` INT(11) NOT NULL DEFAULT ''30'' COMMENT ''CRM: dias ate o vencimento do lead novo''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- ------------------------------------------------------------------------------
-- 9. Cliente convertido de lead (publico.cad_clie.LIG_ID_LEAD): índice e vínculos órfãos/zerados recebem NULL
-- ------------------------------------------------------------------------------
USE `${DB_PREFIX}_publico`;

SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_clie' AND COLUMN_NAME = 'LIG_ID_LEAD')
    AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_clie' AND INDEX_NAME = 'IX_CAD_CLIE_LEAD'),
    'ALTER TABLE `${DB_PREFIX}_publico`.`cad_clie` ADD INDEX `IX_CAD_CLIE_LEAD` (`LIG_ID_LEAD`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

UPDATE `${DB_PREFIX}_publico`.`cad_clie` SET `LIG_ID_LEAD` = NULL WHERE `LIG_ID_LEAD` = 0;

UPDATE `${DB_PREFIX}_publico`.`cad_clie` c
   SET c.`LIG_ID_LEAD` = NULL
 WHERE c.`LIG_ID_LEAD` IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`crm_lead` l WHERE l.`ID_LEAD` = c.`LIG_ID_LEAD`);
