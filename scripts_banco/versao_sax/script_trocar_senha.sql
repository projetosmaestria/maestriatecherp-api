/*** SAX WEB: script_trocar_senha.sql ***/

/***TROCAR_SENHA EM CAD_VEND (S = TROCAR A SENHA NO PROXIMO ACESSO)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`cad_vend` ADD COLUMN `TROCAR_SENHA` CHAR(1) NOT NULL DEFAULT 'N' COMMENT 'S = trocar a senha no proximo acesso (definida pelo supervisor no SAX Web)';
