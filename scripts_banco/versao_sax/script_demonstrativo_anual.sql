/*** SAX WEB: script_demonstrativo_anual.sql ***/

/***CRIANDO TABELA CONTABIL_DEMONSTRATIVO_LINHA***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`contabil_demonstrativo_linha` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `SEQUENCIA` int(11) NOT NULL DEFAULT '0' COMMENT 'Ordem da linha no demonstrativo',
  `TIPO` char(1) NOT NULL DEFAULT 'C' COMMENT 'C contas, L liquido das linhas acima, S subtotal acumulado, I informativa (fora do total)',
  `NOME` varchar(80) DEFAULT NULL COMMENT 'Nome da linha (vazio nas linhas de contas = nome da primeira conta)',
  `QTDE_LINHAS` int(11) DEFAULT NULL COMMENT 'So no liquido: quantas linhas de contas acima ele soma',
  `DATA_CADASTRO` datetime DEFAULT NULL,
  `DATA_ALTERACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_DEMONSTRATIVO_LINHA_SEQUENCIA` (`SEQUENCIA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Contabil: linhas do demonstrativo anual (SAX Web)';

/***CRIANDO TABELA CONTABIL_DEMONSTRATIVO_CONTA***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`contabil_demonstrativo_conta` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `ID_LINHA` int(11) DEFAULT NULL COMMENT 'contabil_demonstrativo_linha.ID',
  `ID_CONTA` int(11) DEFAULT NULL COMMENT 'plano_contabil.CODIGO (reduzido)',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_DEMONSTRATIVO_CONTA` (`ID_CONTA`),
  KEY `IDX_DEMONSTRATIVO_CONTA_LINHA` (`ID_LINHA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Contabil: contas de cada linha do demonstrativo anual (SAX Web)';

/***PERMISSAO 169.03 CONFIGURAR O DEMONSTRATIVO ANUAL***/
/***IGNORAR_FALHA***/
INSERT IGNORE INTO `banco_principal`.`permissoes_funcoes` (`PERMISSOES_ITEM_ID`, `ITEM_CODIGO`, `ITEM_NOME`, `ITEM`, `ITEM_NUMERO`, `ITEM_IDX`, `NUMERO_LINHA_ARQUIVO`) VALUES (0, '169', CONVERT(X'507265766973C3A36F2065205265616C697A61C3A7C3A36F2064652072656365697461732065206465737065736173' USING utf8), 'Configurar o demonstrativo anual', '03', '169.03', NULL);
