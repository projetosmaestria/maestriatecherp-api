-- ==============================================================================
-- Integrações > D4Sign no SAX Web (assinatura eletrônica de contratos, orçamentos e pedidos) — 19/12/2026
-- Tabelas: integracao_assinaturaeletronicad4sign, arquivos_upload e assinatura_eletronica (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- O que faz:
--   1. integracao_assinaturaeletronicad4sign: colunas COFRE_PADRAO e PASTA_PADRAO (uuid do cofre e da pasta da D4Sign
--      que começam escolhidos no envio pelo SAX Web; o desktop continua escolhendo na janela de envio).
--   2. integracao_assinaturaeletronicad4sign: uma linha por empresa. Repetidas são removidas, ficando a de menor ID (a
--      que o desktop lê em TParametroD4Sign.CreateEmpresa), e EMPRESA_ID ganha chave única. Nas bases medidas em
--      19/12/2026 não havia repetidas.
--   3. arquivos_upload: COFRE e PASTA (seis bases antigas ainda não tinham as colunas que o desktop grava no envio) e
--      índice em CONTRATO_ID (o desktop e a API leem o envio pelo código do contrato/orçamento/pedido).
--   4. assinatura_eletronica: índice em CONTRATO_ID (histórico de envios do registro).
--   Órfãos: CONTRATO_ID de arquivos_upload e assinatura_eletronica NÃO é tratado como órfão: no Pedagógico ele é o código
--   do contrato do aluno (outro banco), não de cad_orca. Sem chave estrangeira (o desktop grava 0 para "sem vínculo").
--
-- Reexecutável: a segunda execução não muda nada. Faça backup de integracao_assinaturaeletronicad4sign antes de aplicar.
-- Impacto no desktop: nenhum (colunas novas que ele não lê, índices e a chave única — o desktop só insere a linha da
-- empresa quando ela ainda não existe).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- 1. Cofre e pasta padrão ------------------------------------------------------------------------------------------

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_assinaturaeletronicad4sign' AND COLUMN_NAME = 'COFRE_PADRAO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_assinaturaeletronicad4sign` ADD COLUMN `COFRE_PADRAO` varchar(50) DEFAULT NULL COMMENT ''SAX Web: uuid do cofre da D4Sign que comeca escolhido no envio''', 'SELECT ''COFRE_PADRAO já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_assinaturaeletronicad4sign' AND COLUMN_NAME = 'PASTA_PADRAO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_assinaturaeletronicad4sign` ADD COLUMN `PASTA_PADRAO` varchar(50) DEFAULT NULL COMMENT ''SAX Web: uuid da pasta da D4Sign (do cofre padrao) que comeca escolhida no envio''', 'SELECT ''PASTA_PADRAO já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. Uma linha por empresa ----------------------------------------------------------------------------------------

DELETE d FROM `${DB_PREFIX}_principal`.`integracao_assinaturaeletronicad4sign` d
  JOIN (SELECT EMPRESA_ID, MIN(ID) primeiro FROM `${DB_PREFIX}_principal`.`integracao_assinaturaeletronicad4sign` GROUP BY EMPRESA_ID HAVING COUNT(*) > 1) r
    ON r.EMPRESA_ID = d.EMPRESA_ID AND d.ID > r.primeiro;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_assinaturaeletronicad4sign' AND INDEX_NAME = 'UK_D4SIGN_EMPRESA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_assinaturaeletronicad4sign` ADD UNIQUE KEY `UK_D4SIGN_EMPRESA` (`EMPRESA_ID`)', 'SELECT ''UK_D4SIGN_EMPRESA já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 3. arquivos_upload ----------------------------------------------------------------------------------------------

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'arquivos_upload' AND COLUMN_NAME = 'COFRE');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`arquivos_upload` ADD COLUMN `COFRE` varchar(50) DEFAULT NULL', 'SELECT ''arquivos_upload.COFRE já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'arquivos_upload' AND COLUMN_NAME = 'PASTA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`arquivos_upload` ADD COLUMN `PASTA` varchar(50) DEFAULT NULL', 'SELECT ''arquivos_upload.PASTA já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'arquivos_upload' AND COLUMN_NAME = 'CONTRATO_ID' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`arquivos_upload` ADD INDEX `IDX_ARQUIVOS_UPLOAD_CONTRATO` (`CONTRATO_ID`)', 'SELECT ''arquivos_upload: índice de CONTRATO_ID já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 4. assinatura_eletronica ----------------------------------------------------------------------------------------

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'assinatura_eletronica' AND COLUMN_NAME = 'CONTRATO_ID' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`assinatura_eletronica` ADD INDEX `IDX_ASSINATURA_ELETRONICA_CONTRATO` (`CONTRATO_ID`)', 'SELECT ''assinatura_eletronica: índice de CONTRATO_ID já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
