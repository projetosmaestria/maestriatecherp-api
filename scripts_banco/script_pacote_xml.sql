-- ==============================================================================
-- Pacote mensal de XML (docs/contador/01_decisoes.md, etapa 3): envio automático por empresa
-- Banco alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad). Reexecutável.
--
-- 1. ${DB_PREFIX}_principal.empresa_parametros: pacote_xml_envio (NAO_ENVIAR, padrão, AVISO_SINO ou EMAIL),
--    pacote_xml_dia (dia do mês, padrão 2) e pacote_xml_email (vazio = o e-mail do contador no cadastro da empresa).
-- 2. ${DB_PREFIX}_principal.pacote_xml_envio: um registro por empresa e mês (não envia duas vezes e guarda o histórico).
--
-- Sem o script, o pacote baixado pela tela funciona; só o envio automático fica desligado.
-- Impacto no SAX desktop: nenhum (colunas e tabela que ele não lê nem grava). Não altera dados.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

DROP PROCEDURE IF EXISTS `tmp_pacote_xml`;

DELIMITER $$
CREATE PROCEDURE `tmp_pacote_xml`()
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'pacote_xml_envio') THEN
        ALTER TABLE `empresa_parametros` ADD COLUMN `pacote_xml_envio` ENUM('NAO_ENVIAR','AVISO_SINO','EMAIL') NOT NULL DEFAULT 'NAO_ENVIAR' COMMENT 'Pacote mensal de XML: envio automatico ao contador';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'pacote_xml_dia') THEN
        ALTER TABLE `empresa_parametros` ADD COLUMN `pacote_xml_dia` TINYINT(2) NOT NULL DEFAULT 2 COMMENT 'Pacote mensal de XML: dia do mes seguinte em que e enviado (1 a 28)';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'pacote_xml_email') THEN
        ALTER TABLE `empresa_parametros` ADD COLUMN `pacote_xml_email` VARCHAR(255) NOT NULL DEFAULT '' COMMENT 'Pacote mensal de XML: destinatarios, vazio = e-mail do contador da empresa';
    END IF;
END$$
DELIMITER ;

CALL `tmp_pacote_xml`();
DROP PROCEDURE IF EXISTS `tmp_pacote_xml`;

CREATE TABLE IF NOT EXISTS `pacote_xml_envio` (
  `ID` INT(10) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` INT(10) NOT NULL COMMENT 'empresas.FILIAL',
  `MES` CHAR(7) NOT NULL COMMENT 'Mes dos documentos (AAAA-MM)',
  `TIPO` ENUM('AVISO_SINO','EMAIL') NOT NULL,
  `SITUACAO` ENUM('PROCESSANDO','CONCLUIDO','ERRO','INTERROMPIDO') NOT NULL DEFAULT 'PROCESSANDO' COMMENT 'INTERROMPIDO = a API parou no meio, nao reenvia sozinho',
  `TENTATIVAS` TINYINT(3) NOT NULL DEFAULT 1,
  `DESTINATARIOS` VARCHAR(500) NOT NULL DEFAULT '',
  `DOCUMENTOS` INT(10) NOT NULL DEFAULT 0,
  `FALTANTES` INT(10) NOT NULL DEFAULT 0 COMMENT 'Documentos sem o XML guardado',
  `TAMANHO` BIGINT(15) NOT NULL DEFAULT 0 COMMENT 'Bytes do .zip',
  `ANEXADO` ENUM('N','S') NOT NULL DEFAULT 'N',
  `MENSAGEM` VARCHAR(500) NOT NULL DEFAULT '',
  `INICIO` DATETIME NOT NULL,
  `FIM` DATETIME NULL DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_PACOTE_XML_ENVIO` (`EMPRESA_ID`, `MES`),
  CONSTRAINT `FK_PACOTE_XML_ENVIO_EMPRESA` FOREIGN KEY (`EMPRESA_ID`) REFERENCES `empresas` (`FILIAL`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SAX Web: envios automaticos do pacote mensal de XML';
