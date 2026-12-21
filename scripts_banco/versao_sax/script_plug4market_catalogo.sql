/*** SAX WEB: script_plug4market_catalogo.sql ***/

/***SKU COM 100 CARACTERES EM GRADE_PLUG4MARKET_ANUNCIO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`grade_plug4market_anuncio` MODIFY `PLUG4MARKET_ID` VARCHAR(100) NULL DEFAULT NULL;

/***RETIRANDO CHAVE ESTRANGEIRA ERRADA DE GRADE_PLUG4MARKET_ANUNCIO (APONTAVA PARA CAD_PROD)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`grade_plug4market_anuncio` DROP FOREIGN KEY `grade_plug_anuncio_grade`;

/***GRADE_ID DE GRADE_PLUG4MARKET_ANUNCIO ACEITA NULO (ORFAOS)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`grade_plug4market_anuncio` MODIFY `GRADE_ID` INT(10) NULL DEFAULT '0';

/***GRADE_ID INEXISTENTE VIRA NULO EM GRADE_PLUG4MARKET_ANUNCIO***/
/***IGNORAR_FALHA***/
UPDATE `banco_publico`.`grade_plug4market_anuncio` a LEFT JOIN `banco_publico`.`grades` o ON o.CODIGO = a.GRADE_ID SET a.GRADE_ID = NULL WHERE IFNULL(a.GRADE_ID, 0) <> 0 AND o.CODIGO IS NULL;

/***SKU COM 100 CARACTERES EM PADRONIZADO_PLUG4MARKET_ANUNCIO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`padronizado_plug4market_anuncio` MODIFY `PLUG4MARKET_ID` VARCHAR(100) NULL DEFAULT NULL;

/***RETIRANDO CHAVE ESTRANGEIRA ERRADA DE PADRONIZADO_PLUG4MARKET_ANUNCIO (APONTAVA PARA CAD_PROD)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`padronizado_plug4market_anuncio` DROP FOREIGN KEY `padronizado_plug_anuncio_padronizado`;

/***PADRONIZADO_ID DE PADRONIZADO_PLUG4MARKET_ANUNCIO ACEITA NULO (ORFAOS)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`padronizado_plug4market_anuncio` MODIFY `PADRONIZADO_ID` INT(10) NULL DEFAULT '0';

/***PADRONIZADO_ID INEXISTENTE VIRA NULO EM PADRONIZADO_PLUG4MARKET_ANUNCIO***/
/***IGNORAR_FALHA***/
UPDATE `banco_publico`.`padronizado_plug4market_anuncio` a LEFT JOIN `banco_publico`.`cad_padr` o ON o.CODIGO = a.PADRONIZADO_ID SET a.PADRONIZADO_ID = NULL WHERE IFNULL(a.PADRONIZADO_ID, 0) <> 0 AND o.CODIGO IS NULL;

/***APAGANDO REPETIDOS DE PRODUTO_PLUG4MARKET_CANAIS (FICA O DE MENOR ID)***/
/***IGNORAR_FALHA***/
DELETE FROM `banco_publico`.`produto_plug4market_canais` WHERE ID IN (SELECT ID FROM (SELECT a.ID FROM `banco_publico`.`produto_plug4market_canais` a JOIN `banco_publico`.`produto_plug4market_canais` b ON a.ANUNCIO_ID <=> b.ANUNCIO_ID AND a.CANAL_VENDA_ID <=> b.CANAL_VENDA_ID AND b.ID < a.ID) r);

