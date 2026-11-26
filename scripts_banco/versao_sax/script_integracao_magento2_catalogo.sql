/*** SAX WEB: script_integracao_magento2.sql (secao 9: etapa 6 - catalogo da loja pelo SAX Web) ***/

/***ADICIONANDO CAMPO CONJUNTO_ATRIBUTOS_ID EM INTEGRACAO_MAGENTO2***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_magento2` ADD COLUMN `CONJUNTO_ATRIBUTOS_ID` INT(10) DEFAULT NULL COMMENT 'SAX Web: conjunto de atributos (attribute_set_id) dos produtos criados na loja. NULL = nao cria produto novo';

/***ADICIONANDO CAMPO CATEGORIA_RAIZ_ID EM INTEGRACAO_MAGENTO2***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_magento2` ADD COLUMN `CATEGORIA_RAIZ_ID` INT(10) DEFAULT NULL COMMENT 'SAX Web: categoria da loja onde ficam os grupos do SAX. NULL = 2 (Default Category)';

/***ADICIONANDO CAMPO ENVIAR_FOTOS EM INTEGRACAO_MAGENTO2***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_magento2` ADD COLUMN `ENVIAR_FOTOS` CHAR(1) DEFAULT NULL COMMENT 'SAX Web: S = envia as fotos dos produtos (so as novas ou alteradas). NULL = S';

/***ADICIONANDO CAMPO ATRIBUTO_MARCA EM INTEGRACAO_MAGENTO2***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_magento2` ADD COLUMN `ATRIBUTO_MARCA` VARCHAR(60) DEFAULT NULL COMMENT 'SAX Web: codigo do atributo da marca na loja. NULL = manufacturer';

/***ADICIONANDO CAMPO ATRIBUTO_LARGURA EM INTEGRACAO_MAGENTO2***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_magento2` ADD COLUMN `ATRIBUTO_LARGURA` VARCHAR(60) DEFAULT NULL COMMENT 'SAX Web: codigo do atributo da largura na loja (vazio = nao envia). NULL = correios_width';

/***ADICIONANDO CAMPO ATRIBUTO_ALTURA EM INTEGRACAO_MAGENTO2***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_magento2` ADD COLUMN `ATRIBUTO_ALTURA` VARCHAR(60) DEFAULT NULL COMMENT 'SAX Web: codigo do atributo da altura na loja (vazio = nao envia). NULL = correios_height';

/***ADICIONANDO CAMPO ATRIBUTO_COMPRIMENTO EM INTEGRACAO_MAGENTO2***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_magento2` ADD COLUMN `ATRIBUTO_COMPRIMENTO` VARCHAR(60) DEFAULT NULL COMMENT 'SAX Web: codigo do atributo do comprimento na loja (vazio = nao envia). NULL = correios_depth';

/***ADICIONANDO CAMPO ATRIBUTO_CODIGO_BARRAS EM INTEGRACAO_MAGENTO2***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_magento2` ADD COLUMN `ATRIBUTO_CODIGO_BARRAS` VARCHAR(60) DEFAULT NULL COMMENT 'SAX Web: codigo do atributo do codigo de barras (Num. do fabricante) na loja (vazio = nao envia). NULL = codigo_de_barras';

/***CRIANDO TABELA INTEGRACAO_MAGENTO2_ATRIBUTO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`integracao_magento2_atributo` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL,
  `CARACTERISTICA_ID` int(10) NOT NULL COMMENT 'carac_grade.CODIGO',
  `ATRIBUTO` varchar(60) NOT NULL COMMENT 'Codigo do atributo (lista suspensa, escopo global) na loja',
  `USUARIO_ID` int(10) DEFAULT NULL,
  `DATA_ALTERACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_MAGENTO2_ATRIBUTO_CARAC` (`EMPRESA_ID`, `CARACTERISTICA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Magento 2: caracteristica da grade x atributo configuravel da loja (SAX Web)';

/***CRIANDO TABELA MAGENTO2_VINCULO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`magento2_vinculo` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL,
  `OBJETO` varchar(20) NOT NULL COMMENT 'MARCA (cad_pmar.CODIGO), GRUPO (cad_pgru.CODIGO) ou SUBGRUPO (subgrupos.ID)',
  `REGISTRO_ID` int(10) NOT NULL,
  `MAGENTO2_ID` varchar(50) NOT NULL COMMENT 'Opcao do atributo da marca ou id da categoria na loja',
  `DATA_ALTERACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_MAGENTO2_VINCULO` (`EMPRESA_ID`, `OBJETO`, `REGISTRO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Magento 2: codigos de marca e categorias na loja por empresa (SAX Web)';

/***CRIANDO TABELA MAGENTO2_FOTO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`magento2_foto` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL,
  `SKU` varchar(64) NOT NULL COMMENT 'SKU da loja que recebeu a foto (produto, variacao ou grade)',
  `FOTO_ID` int(11) NOT NULL COMMENT 'fotos_prod.CODIGO',
  `ENTRY_ID` int(11) NOT NULL COMMENT 'Id da foto na galeria do produto na loja',
  `HASH` char(40) NOT NULL COMMENT 'SHA-1 do conteudo enviado',
  `POSICAO` int(5) NOT NULL DEFAULT '0',
  `DATA_ENVIO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_MAGENTO2_FOTO` (`EMPRESA_ID`, `SKU`, `FOTO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Magento 2: fotos do SAX ja enviadas a loja (SAX Web)';
