/*** SAX WEB: script_ressarcimento_st_sped.sql ***/

/***ADICIONANDO CAMPO SPED_AJUSTE_RESSARC_ST EM EMPRESA_PARAMETROS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `sped_ajuste_ressarc_st` CHAR(8) NOT NULL DEFAULT '' COMMENT 'SPED Fiscal: codigo do ajuste (E111) do ressarcimento de ICMS ST no PR e em SC, vazio = sem parametro';
