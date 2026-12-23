-- ==============================================================================
-- BB Pay (Banco do Brasil) no SAX Web: certificado cifrado da integração e dados da cobrança no link de pagamento
-- Tabelas: integracao_bbpay (${DB_PREFIX}_principal) e ct_receb_linkpagamento (${DB_PREFIX}_financeiro)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
--   integracao_bbpay        + CERTIFICADO_CIFRADO, CERTIFICADO_CHAVE_CIFRADA: .crt e .key enviados pela tela, cifrados
--                           + CERTIFICADO_TITULAR, CERTIFICADO_DOCUMENTO, CERTIFICADO_VALIDADE: dados mostrados na tela
--   ct_receb_linkpagamento  + NUMERO_CONVENIO: convênio usado na geração (o banco pede na consulta)
--                           + TIPO_RECEBIMENTO_ID: tipo de recebimento usado na geração (conta e regras da baixa)
--
-- Só colunas novas, que aceitam nulo: nenhum dado muda. TIPO_RECEBIMENTO_ID fica sem chave estrangeira, como o tipo de
-- recebimento do título (tipo excluído: a baixa usa o do título).
-- Impacto no SAX desktop: nenhum. O desktop continua lendo o certificado pelos caminhos em CERTIFICADO_CRT/CERTIFICADO_KEY.
-- Permissões: nenhuma nova. Reexecutável.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_bbpay' AND COLUMN_NAME = 'CERTIFICADO_CIFRADO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `integracao_bbpay` ADD COLUMN `CERTIFICADO_CIFRADO` MEDIUMTEXT NULL DEFAULT NULL COMMENT ''Certificado (.crt em PEM) cifrado, enviado pelo SAX Web''', 'SELECT ''integracao_bbpay.CERTIFICADO_CIFRADO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_bbpay' AND COLUMN_NAME = 'CERTIFICADO_CHAVE_CIFRADA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `integracao_bbpay` ADD COLUMN `CERTIFICADO_CHAVE_CIFRADA` TEXT NULL DEFAULT NULL COMMENT ''Chave privada (.key) do certificado, cifrada''', 'SELECT ''integracao_bbpay.CERTIFICADO_CHAVE_CIFRADA já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_bbpay' AND COLUMN_NAME = 'CERTIFICADO_TITULAR');
SET @sql := IF(@existe = 0, 'ALTER TABLE `integracao_bbpay` ADD COLUMN `CERTIFICADO_TITULAR` VARCHAR(150) NULL DEFAULT NULL COMMENT ''Titular lido do certificado''', 'SELECT ''integracao_bbpay.CERTIFICADO_TITULAR já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_bbpay' AND COLUMN_NAME = 'CERTIFICADO_DOCUMENTO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `integracao_bbpay` ADD COLUMN `CERTIFICADO_DOCUMENTO` VARCHAR(14) NULL DEFAULT NULL COMMENT ''CNPJ lido do certificado''', 'SELECT ''integracao_bbpay.CERTIFICADO_DOCUMENTO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_bbpay' AND COLUMN_NAME = 'CERTIFICADO_VALIDADE');
SET @sql := IF(@existe = 0, 'ALTER TABLE `integracao_bbpay` ADD COLUMN `CERTIFICADO_VALIDADE` DATETIME NULL DEFAULT NULL COMMENT ''Validade do certificado''', 'SELECT ''integracao_bbpay.CERTIFICADO_VALIDADE já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

USE `${DB_PREFIX}_financeiro`;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'ct_receb_linkpagamento' AND COLUMN_NAME = 'NUMERO_CONVENIO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `ct_receb_linkpagamento` ADD COLUMN `NUMERO_CONVENIO` INT(10) NULL DEFAULT NULL COMMENT ''Convenio do BB Pay usado na geracao do link''', 'SELECT ''ct_receb_linkpagamento.NUMERO_CONVENIO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'ct_receb_linkpagamento' AND COLUMN_NAME = 'TIPO_RECEBIMENTO_ID');
SET @sql := IF(@existe = 0, 'ALTER TABLE `ct_receb_linkpagamento` ADD COLUMN `TIPO_RECEBIMENTO_ID` INT(10) NULL DEFAULT NULL COMMENT ''Tipo de recebimento usado na geracao do link (BB Pay)''', 'SELECT ''ct_receb_linkpagamento.TIPO_RECEBIMENTO_ID já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
