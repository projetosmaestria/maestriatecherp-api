/*** SAX WEB: script_catalogos_clientes.sql (envio individual de catalogo e orfaos da lista de clientes dos lotes) ***/

/***REMOVENDO A CHAVE DO LOTE DE CATALOGOS_LISTA_CLIENTES (O ENVIO INDIVIDUAL GRAVA LOTE 0)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`catalogos_lista_clientes` DROP FOREIGN KEY `FK_catalogos_lista_clientes_catalogos_lote`;

/***CAMPO LIG_ID_LOTE DE CATALOGOS_LISTA_CLIENTES ACEITA NULO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`catalogos_lista_clientes` MODIFY `LIG_ID_LOTE` INT(10) NULL DEFAULT '0';

/***CAMPO LIG_ID_CLIENTE DE CATALOGOS_LISTA_CLIENTES ACEITA NULO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`catalogos_lista_clientes` MODIFY `LIG_ID_CLIENTE` INT(10) NULL DEFAULT '0';

/***CAMPO ID_CONTATO DE CATALOGOS_LISTA_CLIENTES ACEITA NULO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`catalogos_lista_clientes` MODIFY `ID_CONTATO` INT(11) NULL DEFAULT '0' COMMENT 'Codigo ID cli_cont';

/***CRIANDO A COPIA CATALOGOS_LISTA_CLIENTES_BKP_ORFAOS***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`catalogos_lista_clientes_bkp_orfaos` LIKE `banco_principal`.`catalogos_lista_clientes`;

/***COPIANDO AS LINHAS DE LOTE, CLIENTE OU CONTATO QUE NAO EXISTE MAIS***/
/***IGNORAR_FALHA***/
INSERT IGNORE INTO `banco_principal`.`catalogos_lista_clientes_bkp_orfaos` SELECT lc.* FROM `banco_principal`.`catalogos_lista_clientes` lc LEFT JOIN `banco_principal`.`catalogos_lote` l ON l.`ID_LOTE` = lc.`LIG_ID_LOTE` LEFT JOIN `banco_publico`.`cad_clie` c ON c.`CODIGO` = lc.`LIG_ID_CLIENTE` LEFT JOIN `banco_publico`.`cli_cont` cc ON cc.`CODIGO` = lc.`ID_CONTATO` WHERE (lc.`LIG_ID_LOTE` IS NOT NULL AND lc.`LIG_ID_LOTE` <> 0 AND l.`ID_LOTE` IS NULL) OR (lc.`LIG_ID_CLIENTE` IS NOT NULL AND lc.`LIG_ID_CLIENTE` <> 0 AND c.`CODIGO` IS NULL) OR (lc.`ID_CONTATO` IS NOT NULL AND lc.`ID_CONTATO` <> 0 AND cc.`CODIGO` IS NULL);

/***LINHAS DE LOTE QUE NAO EXISTE MAIS FICAM SEM LOTE (NULL)***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`catalogos_lista_clientes` lc LEFT JOIN `banco_principal`.`catalogos_lote` l ON l.`ID_LOTE` = lc.`LIG_ID_LOTE` SET lc.`LIG_ID_LOTE` = NULL WHERE lc.`LIG_ID_LOTE` IS NOT NULL AND lc.`LIG_ID_LOTE` <> 0 AND l.`ID_LOTE` IS NULL;

/***LINHAS DE CLIENTE QUE NAO EXISTE MAIS FICAM SEM CLIENTE (NULL)***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`catalogos_lista_clientes` lc LEFT JOIN `banco_publico`.`cad_clie` c ON c.`CODIGO` = lc.`LIG_ID_CLIENTE` SET lc.`LIG_ID_CLIENTE` = NULL WHERE lc.`LIG_ID_CLIENTE` IS NOT NULL AND lc.`LIG_ID_CLIENTE` <> 0 AND c.`CODIGO` IS NULL;

/***LINHAS DE CONTATO QUE NAO EXISTE MAIS FICAM SEM CONTATO (NULL)***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`catalogos_lista_clientes` lc LEFT JOIN `banco_publico`.`cli_cont` cc ON cc.`CODIGO` = lc.`ID_CONTATO` SET lc.`ID_CONTATO` = NULL WHERE lc.`ID_CONTATO` IS NOT NULL AND lc.`ID_CONTATO` <> 0 AND cc.`CODIGO` IS NULL;
