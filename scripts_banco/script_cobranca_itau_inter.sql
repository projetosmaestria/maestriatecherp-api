-- ==============================================================================
-- Financeiro > Cobrança registrada pelo SAX Web, etapa 4: registro pela API do Itaú (341) e do Inter (077)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente
-- Depende de script_cobranca_bancaria.sql (etapa 1), script_cobranca_cnab.sql (etapa 2) e script_cobranca_cresol.sql (etapa 3).
--
--   _financeiro
--   1. cobranca_convenio  + CLIENT_SECRET_CIFRADO: client_secret do aplicativo no portal do banco (Itaú e Inter), cifrado
--                         + CERTIFICADO_CHAVE_CIFRADA: chave privada (.key) quando o certificado vem em .crt + .key
--                           (Itaú e Inter); nesse caso CERTIFICADO_CIFRADO guarda o .crt em PEM, cifrado
--                         + CHAVE_PIX: chave Pix do beneficiário para o QR Code do boleto (Itaú; o Inter usa a chave
--                           cadastrada na conta)
--
-- O id do boleto no banco (Itaú: id_boleto_individual; Inter: codigoSolicitacao) usa cobranca_titulo.ID_BANCO, que já
-- existe desde a etapa 3.
-- Permissões: nenhuma nova (113.01, 113.03, 113.04, 113.05 e 102.34).
-- Impacto no SAX desktop: nenhum (só colunas de tabelas do SAX Web). A trava do desktop é a da etapa 1
-- (tip_rece.COBRANCA_SAXWEB), que vale para qualquer banco. Reexecutável.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_financeiro`;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'cobranca_convenio' AND COLUMN_NAME = 'CLIENT_SECRET_CIFRADO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `cobranca_convenio` ADD COLUMN `CLIENT_SECRET_CIFRADO` TEXT COMMENT ''client_secret do aplicativo no portal do banco (cifrado; Itaú e Inter)''', 'SELECT ''cobranca_convenio.CLIENT_SECRET_CIFRADO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'cobranca_convenio' AND COLUMN_NAME = 'CERTIFICADO_CHAVE_CIFRADA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `cobranca_convenio` ADD COLUMN `CERTIFICADO_CHAVE_CIFRADA` TEXT COMMENT ''Chave privada do certificado .crt + .key (cifrada; Itaú e Inter)''', 'SELECT ''cobranca_convenio.CERTIFICADO_CHAVE_CIFRADA já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'cobranca_convenio' AND COLUMN_NAME = 'CHAVE_PIX');
SET @sql := IF(@existe = 0, 'ALTER TABLE `cobranca_convenio` ADD COLUMN `CHAVE_PIX` VARCHAR(77) NOT NULL DEFAULT '''' COMMENT ''Chave Pix do beneficiário para o QR Code do boleto (Itaú)''', 'SELECT ''cobranca_convenio.CHAVE_PIX já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
