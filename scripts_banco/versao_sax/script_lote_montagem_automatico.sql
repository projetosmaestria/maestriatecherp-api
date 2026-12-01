/*** SAX WEB: script_lote_montagem_automatico.sql (lote de montagem gerado por rotina) ***/

/***ADICIONANDO CAMPO AUTOMATICO EM CAD_LOTE (LOTE DE MONTAGEM GERADO POR ROTINA, NULO = TELA)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`cad_lote` ADD COLUMN `AUTOMATICO` CHAR(1) NULL DEFAULT NULL COMMENT 'Lote gerado por rotina (letra da rotina), nulo = tela';
