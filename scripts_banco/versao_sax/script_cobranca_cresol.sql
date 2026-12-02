/*** SAX WEB: script_cobranca_cresol.sql ***/

/***COLUNA USUARIO_API_CIFRADO EM COBRANCA_CONVENIO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_financeiro`.`cobranca_convenio` ADD COLUMN `USUARIO_API_CIFRADO` TEXT COMMENT 'Usuario do cooperado na API do banco (cifrado, Cresol)';

/***COLUNA SENHA_API_CIFRADA EM COBRANCA_CONVENIO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_financeiro`.`cobranca_convenio` ADD COLUMN `SENHA_API_CIFRADA` TEXT COMMENT 'Senha do cooperado na API do banco (cifrada, Cresol)';

/***COLUNA ID_BANCO EM COBRANCA_TITULO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_financeiro`.`cobranca_titulo` ADD COLUMN `ID_BANCO` VARCHAR(40) NOT NULL DEFAULT '' COMMENT 'Identificacao do boleto no banco (Cresol - id do titulo na API)';

/***INDICE IX_COBRANCA_TITULO_ID_BANCO EM COBRANCA_TITULO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_financeiro`.`cobranca_titulo` ADD KEY `IX_COBRANCA_TITULO_ID_BANCO` (`CONVENIO_ID`, `ID_BANCO`);
