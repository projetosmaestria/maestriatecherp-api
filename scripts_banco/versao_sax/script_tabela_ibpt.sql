/*** SAX WEB: script_tabela_ibpt.sql ***/

/***CRIANDO TABELA IBPT_IMPORTACAO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_publico`.`ibpt_importacao` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `UF` CHAR(2) NOT NULL COMMENT 'Estado da tabela importada',
  `VERSAO` VARCHAR(20) NULL DEFAULT NULL COMMENT 'Versao do arquivo do IBPT (ex.: 26.2.A)',
  `VIGENCIA_INICIO` DATE NULL DEFAULT NULL,
  `VIGENCIA_FIM` DATE NULL DEFAULT NULL,
  `CHAVE` VARCHAR(20) NULL DEFAULT NULL COMMENT 'Chave do arquivo do IBPT',
  `FONTE` VARCHAR(60) NULL DEFAULT NULL COMMENT 'Fonte informada no arquivo',
  `ARQUIVO` VARCHAR(150) NOT NULL COMMENT 'Nome do arquivo importado',
  `FORMATO` ENUM('CSV_IBPT','PLANILHA') NOT NULL,
  `QTD_NCM` INT(11) NOT NULL DEFAULT 0,
  `QTD_NBS` INT(11) NOT NULL DEFAULT 0,
  `QTD_SERVICOS` INT(11) NOT NULL DEFAULT 0,
  `PRIMEIRO_ID` INT(11) NULL DEFAULT NULL COMMENT 'Menor ibpt.ID desta importacao, diferente = tabela trocada no SAX desktop depois',
  `USUARIO_ID` INT(11) NULL DEFAULT NULL COMMENT 'cad_vend.CODIGO',
  `DATA_IMPORTACAO` DATETIME NOT NULL,
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Tabela IBPT: importacoes feitas no SAX Web';

/***INCLUINDO A PERMISSAO 1072***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1072 - Tabela IBPT'), '1072', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `banco_principal`.`permissoes_item` i WHERE i.opcao = '467' AND i.modulo_id = 1 AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1072') LIMIT 1;

/***INCLUINDO A FUNCAO 1072.01***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1072', 'Tabela IBPT', 'Consultar', '01', '1072.01', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1072.01');

/***INCLUINDO A FUNCAO 1072.02***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1072', 'Tabela IBPT', 'Importar', '02', '1072.02', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1072.02');

/***INCLUINDO A FUNCAO 1072.03***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1072', 'Tabela IBPT', 'Relatorios', '03', '1072.03', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1072.03');
