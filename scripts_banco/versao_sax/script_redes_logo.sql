/*** SAX WEB: script_redes_logo.sql ***/

/***ADICIONANDO CAMPO LOGO EM REDES_GRUPOS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`redes_grupos` ADD COLUMN `LOGO` MEDIUMBLOB NULL COMMENT 'Logo / imagem da rede (JPG, PNG, WebP ou GIF, ate 1 MB), gravada pelo SAX Web';

/***ADICIONANDO CAMPO LOGO_TIPO EM REDES_GRUPOS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`redes_grupos` ADD COLUMN `LOGO_TIPO` VARCHAR(20) NULL COMMENT 'Tipo da imagem da logo (mime)';

/***ADICIONANDO CAMPO LOGO_ALTERADA_EM EM REDES_GRUPOS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`redes_grupos` ADD COLUMN `LOGO_ALTERADA_EM` DATETIME NULL COMMENT 'Data e hora da ultima alteracao da logo (versao para o cache)';
