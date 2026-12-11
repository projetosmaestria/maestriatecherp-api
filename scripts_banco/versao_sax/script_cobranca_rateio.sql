/*** SAX WEB: script_cobranca_rateio.sql ***/

/***COLUNA RATEIO EM COBRANCA_CONVENIO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_financeiro`.`cobranca_convenio` ADD COLUMN `RATEIO` CHAR(1) NOT NULL DEFAULT 'N' COMMENT 'S = boletos com rateio de credito no banco (destinatarios em tipo_recebimento_rateio)';

/***TABELA TIPO_RECEBIMENTO_RATEIO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_financeiro`.`tipo_recebimento_rateio` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `TIPO_RECEBIMENTO_ID` INT(10) NOT NULL COMMENT 'tip_rece.CODIGO',
  `FORNECEDOR_ID` INT(10) NOT NULL COMMENT 'cad_forn.CODIGO (banco publico): conta que recebe a parte do rateio',
  `PERCENTUAL` DECIMAL(6,3) NOT NULL DEFAULT 0 COMMENT 'Percentual do valor pago (3 casas, como o banco)',
  `ORDEM` TINYINT(2) NOT NULL DEFAULT 1,
  `CRIADO_EM` DATETIME DEFAULT NULL,
  `CRIADO_POR` INT(10) NOT NULL DEFAULT 0,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_TIPO_RECEBIMENTO_RATEIO` (`TIPO_RECEBIMENTO_ID`, `FORNECEDOR_ID`),
  KEY `IX_TIPO_RECEBIMENTO_RATEIO_FORN` (`FORNECEDOR_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Rateio de credito no banco: destinatarios por tipo de recebimento (SAX Web)';

/***TABELA COBRANCA_TITULO_RATEIO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_financeiro`.`cobranca_titulo_rateio` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `COBRANCA_TITULO_ID` INT(11) NOT NULL COMMENT 'cobranca_titulo.ID',
  `PARCELA` TINYINT(2) NOT NULL DEFAULT 1 COMMENT 'Ordem do destinatario no boleto (CNAB: parcela do Y-50)',
  `PRINCIPAL` CHAR(1) NOT NULL DEFAULT 'N' COMMENT 'S = conta da empresa (do convenio), com o restante',
  `FORNECEDOR_ID` INT(10) NOT NULL DEFAULT 0 COMMENT 'cad_forn.CODIGO (0 na conta da empresa)',
  `PERCENTUAL` DECIMAL(6,3) NOT NULL DEFAULT 0,
  `BANCO` CHAR(3) NOT NULL DEFAULT '',
  `AGENCIA` VARCHAR(5) NOT NULL DEFAULT '',
  `AGENCIA_DV` CHAR(1) NOT NULL DEFAULT '',
  `CONTA` VARCHAR(12) NOT NULL DEFAULT '',
  `CONTA_DV` CHAR(1) NOT NULL DEFAULT '',
  `TITULAR` VARCHAR(50) NOT NULL DEFAULT '',
  `DOCUMENTO` VARCHAR(14) NOT NULL DEFAULT '' COMMENT 'CPF/CNPJ do titular',
  `CONTA_PAGAR_ID` INT(10) NOT NULL DEFAULT 0 COMMENT 'ct_pagar.CODIGO lancado na liquidacao (0 = ainda nao)',
  `CRIADO_EM` DATETIME DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IX_COBRANCA_TITULO_RATEIO_TITULO` (`COBRANCA_TITULO_ID`),
  KEY `IX_COBRANCA_TITULO_RATEIO_PAGAR` (`CONTA_PAGAR_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Rateio de credito enviado com cada boleto (SAX Web)';
