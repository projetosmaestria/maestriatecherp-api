/*** SAX WEB: script_exportacao_cordilheira.sql ***/

/***CRIANDO COLUNA QTD_LANCAMENTOS EM CONTABIL_LOTE_EXPORTACAO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`contabil_lote_exportacao` ADD COLUMN `QTD_LANCAMENTOS` INT(11) NULL DEFAULT NULL COMMENT 'SAX Web: lancamentos no arquivo, nulo = gerado no desktop';

/***CRIANDO COLUNA VALOR_TOTAL EM CONTABIL_LOTE_EXPORTACAO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`contabil_lote_exportacao` ADD COLUMN `VALOR_TOTAL` DECIMAL(15,2) NULL DEFAULT NULL COMMENT 'SAX Web: total do arquivo';

/***CRIANDO COLUNA DATA_ENCERRAMENTO EM CONTABIL_LOTE_EXPORTACAO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`contabil_lote_exportacao` ADD COLUMN `DATA_ENCERRAMENTO` DATETIME NULL DEFAULT NULL COMMENT 'SAX Web: quando o lote foi encerrado';

/***CRIANDO COLUNA USUARIO_ENCERRAMENTO EM CONTABIL_LOTE_EXPORTACAO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`contabil_lote_exportacao` ADD COLUMN `USUARIO_ENCERRAMENTO` INT(11) NULL DEFAULT NULL COMMENT 'SAX Web: quem encerrou (cad_vend.CODIGO)';

/***CRIANDO COLUNA CORDILHEIRA_SIGLA EM EMPRESA_PARAMETROS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `cordilheira_sigla` VARCHAR(10) NULL DEFAULT NULL COMMENT 'Contabil: sigla da empresa no nome do arquivo do Cordilheira';

/***CRIANDO COLUNA CORDILHEIRA_DIA_NO_NOME EM EMPRESA_PARAMETROS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `cordilheira_dia_no_nome` ENUM('N','S') NOT NULL DEFAULT 'N' COMMENT 'Contabil: dia e mes no nome do arquivo do Cordilheira';

/***CRIANDO TABELA CONTABIL_LOTE_EXPORTACAO_ENVIO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`contabil_lote_exportacao_envio` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `ID_LOTE` INT(11) NOT NULL COMMENT 'contabil_lote_exportacao.ID_LOTE',
  `ID_MVTO` INT(11) NOT NULL COMMENT 'contabil_lote_mvto.ID_MVTO enviado no arquivo',
  `ID_LOTE_CONTABIL` INT(11) NOT NULL COMMENT 'contabil_lote.ID_LOTE do lancamento',
  `VALOR` DECIMAL(10,2) NOT NULL DEFAULT 0.00 COMMENT 'Valor enviado',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_CONTABIL_LOTE_EXPORTACAO_ENVIO` (`ID_LOTE`, `ID_MVTO`),
  KEY `IDX_CONTABIL_LOTE_EXPORTACAO_ENVIO_MVTO` (`ID_MVTO`),
  KEY `IDX_CONTABIL_LOTE_EXPORTACAO_ENVIO_CONTABIL` (`ID_LOTE_CONTABIL`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Exportacao contabil (Cordilheira): lancamentos enviados em cada lote';

/***CRIANDO TABELA CONTABIL_LOTE_EXPORTACAO_ARQUIVO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`contabil_lote_exportacao_arquivo` (
  `ID_LOTE` INT(11) NOT NULL COMMENT 'contabil_lote_exportacao.ID_LOTE',
  `DATA_GERACAO` DATETIME NOT NULL COMMENT 'Igual a do lote, diferente = lote refeito no desktop depois',
  `CONTEUDO` MEDIUMBLOB NOT NULL COMMENT 'Arquivo gerado, compactado com gzip',
  PRIMARY KEY (`ID_LOTE`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Exportacao contabil (Cordilheira): arquivo gerado no SAX Web';

/***CRIANDO INDICE IDX_CONTABIL_LOTE_MVTO_EXPORTACAO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`contabil_lote_mvto` ADD KEY `IDX_CONTABIL_LOTE_MVTO_EXPORTACAO` (`LOTE_EXPORTACAO`);

/***CRIANDO INDICE IDX_CONTABIL_LOTE_FILIAL_DATA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`contabil_lote` ADD KEY `IDX_CONTABIL_LOTE_FILIAL_DATA` (`FILIAL`, `DATA_LANCAMENTO`);

/***CRIANDO INDICE IDX_CONTABIL_LOTE_EXPORTACAO_FILIAL***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`contabil_lote_exportacao` ADD KEY `IDX_CONTABIL_LOTE_EXPORTACAO_FILIAL` (`LIG_ID_FILIAL`, `DATA_INICIAL`);

/***INCLUINDO A PERMISSAO 1070***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1070 - Exportacao contabil (Cordilheira)'), '1070', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `banco_principal`.`permissoes_item` i WHERE i.opcao = '164' AND i.modulo_id = 2 AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1070') LIMIT 1;

/***INCLUINDO A FUNCAO 1070.01***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1070', 'Exportacao contabil (Cordilheira)', 'Consultar', '01', '1070.01', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1070.01');

/***INCLUINDO A FUNCAO 1070.02***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1070', 'Exportacao contabil (Cordilheira)', 'Gerar', '02', '1070.02', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1070.02');

/***INCLUINDO A FUNCAO 1070.03***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1070', 'Exportacao contabil (Cordilheira)', 'Excluir', '03', '1070.03', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1070.03');

/***INCLUINDO A FUNCAO 1070.04***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1070', 'Exportacao contabil (Cordilheira)', 'Encerrar', '04', '1070.04', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1070.04');

/***INCLUINDO A FUNCAO 1070.05***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1070', 'Exportacao contabil (Cordilheira)', 'Reabrir', '05', '1070.05', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1070.05');

/***INCLUINDO A FUNCAO 1070.06***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1070', 'Exportacao contabil (Cordilheira)', 'Relatorios', '06', '1070.06', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1070.06');
