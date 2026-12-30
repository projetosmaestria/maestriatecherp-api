/*** SAX WEB: script_regra_icms_credito_presumido.sql ***/

/***ADICIONANDO CAMPO CODIGO_CREDITO_PRESUMIDO EM REGRAS_ICMS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`regras_icms` ADD COLUMN `CODIGO_CREDITO_PRESUMIDO` VARCHAR(10) DEFAULT NULL COMMENT 'Codigo do beneficio fiscal da UF (cCredPresumido da NF-e)';

/***ADICIONANDO CAMPO PERCENTUAL_CREDITO_PRESUMIDO EM REGRAS_ICMS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`regras_icms` ADD COLUMN `PERCENTUAL_CREDITO_PRESUMIDO` DECIMAL(5,2) DEFAULT NULL COMMENT 'Percentual do credito presumido';
