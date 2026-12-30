-- ==============================================================================
-- Financeiro > Pagamentos por remessa: pagamento pela API do Sicoob (sem arquivo)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Depende de script_pagamento_remessa.sql. Só acrescenta colunas e um índice em tabelas do SAX Web:
--   _financeiro
--   1. pagamento_convenio       (10) ambiente, client_id e certificado A1 cifrados, última conversa com o banco.
--                               O canal passa a aceitar API (CANAL já é CHAR(3)).
--   2. pagamento_remessa_item   (4 + índice) chave do envio, lote, identificação no banco e última consulta
--   3. pagamento_titulo         (1) marca "aguardando assinatura no banco"
--
-- Impacto no SAX desktop: nenhum (as três tabelas são só do SAX Web). A trava do título enviado ao banco continua a
-- de script_ct_pagar_gatilhos.sql, sem mudança. Reexecutável.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_financeiro`;

ALTER TABLE `pagamento_convenio` MODIFY COLUMN `CANAL` CHAR(3) NOT NULL DEFAULT 'IB' COMMENT 'IB = Internet Banking (upload manual); VAN = troca automática; API = direto na API do banco (Sicoob)';

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'pagamento_convenio' AND COLUMN_NAME = 'AMBIENTE');
SET @sql := IF(@existe = 0, 'ALTER TABLE `pagamento_convenio` ADD COLUMN `AMBIENTE` ENUM(''PRODUCAO'',''TESTES'') NOT NULL DEFAULT ''PRODUCAO'' COMMENT ''Ambiente da API do banco (só no canal API)''', 'SELECT ''pagamento_convenio.AMBIENTE já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'pagamento_convenio' AND COLUMN_NAME = 'CLIENT_ID_CIFRADO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `pagamento_convenio` ADD COLUMN `CLIENT_ID_CIFRADO` TEXT DEFAULT NULL COMMENT ''client_id do aplicativo de pagamentos no banco, cifrado''', 'SELECT ''pagamento_convenio.CLIENT_ID_CIFRADO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'pagamento_convenio' AND COLUMN_NAME = 'CERTIFICADO_ORIGEM');
SET @sql := IF(@existe = 0, 'ALTER TABLE `pagamento_convenio` ADD COLUMN `CERTIFICADO_ORIGEM` ENUM(''PROPRIO'',''COBRANCA'',''EMPRESA'') NOT NULL DEFAULT ''PROPRIO'' COMMENT ''Certificado A1: PROPRIO = enviado no convênio, COBRANCA = o do convênio de boletos, EMPRESA = o dos Documentos recebidos (MD-e)''', 'SELECT ''pagamento_convenio.CERTIFICADO_ORIGEM já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'pagamento_convenio' AND COLUMN_NAME = 'CERTIFICADO_CIFRADO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `pagamento_convenio` ADD COLUMN `CERTIFICADO_CIFRADO` MEDIUMTEXT DEFAULT NULL COMMENT ''Certificado A1 (PFX em base64), cifrado''', 'SELECT ''pagamento_convenio.CERTIFICADO_CIFRADO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'pagamento_convenio' AND COLUMN_NAME = 'CERTIFICADO_SENHA_CIFRADA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `pagamento_convenio` ADD COLUMN `CERTIFICADO_SENHA_CIFRADA` TEXT DEFAULT NULL COMMENT ''Senha do certificado, cifrada''', 'SELECT ''pagamento_convenio.CERTIFICADO_SENHA_CIFRADA já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'pagamento_convenio' AND COLUMN_NAME = 'CERTIFICADO_TITULAR');
SET @sql := IF(@existe = 0, 'ALTER TABLE `pagamento_convenio` ADD COLUMN `CERTIFICADO_TITULAR` VARCHAR(150) NOT NULL DEFAULT '''' COMMENT ''Titular do certificado enviado''', 'SELECT ''pagamento_convenio.CERTIFICADO_TITULAR já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'pagamento_convenio' AND COLUMN_NAME = 'CERTIFICADO_DOCUMENTO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `pagamento_convenio` ADD COLUMN `CERTIFICADO_DOCUMENTO` VARCHAR(14) NOT NULL DEFAULT '''' COMMENT ''CNPJ do certificado enviado''', 'SELECT ''pagamento_convenio.CERTIFICADO_DOCUMENTO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'pagamento_convenio' AND COLUMN_NAME = 'CERTIFICADO_VALIDADE');
SET @sql := IF(@existe = 0, 'ALTER TABLE `pagamento_convenio` ADD COLUMN `CERTIFICADO_VALIDADE` DATETIME DEFAULT NULL COMMENT ''Validade do certificado enviado''', 'SELECT ''pagamento_convenio.CERTIFICADO_VALIDADE já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'pagamento_convenio' AND COLUMN_NAME = 'ULTIMA_CONSULTA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `pagamento_convenio` ADD COLUMN `ULTIMA_CONSULTA` DATETIME DEFAULT NULL COMMENT ''Última conversa com o banco pela API (teste, envio ou consulta)''', 'SELECT ''pagamento_convenio.ULTIMA_CONSULTA já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'pagamento_convenio' AND COLUMN_NAME = 'ULTIMA_MENSAGEM');
SET @sql := IF(@existe = 0, 'ALTER TABLE `pagamento_convenio` ADD COLUMN `ULTIMA_MENSAGEM` VARCHAR(500) NOT NULL DEFAULT '''' COMMENT ''Resultado da última conversa com o banco''', 'SELECT ''pagamento_convenio.ULTIMA_MENSAGEM já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'pagamento_remessa_item' AND COLUMN_NAME = 'CHAVE_ENVIO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `pagamento_remessa_item` ADD COLUMN `CHAVE_ENVIO` VARCHAR(64) NOT NULL DEFAULT '''' COMMENT ''Chave única do envio pela API (idempotência), gravada antes de enviar''', 'SELECT ''pagamento_remessa_item.CHAVE_ENVIO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'pagamento_remessa_item' AND COLUMN_NAME = 'LOTE_API');
SET @sql := IF(@existe = 0, 'ALTER TABLE `pagamento_remessa_item` ADD COLUMN `LOTE_API` VARCHAR(36) NOT NULL DEFAULT '''' COMMENT ''Lote do PIX no banco (UUID)''', 'SELECT ''pagamento_remessa_item.LOTE_API já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'pagamento_remessa_item' AND COLUMN_NAME = 'ID_BANCO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `pagamento_remessa_item` ADD COLUMN `ID_BANCO` VARCHAR(64) NOT NULL DEFAULT '''' COMMENT ''Identificação devolvida pelo banco. Vazio com CHAVE_ENVIO preenchida = envio sem resposta, conferir no banco''', 'SELECT ''pagamento_remessa_item.ID_BANCO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'pagamento_remessa_item' AND COLUMN_NAME = 'CONSULTADO_EM');
SET @sql := IF(@existe = 0, 'ALTER TABLE `pagamento_remessa_item` ADD COLUMN `CONSULTADO_EM` DATETIME DEFAULT NULL COMMENT ''Última consulta da situação no banco''', 'SELECT ''pagamento_remessa_item.CONSULTADO_EM já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'pagamento_titulo' AND COLUMN_NAME = 'AGUARDA_ASSINATURA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `pagamento_titulo` ADD COLUMN `AGUARDA_ASSINATURA` ENUM(''N'',''S'') NOT NULL DEFAULT ''N'' COMMENT ''S = enviado pela API e esperando a assinatura do responsável no aplicativo do banco''', 'SELECT ''pagamento_titulo.AGUARDA_ASSINATURA já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'pagamento_remessa_item' AND INDEX_NAME = 'IX_PAGAMENTO_REMESSA_ITEM_CONSULTA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `pagamento_remessa_item` ADD KEY `IX_PAGAMENTO_REMESSA_ITEM_CONSULTA` (`SITUACAO`, `CONSULTADO_EM`)', 'SELECT ''índice da consulta já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
