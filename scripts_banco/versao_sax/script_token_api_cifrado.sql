/*** SAX WEB: script_token_api_cifrado.sql ***/

/***ADICIONANDO CAMPO TOKEN_CIFRADO EM PARAMETRO_API_SAX***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`parametro_api_sax` ADD COLUMN `TOKEN_CIFRADO` VARCHAR(255) NULL DEFAULT NULL COMMENT 'Token de integracao cifrado pela API (para o supervisor ver de novo)';
