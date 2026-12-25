/*** SAX WEB: script_contador_pendencias.sql ***/

/***CRIANDO TABELA CONTADOR_PENDENCIA***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`contador_pendencia` (
  `ID` INT(10) NOT NULL AUTO_INCREMENT,
  `FILIAL` INT(10) NOT NULL COMMENT 'empresas.FILIAL',
  `TITULO` VARCHAR(120) NOT NULL,
  `PRAZO` DATE NULL DEFAULT NULL COMMENT 'Nulo = sem prazo',
  `LADO` ENUM('EMPRESA','CONTADOR') NOT NULL COMMENT 'Quem pediu',
  `SITUACAO` ENUM('ABERTA','RESPONDIDA','CONCLUIDA','CANCELADA') NOT NULL DEFAULT 'ABERTA' COMMENT 'ABERTA aguarda o outro lado e RESPONDIDA aguarda quem pediu',
  `MOTIVO` VARCHAR(255) NULL DEFAULT NULL COMMENT 'Motivo do cancelamento',
  `ID_USUARIO` INT(10) NULL DEFAULT NULL COMMENT 'Quem abriu (cad_vend.CODIGO)',
  `DATA_INCLUSAO` DATETIME NOT NULL,
  `DATA_MOVIMENTO` DATETIME NOT NULL COMMENT 'Ultima mensagem ou mudanca de situacao',
  PRIMARY KEY (`ID`),
  KEY `IDX_CONTADOR_PENDENCIA_SITUACAO` (`FILIAL`, `SITUACAO`),
  KEY `IDX_CONTADOR_PENDENCIA_PRAZO` (`PRAZO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SAX Web: pendencias entre a empresa e o contador';

/***CRIANDO TABELA CONTADOR_PENDENCIA_MENSAGEM***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`contador_pendencia_mensagem` (
  `ID` INT(10) NOT NULL AUTO_INCREMENT,
  `PENDENCIA_ID` INT(10) NOT NULL,
  `LADO` ENUM('EMPRESA','CONTADOR') NOT NULL COMMENT 'Quem escreveu',
  `TEXTO` VARCHAR(2000) NULL DEFAULT NULL COMMENT 'Nulo = so arquivos',
  `ID_USUARIO` INT(10) NULL DEFAULT NULL COMMENT 'cad_vend.CODIGO',
  `DATA_INCLUSAO` DATETIME NOT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_CONTADOR_PENDENCIA_MENSAGEM` (`PENDENCIA_ID`),
  CONSTRAINT `FK_CONTADOR_PENDENCIA_MENSAGEM` FOREIGN KEY (`PENDENCIA_ID`) REFERENCES `banco_principal`.`contador_pendencia` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SAX Web: conversa das pendencias com o contador';

/***ADICIONANDO CAMPO MENSAGEM_ID EM CONTADOR_ARQUIVO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`contador_arquivo` ADD COLUMN `MENSAGEM_ID` INT(10) NULL DEFAULT NULL COMMENT 'contador_pendencia_mensagem.ID';

/***ADICIONANDO INDICE MENSAGEM_ID***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`contador_arquivo` ADD INDEX `IDX_CONTADOR_ARQUIVO_MENSAGEM` (`MENSAGEM_ID`);

/***ADICIONANDO CHAVE MENSAGEM_ID***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`contador_arquivo` ADD CONSTRAINT `FK_CONTADOR_ARQUIVO_MENSAGEM` FOREIGN KEY (`MENSAGEM_ID`) REFERENCES `banco_principal`.`contador_pendencia_mensagem` (`ID`) ON DELETE CASCADE;

/***AJUSTANDO ITEM_CODIGO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`permissoes_funcoes` MODIFY `ITEM_CODIGO` varchar(4) NOT NULL DEFAULT '0';

/***INCLUINDO A PERMISSAO 1077***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1077 - Pendencias e documentos'), '1077', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `banco_principal`.`permissoes_item` i WHERE i.opcao = '383' AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1077') LIMIT 1;

/***INCLUINDO A FUNCAO 1077.01***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1077', 'Pendencias e documentos', 'Consultar', '01', '1077.01', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1077.01');

/***INCLUINDO A FUNCAO 1077.02***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1077', 'Pendencias e documentos', 'Abrir e responder pendencias', '02', '1077.02', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1077.02');

/***INCLUINDO A FUNCAO 1077.03***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1077', 'Pendencias e documentos', 'Excluir ou cancelar pendencias', '03', '1077.03', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1077.03');

/***INCLUINDO A PERMISSAO NOS GRUPOS DO CONTADOR***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_grupo_usuario` (GRUPO_USUARIO_ID, OPCOES) SELECT g.ID, f.ITEM_IDX FROM `banco_principal`.`grupo_usuario` g JOIN `banco_principal`.`permissoes_funcoes` f ON f.ITEM_IDX IN ('1077.01', '1077.02') WHERE LOWER(TRIM(g.DESCRICAO)) IN ('contador (consulta)', 'contador (fiscal)') AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_grupo_usuario` p WHERE p.GRUPO_USUARIO_ID = g.ID AND p.OPCOES = f.ITEM_IDX);
