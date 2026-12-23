/*** SAX WEB: script_mdfe_pagamento.sql ***/

/***CRIANDO TABELA MDFE_PAGAMENTO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`mdfe_pagamento` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CODIGO_MDFE` int(10) NOT NULL COMMENT 'cad_mdfe.codigo',
  `RESPONSAVEL_NOME` varchar(60) NOT NULL DEFAULT '' COMMENT 'Quem paga o frete',
  `RESPONSAVEL_DOCUMENTO` varchar(14) NOT NULL COMMENT 'CPF ou CNPJ de quem paga, sem pontuacao',
  `VALOR_CONTRATO` decimal(15,2) NOT NULL DEFAULT '0.00',
  `FORMA_PAGAMENTO` enum('A_VISTA','A_PRAZO') NOT NULL DEFAULT 'A_VISTA',
  `VALOR_ADIANTAMENTO` decimal(15,2) DEFAULT NULL COMMENT 'So no pagamento a prazo',
  `ANTECIPA_ADIANTAMENTO` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'S = concorda em antecipar o adiantamento',
  `ANTECIPACAO_PARCELAS` enum('NAO_PERMITE','PERMITE','PERMITE_COM_CONFIRMACAO') DEFAULT NULL COMMENT 'So no pagamento a prazo, nulo = nao informado',
  `ALTO_DESEMPENHO` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'Operacao de transporte de alto desempenho',
  `RECEBIMENTO` enum('CONTA_BANCARIA','PIX','INSTITUICAO_PAGAMENTO') NOT NULL COMMENT 'Onde o frete e recebido',
  `BANCO` varchar(5) DEFAULT NULL COMMENT 'Conta bancaria: codigo do banco',
  `AGENCIA` varchar(10) DEFAULT NULL COMMENT 'Conta bancaria: agencia sem o digito',
  `CHAVE_PIX` varchar(60) DEFAULT NULL,
  `CNPJ_INSTITUICAO` varchar(14) DEFAULT NULL COMMENT 'Instituicao de pagamento eletronico do frete',
  PRIMARY KEY (`ID`),
  KEY `IX_MDFE_PAGAMENTO_MDFE` (`CODIGO_MDFE`),
  CONSTRAINT `FK_MDFE_PAGAMENTO_MDFE` FOREIGN KEY (`CODIGO_MDFE`)
      REFERENCES `banco_principal`.`cad_mdfe` (`codigo`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Pagamentos do frete do MDF-e (SAX Web)';

/***CRIANDO TABELA MDFE_PAGAMENTO_COMPONENTE***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`mdfe_pagamento_componente` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PAGAMENTO_ID` int(10) NOT NULL COMMENT 'mdfe_pagamento.ID',
  `TIPO` enum('FRETE','VALE_PEDAGIO','IMPOSTOS','DESPESAS','OUTROS') NOT NULL,
  `VALOR` decimal(15,2) NOT NULL DEFAULT '0.00',
  `DESCRICAO` varchar(60) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IX_MDFE_PAGAMENTO_COMPONENTE` (`PAGAMENTO_ID`),
  CONSTRAINT `FK_MDFE_PAGAMENTO_COMPONENTE` FOREIGN KEY (`PAGAMENTO_ID`)
      REFERENCES `banco_principal`.`mdfe_pagamento` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Composicao do valor de cada pagamento do MDF-e (SAX Web)';

/***CRIANDO TABELA MDFE_PAGAMENTO_PARCELA***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`mdfe_pagamento_parcela` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PAGAMENTO_ID` int(10) NOT NULL COMMENT 'mdfe_pagamento.ID',
  `NUMERO` smallint(5) unsigned NOT NULL COMMENT '1 a 999',
  `VENCIMENTO` date NOT NULL,
  `VALOR` decimal(15,2) NOT NULL DEFAULT '0.00',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_MDFE_PAGAMENTO_PARCELA` (`PAGAMENTO_ID`, `NUMERO`),
  CONSTRAINT `FK_MDFE_PAGAMENTO_PARCELA` FOREIGN KEY (`PAGAMENTO_ID`)
      REFERENCES `banco_principal`.`mdfe_pagamento` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Parcelas de cada pagamento do MDF-e (SAX Web)';