/***CRIANDO CHAVE UNICA EM PRODUTO_PLUG4MARKET_CANAIS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`produto_plug4market_canais` ADD UNIQUE KEY `UNQ_PRODUTO_P4M_CANAIS` (`ANUNCIO_ID`, `CANAL_VENDA_ID`);

/***APAGANDO REPETIDOS DE GRADE_PLUG4MARKET_CANAIS (FICA O DE MENOR ID)***/
/***IGNORAR_FALHA***/
DELETE FROM `banco_publico`.`grade_plug4market_canais` WHERE ID IN (SELECT ID FROM (SELECT a.ID FROM `banco_publico`.`grade_plug4market_canais` a JOIN `banco_publico`.`grade_plug4market_canais` b ON a.ANUNCIO_ID <=> b.ANUNCIO_ID AND a.CANAL_VENDA_ID <=> b.CANAL_VENDA_ID AND b.ID < a.ID) r);

/***CRIANDO CHAVE UNICA EM GRADE_PLUG4MARKET_CANAIS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`grade_plug4market_canais` ADD UNIQUE KEY `UNQ_GRADE_P4M_CANAIS` (`ANUNCIO_ID`, `CANAL_VENDA_ID`);

/***APAGANDO REPETIDOS DE PADRONIZADO_PLUG4MARKET_CANAIS (FICA O DE MENOR ID)***/
/***IGNORAR_FALHA***/
DELETE FROM `banco_publico`.`padronizado_plug4market_canais` WHERE ID IN (SELECT ID FROM (SELECT a.ID FROM `banco_publico`.`padronizado_plug4market_canais` a JOIN `banco_publico`.`padronizado_plug4market_canais` b ON a.ANUNCIO_ID <=> b.ANUNCIO_ID AND a.CANAL_VENDA_ID <=> b.CANAL_VENDA_ID AND b.ID < a.ID) r);

/***CRIANDO CHAVE UNICA EM PADRONIZADO_PLUG4MARKET_CANAIS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`padronizado_plug4market_canais` ADD UNIQUE KEY `UNQ_PADRONIZADO_P4M_CANAIS` (`ANUNCIO_ID`, `CANAL_VENDA_ID`);

/***APAGANDO REPETIDOS DE GRUPO_PLUG4MARKET_FILIAL (FICA O DE MENOR ID)***/
/***IGNORAR_FALHA***/
DELETE FROM `banco_publico`.`grupo_plug4market_filial` WHERE ID IN (SELECT ID FROM (SELECT a.ID FROM `banco_publico`.`grupo_plug4market_filial` a JOIN `banco_publico`.`grupo_plug4market_filial` b ON a.GRUPO_ID <=> b.GRUPO_ID AND a.EMPRESA_ID <=> b.EMPRESA_ID AND b.ID < a.ID) r);

/***CRIANDO CHAVE UNICA EM GRUPO_PLUG4MARKET_FILIAL***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`grupo_plug4market_filial` ADD UNIQUE KEY `UNQ_GRUPO_P4M_FILIAL` (`GRUPO_ID`, `EMPRESA_ID`);

/***APAGANDO REPETIDOS DE SUBGRUPO_PLUG4MARKET_FILIAL (FICA O DE MENOR ID)***/
/***IGNORAR_FALHA***/
DELETE FROM `banco_publico`.`subgrupo_plug4market_filial` WHERE ID IN (SELECT ID FROM (SELECT a.ID FROM `banco_publico`.`subgrupo_plug4market_filial` a JOIN `banco_publico`.`subgrupo_plug4market_filial` b ON a.SUBGRUPO_ID <=> b.SUBGRUPO_ID AND a.EMPRESA_ID <=> b.EMPRESA_ID AND b.ID < a.ID) r);

/***CRIANDO CHAVE UNICA EM SUBGRUPO_PLUG4MARKET_FILIAL***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`subgrupo_plug4market_filial` ADD UNIQUE KEY `UNQ_SUBGRUPO_P4M_FILIAL` (`SUBGRUPO_ID`, `EMPRESA_ID`);

/***ITEM DE ITEM_CARACTE_GRADE_PLUG4MARKET ACEITA NULO (ORFAOS)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`item_caracte_grade_plug4market` MODIFY `ITEM` INT(5) NULL DEFAULT '0';

/***VALOR INEXISTENTE VIRA NULO EM ITEM_CARACTE_GRADE_PLUG4MARKET***/
/***IGNORAR_FALHA***/
UPDATE `banco_publico`.`item_caracte_grade_plug4market` c LEFT JOIN `banco_publico`.`itens_carac` i ON i.CARAC = c.CARACTERISTICA_ID AND i.ITEM = c.ITEM SET c.ITEM = NULL WHERE c.ITEM IS NOT NULL AND i.ITEM IS NULL;

