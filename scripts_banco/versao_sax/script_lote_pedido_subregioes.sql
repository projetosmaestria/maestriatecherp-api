/*** SAX WEB: script_lote_pedido_subregioes.sql ***/

/***FILTRO_SUBREGIOES EM LOTES_PED (SUB-REGIOES USADAS PARA FORMAR O LOTE NO SAX WEB)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`lotes_ped` ADD COLUMN `FILTRO_SUBREGIOES` VARCHAR(1000) NULL DEFAULT NULL COMMENT 'Sub-regioes usadas para formar o lote no SAX Web (codigos separados por virgula)';
