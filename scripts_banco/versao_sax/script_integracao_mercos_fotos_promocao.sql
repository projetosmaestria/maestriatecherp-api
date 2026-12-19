/*** SAX WEB: script_integracao_mercos_fotos_promocao.sql ***/

/***CRIANDO TABELA MERCOS_FOTO (FOTOS JA ENVIADAS A MERCOS PELO SAX WEB)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`mercos_foto` (`ID` int(10) NOT NULL AUTO_INCREMENT, `EMPRESA_ID` int(10) NOT NULL COMMENT 'Empresa (FILIAL) da integracao', `PRODUTO_MERCOS_ID` varchar(20) NOT NULL COMMENT 'Codigo do produto na Mercos (produto_mercos_ids.MERCOS_ID)', `FOTO_ID` int(11) NOT NULL COMMENT 'fotos_prod.CODIGO', `HASH` char(40) NOT NULL COMMENT 'SHA-1 do conteudo enviado', `ORDEM` int(5) NOT NULL DEFAULT '0', `MERCOS_IMAGEM_ID` bigint(20) DEFAULT NULL COMMENT 'Id da imagem na Mercos, quando a resposta informa', `DATA_ENVIO` datetime DEFAULT NULL, PRIMARY KEY (`ID`), UNIQUE KEY `UNQ_MERCOS_FOTO` (`EMPRESA_ID`, `PRODUTO_MERCOS_ID`, `FOTO_ID`)) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Mercos: fotos do SAX ja enviadas a Mercos (SAX Web)';

/***ADICIONANDO CAMPO EMPRESA_ID EM PROMOCAO_PRODUTO_MERCOS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`promocao_produto_mercos` ADD COLUMN `EMPRESA_ID` INT(10) DEFAULT NULL COMMENT 'SAX Web: empresa (FILIAL) da integracao. NULL = gravada pelo desktop';

/***ADICIONANDO CAMPO PRODUTO_MERCOS_ID EM PROMOCAO_PRODUTO_MERCOS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`promocao_produto_mercos` ADD COLUMN `PRODUTO_MERCOS_ID` VARCHAR(20) DEFAULT NULL COMMENT 'SAX Web: codigo do produto (unidade) na Mercos. NULL = gravada pelo desktop';

/***CRIANDO INDICE IDX_PROMOCAO_MERCOS_WEB EM PROMOCAO_PRODUTO_MERCOS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`promocao_produto_mercos` ADD INDEX `IDX_PROMOCAO_MERCOS_WEB` (`PRODUTO_ID`, `TABELA_PRECO_ID`, `EMPRESA_ID`, `PRODUTO_MERCOS_ID`);
