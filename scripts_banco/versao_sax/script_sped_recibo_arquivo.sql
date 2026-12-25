/*** SAX WEB: script_sped_recibo_arquivo.sql ***/

/***CRIANDO TABELA SPED_RECIBO_ARQUIVO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`sped_recibo_arquivo` (
  `ID` INT(10) NOT NULL AUTO_INCREMENT,
  `TIPO` ENUM('SPED_FISCAL','SPED_PIS_COFINS') NOT NULL,
  `GERACAO_ID` INT(11) NOT NULL COMMENT 'sped_geracao.ID ou sped_contrib_geracao.ID, conforme o TIPO',
  `NOME` VARCHAR(150) NOT NULL COMMENT 'Nome do arquivo enviado',
  `TAMANHO` INT(10) NOT NULL COMMENT 'Bytes',
  `SHA256` CHAR(64) NOT NULL COMMENT 'SHA-256 do arquivo (hexadecimal)',
  `ARQUIVO` MEDIUMBLOB NOT NULL,
  `USUARIO_ID` INT(11) NULL DEFAULT NULL COMMENT 'Quem anexou (cad_vend.CODIGO)',
  `DATA_CADASTRO` DATETIME NOT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_SPED_RECIBO_ARQUIVO` (`TIPO`, `GERACAO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SAX Web: arquivo do recibo de entrega do SPED';
