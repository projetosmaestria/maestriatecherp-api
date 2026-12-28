/*** SAX WEB: script_indices_parametros.sql ***/

/***GRUPOS DE PRODUTOS POR EMPRESA: REMOVE OS REPETIDOS (FICA O DE MENOR ID)***/
/***IGNORAR_FALHA***/
DELETE FROM `banco_principal`.`empresas_grupos` WHERE ID IN (SELECT x.ID FROM (SELECT eg.ID FROM `banco_principal`.`empresas_grupos` eg JOIN `banco_principal`.`empresas_grupos` outra ON outra.EMPRESA_ID = eg.EMPRESA_ID AND outra.GRUPO_ID = eg.GRUPO_ID AND outra.ID < eg.ID) x);

/***CHAVE UNICA DOS GRUPOS DE PRODUTOS POR EMPRESA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresas_grupos` ADD UNIQUE KEY `UNQ_EMPRESA_GRUPO` (`EMPRESA_ID`, `GRUPO_ID`);

/***INDICE POR DATA NOS EVENTOS DE CUSTOS E PRECOS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_xlog`.`log_prod` ADD INDEX `IDX_LOG_PROD_DATA` (`DATA`);
