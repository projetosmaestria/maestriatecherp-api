-- ==============================================================================
-- Financeiro > Cobrança registrada pelo SAX Web, etapa 3: registro pela API da Cresol (133)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: estefani)
-- Depende de script_cobranca_bancaria.sql (etapa 1) e script_cobranca_cnab.sql (etapa 2).
--
--   _financeiro
--   1. cobranca_convenio  + USUARIO_API_CIFRADO e SENHA_API_CIFRADA: usuário e senha do cooperado na API do banco
--                         (Cresol: login por usuário e senha, sem certificado), cifrados como o client_id
--   2. cobranca_titulo    + ID_BANCO: identificação do boleto no banco (Cresol: o "id" devolvido no registro, usado para
--                         alterar, baixar e consultar; o desktop grava o mesmo valor em ct_receb.CRESOL_ID), com índice
--
-- Permissões: nenhuma nova (113.01, 113.03, 113.05 e 102.34).
-- Impacto no SAX desktop: nenhum (só colunas de tabelas do SAX Web). Reexecutável.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_financeiro`;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'cobranca_convenio' AND COLUMN_NAME = 'USUARIO_API_CIFRADO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `cobranca_convenio` ADD COLUMN `USUARIO_API_CIFRADO` TEXT COMMENT ''Usuário do cooperado na API do banco (cifrado; Cresol)'', ADD COLUMN `SENHA_API_CIFRADA` TEXT COMMENT ''Senha do cooperado na API do banco (cifrada; Cresol)''', 'SELECT ''cobranca_convenio.USUARIO_API_CIFRADO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'cobranca_titulo' AND COLUMN_NAME = 'ID_BANCO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `cobranca_titulo` ADD COLUMN `ID_BANCO` VARCHAR(40) NOT NULL DEFAULT '''' COMMENT ''Identificação do boleto no banco (Cresol: id do título na API)'', ADD KEY `IX_COBRANCA_TITULO_ID_BANCO` (`CONVENIO_ID`, `ID_BANCO`)', 'SELECT ''cobranca_titulo.ID_BANCO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
