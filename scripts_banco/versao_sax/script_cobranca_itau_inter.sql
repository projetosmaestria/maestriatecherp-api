/*** SAX WEB: script_cobranca_itau_inter.sql ***/

/***COLUNA CLIENT_SECRET_CIFRADO EM COBRANCA_CONVENIO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_financeiro`.`cobranca_convenio` ADD COLUMN `CLIENT_SECRET_CIFRADO` TEXT COMMENT 'client_secret do aplicativo no portal do banco (cifrado, Itau e Inter)';

/***COLUNA CERTIFICADO_CHAVE_CIFRADA EM COBRANCA_CONVENIO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_financeiro`.`cobranca_convenio` ADD COLUMN `CERTIFICADO_CHAVE_CIFRADA` TEXT COMMENT 'Chave privada do certificado crt + key (cifrada, Itau e Inter)';

/***COLUNA CHAVE_PIX EM COBRANCA_CONVENIO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_financeiro`.`cobranca_convenio` ADD COLUMN `CHAVE_PIX` VARCHAR(77) NOT NULL DEFAULT '' COMMENT 'Chave Pix do beneficiario para o QR Code do boleto (Itau)';
