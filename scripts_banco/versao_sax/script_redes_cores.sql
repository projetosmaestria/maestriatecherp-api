/*** SAX WEB: script_redes_cores.sql ***/

/***ADICIONANDO CAMPO COR_FUNDO EM REDES_GRUPOS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`redes_grupos` ADD COLUMN `COR_FUNDO` VARCHAR(7) DEFAULT NULL COMMENT 'Cor de fundo da marca (#RRGGBB) na planilha de carregamento, vazio = #BFBFBF';

/***ADICIONANDO CAMPO COR_TEXTO EM REDES_GRUPOS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`redes_grupos` ADD COLUMN `COR_TEXTO` VARCHAR(7) DEFAULT NULL COMMENT 'Cor da letra da marca (#RRGGBB) na planilha de carregamento, vazio = #000000' AFTER `COR_FUNDO`;
