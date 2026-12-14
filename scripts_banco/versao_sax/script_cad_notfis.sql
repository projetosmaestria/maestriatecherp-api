/*** SAX WEB: script_cad_notfis.sql ***/

/***CRIANDO TABELA CAD_NOTFIS (HISTORICO DO ARQUIVO NOTFIS)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`cad_notfis` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `SEQUENCIA` int(10) NOT NULL DEFAULT '0' COMMENT 'Sequencial do arquivo (parametros.NOTFIS_SEQUENCIAL)',
  `FILIAL` int(10) NOT NULL DEFAULT '0' COMMENT 'Empresa das notas',
  `TRANSPORTADORA_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Transportadora (cad_forn.CODIGO)',
  `EXPEDICAO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Expedicao (expedicoes.CODIGO); 0 = por periodo',
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Quem gerou (cad_vend.CODIGO)',
  `DATA_INICIAL` date DEFAULT NULL,
  `DATA_FINAL` date DEFAULT NULL,
  `DATA_CADASTRO` date DEFAULT NULL,
  `LOCAL_ARQUIVO` varchar(255) DEFAULT NULL COMMENT 'Pasta onde o desktop gravou; SAX Web (download) na web',
  `NOME_ARQUIVO` varchar(100) DEFAULT NULL,
  `VERSAO` varchar(10) DEFAULT NULL COMMENT 've31 = PROCEDA 3.1; ve50 = PROCEDA 5.0',
  `QTDE_NOTAS` int(10) DEFAULT NULL COMMENT 'Notas no arquivo (SAX Web)',
  `VALOR_TOTAL` decimal(15,2) DEFAULT NULL COMMENT 'Soma do total das notas (SAX Web)',
  `ARQUIVO` mediumblob COMMENT 'Arquivo gerado, latin1 com CRLF (SAX Web)',
  PRIMARY KEY (`ID`),
  KEY `IDX_CAD_NOTFIS_FILIAL` (`FILIAL`, `ID`),
  KEY `IDX_CAD_NOTFIS_TRANSPORTADORA` (`TRANSPORTADORA_ID`),
  KEY `IDX_CAD_NOTFIS_EXPEDICAO` (`EXPEDICAO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Arquivos NOTFIS gerados para as transportadoras';
