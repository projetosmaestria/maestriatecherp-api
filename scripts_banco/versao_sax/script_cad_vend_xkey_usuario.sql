/*** SAX WEB: script_cad_vend_xkey_usuario.sql ***/

/***CRIANDO COLUNA XKEY_USUARIO_ID EM CAD_VEND***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`cad_vend` ADD COLUMN `XKEY_USUARIO_ID` INT NULL DEFAULT NULL COMMENT 'Id do usuario da Xkey (saxwebv2 users.id) para o login pelo e-mail e senha da Xkey, NULL = sem vinculo';

/***CRIANDO INDICE UNICO UNQ_CAD_VEND_XKEY_USUARIO EM CAD_VEND***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`cad_vend` ADD UNIQUE KEY `unq_cad_vend_xkey_usuario` (`XKEY_USUARIO_ID`);
