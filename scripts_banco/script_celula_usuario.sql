-- ==============================================================================
-- Usuário (cad_vend): célula de trabalho do colaborador
-- Tabela: ${DB_PREFIX}_publico.cad_vend (CELULA_TRAB_ID)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Motivo: no apontamento de produção do aplicativo, quando a operação é lida pelo RFID da ordem de produção, o
-- apontamento é da etapa cuja célula de trabalho é a do usuário logado (cad_vend.CELULA_TRAB_ID). Lido pelo código de
-- barras, vale a célula da própria operação. 0 = sem célula (padrão do desktop para "sem vínculo"; por isso não há
-- chave estrangeira). Referência: celulas_trab.CODIGO no banco ${DB_PREFIX}_producao.
-- Pode rodar mais de uma vez: a coluna e o índice só são criados se ainda não existirem.
--
-- Impacto no desktop: nenhum (o desktop não lê nem grava a coluna; a célula do colaborador só é editada pela web).
-- Backup antes de aplicar: CREATE TABLE ${DB_PREFIX}_publico.bkp_cad_vend_celula AS SELECT * FROM ${DB_PREFIX}_publico.cad_vend;
-- ==============================================================================

USE `${DB_PREFIX}_publico`;

SET @sql = IF(
    NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_vend' AND COLUMN_NAME = 'CELULA_TRAB_ID'),
    'ALTER TABLE `${DB_PREFIX}_publico`.`cad_vend` ADD COLUMN `CELULA_TRAB_ID` INT NOT NULL DEFAULT 0',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @sql = IF(
    NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_vend' AND COLUMN_NAME = 'CELULA_TRAB_ID' AND SEQ_IN_INDEX = 1),
    'ALTER TABLE `${DB_PREFIX}_publico`.`cad_vend` ADD INDEX `IDX_CADVEND_CELULA` (`CELULA_TRAB_ID`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
