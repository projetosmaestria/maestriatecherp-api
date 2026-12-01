/*** SAX WEB: script_solicitacao_em_compra.sql ***/

/***CRIANDO INDICE IX_ORCAMENTO EM FOR_COTA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`for_cota` ADD INDEX `IX_ORCAMENTO` (`ORCAMENTO`);

/***CRIANDO INDICE IX_LIG_ID_SOLICITACAO EM PRO_COTA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`pro_cota` ADD INDEX `IX_LIG_ID_SOLICITACAO` (`LIG_ID_SOLICITACAO`);

/***CRIANDO TABELA SOLIC_COMPRA_VINCULO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`solic_compra_vinculo` (
  `CODIGO` INT(11) NOT NULL AUTO_INCREMENT,
  `TIPO` CHAR(1) NOT NULL DEFAULT 'P' COMMENT 'P = solic_compra (produto), S = solic_servico (servico)',
  `SOLICITACAO` INT(11) NOT NULL COMMENT 'solic_compra.CODIGO ou solic_servico.CODIGO',
  `ORCAMENTO` INT(10) NOT NULL COMMENT 'cad_comp.CODIGO (orcamento ou pedido de compra)',
  `SEQUENCIA` INT(10) NOT NULL DEFAULT 0 COMMENT 'pro_comp/ser_comp.SEQUENCIA do item escolhido, 0 = pelo produto/servico',
  `ORIGEM` CHAR(1) NOT NULL DEFAULT 'M' COMMENT 'M = vinculada a mao, N = Necessidade de compra',
  `CRIADO_POR` INT(10) NOT NULL DEFAULT 0 COMMENT 'cad_vend.CODIGO',
  `CRIADO_EM` DATETIME DEFAULT NULL,
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `UNQ_SOLICITACAO` (`TIPO`, `SOLICITACAO`),
  KEY `IX_ORCAMENTO` (`ORCAMENTO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: solicitacao de compra ligada direto a um orcamento/pedido, sem cotacao';

/***CRIANDO TABELA SOLIC_COMPRA_AVISO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`solic_compra_aviso` (
  `TIPO` CHAR(1) NOT NULL COMMENT 'P = solic_compra, S = solic_servico',
  `SOLICITACAO` INT(11) NOT NULL,
  `EVENTO` CHAR(1) NOT NULL DEFAULT 'A' COMMENT 'A = atendida pela nota de entrada',
  `NOTA` VARCHAR(30) NOT NULL DEFAULT '' COMMENT 'Serie-numero da nota que atendeu',
  `DATA_ATENDIMENTO` DATE DEFAULT NULL,
  `AVISADO` CHAR(1) NOT NULL DEFAULT 'S' COMMENT 'S = aviso enviado, N = registrada sem aviso',
  `CRIADO_EM` DATETIME DEFAULT NULL,
  PRIMARY KEY (`TIPO`, `SOLICITACAO`, `EVENTO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: avisos de solicitacao de compra ja enviados (rotina periodica)';
