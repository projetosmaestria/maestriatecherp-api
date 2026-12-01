-- ==============================================================================
-- Aprovação de contas a pagar por alçadas, etapa 2: pendente com dono e prazo, alertas de SLA e desfazer
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
--   aprovacao_titulo.SLA_ALERTADO_EM     último alerta de prazo de decisão vencido (evita repetir o aviso)
--   aprovacao_titulo.VENC_ALERTADO_EM    último alerta de vencimento próximo sem autorização
--   aprovacao_titulo.DESFAZER            JSON com o estado anterior à última decisão (janela de desfazer de 10 s)
--   aprovacao_pendencia.SITUACAO         A aberta, R respondida, E encerrada (decidido sem resposta), C cancelada (desfeita)
--
-- Só tabelas do SAX Web (script_alcadas_pagar.sql): nenhum impacto no desktop. Reexecutável.
-- ==============================================================================

USE `${DB_PREFIX}_financeiro`;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'aprovacao_titulo' AND COLUMN_NAME = 'SLA_ALERTADO_EM');
SET @sql := IF(@existe = 0, 'ALTER TABLE `aprovacao_titulo` ADD COLUMN `SLA_ALERTADO_EM` DATETIME DEFAULT NULL COMMENT ''Último alerta de prazo de decisão vencido''', 'SELECT ''SLA_ALERTADO_EM já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'aprovacao_titulo' AND COLUMN_NAME = 'VENC_ALERTADO_EM');
SET @sql := IF(@existe = 0, 'ALTER TABLE `aprovacao_titulo` ADD COLUMN `VENC_ALERTADO_EM` DATETIME DEFAULT NULL COMMENT ''Último alerta de vencimento próximo sem autorização''', 'SELECT ''VENC_ALERTADO_EM já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'aprovacao_titulo' AND COLUMN_NAME = 'DESFAZER');
SET @sql := IF(@existe = 0, 'ALTER TABLE `aprovacao_titulo` ADD COLUMN `DESFAZER` TEXT COMMENT ''JSON do estado anterior à última decisão (desfazer em até 10 s)''', 'SELECT ''DESFAZER já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'aprovacao_pendencia' AND COLUMN_NAME = 'SITUACAO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `aprovacao_pendencia` ADD COLUMN `SITUACAO` CHAR(1) NOT NULL DEFAULT ''A'' COMMENT ''A aberta, R respondida, E encerrada (decidido sem resposta), C cancelada (desfeita)'' AFTER `ETAPA_ID`', 'SELECT ''aprovacao_pendencia.SITUACAO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'aprovacao_titulo' AND INDEX_NAME = 'IX_APROVACAO_TITULO_SLA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `aprovacao_titulo` ADD KEY `IX_APROVACAO_TITULO_SLA` (`SITUACAO`, `PRAZO_SLA`)', 'SELECT ''IX_APROVACAO_TITULO_SLA já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