/***APAGANDO REPETIDOS DE ITEM_CARACTE_GRADE_PLUG4MARKET (FICA O DE MENOR ID)***/
/***IGNORAR_FALHA***/
DELETE FROM `banco_publico`.`item_caracte_grade_plug4market` WHERE ID IN (SELECT ID FROM (SELECT a.ID FROM `banco_publico`.`item_caracte_grade_plug4market` a JOIN `banco_publico`.`item_caracte_grade_plug4market` b ON a.CARACTERISTICA_ID <=> b.CARACTERISTICA_ID AND a.ITEM <=> b.ITEM AND a.EMPRESA_ID <=> b.EMPRESA_ID AND b.ID < a.ID) r);

/***CRIANDO CHAVE UNICA EM ITEM_CARACTE_GRADE_PLUG4MARKET***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`item_caracte_grade_plug4market` ADD UNIQUE KEY `UNQ_ITEM_CARACTE_GRADE_P4M` (`CARACTERISTICA_ID`, `ITEM`, `EMPRESA_ID`);

/***APAGANDO CATEGORIAS REPETIDAS DE CATEGORIA_GRUPO_P4M_IDS (FICA A DE MENOR ID)***/
/***IGNORAR_FALHA***/
DELETE FROM `banco_publico`.`categoria_grupo_p4m_ids` WHERE ID IN (SELECT ID FROM (SELECT a.ID FROM `banco_publico`.`categoria_grupo_p4m_ids` a JOIN `banco_publico`.`categoria_grupo_p4m_ids` b ON a.GRUPO_ID = b.GRUPO_ID AND a.EMPRESA_ID = b.EMPRESA_ID AND a.PLUG4MARKET_ALTERNATIVE_ID = b.PLUG4MARKET_ALTERNATIVE_ID AND b.ID < a.ID) r);

/***APAGANDO CATEGORIAS REPETIDAS DE CATEGORIA_SUBGRUPO_P4M_IDS (FICA A DE MENOR ID)***/
/***IGNORAR_FALHA***/
DELETE FROM `banco_publico`.`categoria_subgrupo_p4m_ids` WHERE ID IN (SELECT ID FROM (SELECT a.ID FROM `banco_publico`.`categoria_subgrupo_p4m_ids` a JOIN `banco_publico`.`categoria_subgrupo_p4m_ids` b ON a.SUBGRUPO_ID = b.SUBGRUPO_ID AND a.EMPRESA_ID = b.EMPRESA_ID AND a.PLUG4MARKET_ALTERNATIVE_ID = b.PLUG4MARKET_ALTERNATIVE_ID AND b.ID < a.ID) r);

/***APAGANDO LINHAS REPETIDAS DO CACHE CATEGORIA_PERSONALIZADA_P4M (FICA A DE MENOR ID)***/
/***IGNORAR_FALHA***/
DELETE FROM `banco_principal`.`categoria_personalizada_p4m` WHERE ID IN (SELECT ID FROM (SELECT a.ID FROM `banco_principal`.`categoria_personalizada_p4m` a JOIN `banco_principal`.`categoria_personalizada_p4m` b ON a.EMPRESA_ID = b.EMPRESA_ID AND a.P4M_id = b.P4M_id AND b.ID < a.ID) r);

/***CRIANDO INDICE POR EMPRESA EM CATEGORIA_PERSONALIZADA_P4M***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`categoria_personalizada_p4m` ADD INDEX `IDX_CATEGORIA_P4M_EMPRESA` (`EMPRESA_ID`);
