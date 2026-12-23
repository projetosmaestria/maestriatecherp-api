/*** SAX WEB: script_sped_icms_rs.sql ***/

/***CRIANDO TABELA SPED_ICMS_RS***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`sped_icms_rs` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `FILIAL` INT(11) NOT NULL COMMENT 'Empresa da nota (empresas.FILIAL)',
  `TIPO` ENUM('ANTECIPACAO','IMPORTACAO') NOT NULL,
  `ID_NOTA` INT(11) NOT NULL COMMENT 'Nota de entrada (cad_nf.CODIGO)',
  `COMPETENCIA_DEBITO` DATE NOT NULL COMMENT 'Primeiro dia do mes do debito: entrada na antecipacao, desembaraco na importacao',
  `COMPETENCIA_CREDITO` DATE DEFAULT NULL COMMENT 'Primeiro dia do mes do credito, nulo = sem credito',
  `TOTAL_DEBITO` DECIMAL(15,2) NOT NULL DEFAULT 0.00 COMMENT 'Soma do debito dos itens',
  `TOTAL_CREDITO` DECIMAL(15,2) NOT NULL DEFAULT 0.00 COMMENT 'Soma do credito dos itens',
  `DATA_DESEMBARACO` DATE DEFAULT NULL COMMENT 'So na importacao',
  `FORMA_PAGAMENTO` ENUM('PAGAMENTO_FATO_GERADOR','SISTEMA_ESPECIAL','COMPENSACAO_SALDO') DEFAULT NULL COMMENT 'So na importacao',
  `GUIA_TIPO` ENUM('DOCUMENTO_ESTADUAL','GNRE') DEFAULT NULL COMMENT 'COD_DA do C112',
  `GUIA_NUMERO` VARCHAR(60) DEFAULT NULL,
  `GUIA_VALOR` DECIMAL(15,2) DEFAULT NULL COMMENT 'Total da guia, com juros e multa',
  `GUIA_VENCIMENTO` DATE DEFAULT NULL,
  `GUIA_PAGAMENTO` DATE DEFAULT NULL,
  `AUTORIZACAO` VARCHAR(20) DEFAULT NULL COMMENT 'Numero da autorizacao da compensacao com saldo credor',
  `OBSERVACAO` VARCHAR(255) DEFAULT NULL,
  `ID_USUARIO` INT(11) DEFAULT NULL COMMENT 'Quem gravou por ultimo (cad_vend.CODIGO)',
  `DATA_INCLUSAO` DATETIME NOT NULL,
  `DATA_ALTERACAO` DATETIME DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_SPED_ICMS_RS_NOTA` (`ID_NOTA`, `TIPO`),
  KEY `IDX_SPED_ICMS_RS_DEBITO` (`FILIAL`, `COMPETENCIA_DEBITO`),
  KEY `IDX_SPED_ICMS_RS_CREDITO` (`FILIAL`, `COMPETENCIA_CREDITO`),
  KEY `IDX_SPED_ICMS_RS_PAGAMENTO` (`FILIAL`, `GUIA_PAGAMENTO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SPED Fiscal, RS: antecipacao e importacao por nota de entrada';

/***CRIANDO TABELA SPED_ICMS_RS_ITEM***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`sped_icms_rs_item` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `ID_LANCAMENTO` INT(11) NOT NULL,
  `ITEM` INT(11) NOT NULL COMMENT 'Numero do item na nota (mvto_produtos.ITEM)',
  `PRODUTO` INT(11) NOT NULL COMMENT 'Produto (cad_prod.CODIGO)',
  `BASE` DECIMAL(15,2) NOT NULL DEFAULT 0.00 COMMENT 'Base de calculo do ICMS da nota',
  `ALIQUOTA` DECIMAL(6,2) NOT NULL DEFAULT 0.00 COMMENT 'Aliquota do ICMS da nota',
  `ICMS` DECIMAL(15,2) NOT NULL DEFAULT 0.00 COMMENT 'ICMS da nota',
  `ALIQUOTA_INTERNA` DECIMAL(6,2) DEFAULT NULL COMMENT 'So na antecipacao',
  `VALOR_DEBITO` DECIMAL(15,2) NOT NULL DEFAULT 0.00,
  `VALOR_CREDITO` DECIMAL(15,2) NOT NULL DEFAULT 0.00,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_SPED_ICMS_RS_ITEM` (`ID_LANCAMENTO`, `ITEM`),
  KEY `IDX_SPED_ICMS_RS_ITEM_PRODUTO` (`PRODUTO`),
  CONSTRAINT `FK_SPED_ICMS_RS_ITEM_LANCAMENTO` FOREIGN KEY (`ID_LANCAMENTO`) REFERENCES `banco_principal`.`sped_icms_rs` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SPED Fiscal, RS: valores de cada item da antecipacao e da importacao';

/***INCLUINDO A PERMISSAO 1068 - IMPORTACAO E ANTECIPACAO DO RS***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1068 - Importacao e antecipacao do RS'), '1068', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `banco_principal`.`permissoes_item` i WHERE i.opcao = '398' AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1068') LIMIT 1;

/***INCLUINDO A FUNCAO 1068.01***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1068', 'Importacao e antecipacao do RS', 'Consultar', '01', '1068.01', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1068.01');

/***INCLUINDO A FUNCAO 1068.02***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1068', 'Importacao e antecipacao do RS', 'Incluir', '02', '1068.02', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1068.02');

/***INCLUINDO A FUNCAO 1068.03***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1068', 'Importacao e antecipacao do RS', 'Alterar', '03', '1068.03', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1068.03');

/***INCLUINDO A FUNCAO 1068.04***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1068', 'Importacao e antecipacao do RS', 'Excluir', '04', '1068.04', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1068.04');

/***INCLUINDO A FUNCAO 1068.05***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1068', 'Importacao e antecipacao do RS', 'Relatorios', '05', '1068.05', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1068.05');
