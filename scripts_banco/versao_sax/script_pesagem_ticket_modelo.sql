/*** SAX WEB: script_pesagem_ticket_modelo.sql (modelo do ticket da pesagem por empresa, chamado 52517) ***/

/***ACRESCENTANDO OS CAMPOS DO TICKET DA PESAGEM NOS PARAMETROS DA EMPRESA (SAX WEB)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `pesagem_ticket_campos` VARCHAR(500) DEFAULT NULL COMMENT 'Pesagem: campos do ticket do SAX Web na ordem (chaves separadas por virgula), NULL = padrao';

/***ACRESCENTANDO A LOGO DO TICKET DA PESAGEM NOS PARAMETROS DA EMPRESA (SAX WEB)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `pesagem_ticket_logo` ENUM('N','S') NOT NULL DEFAULT 'S' COMMENT 'Pesagem: S = logo da empresa no ticket do SAX Web';

/***ACRESCENTANDO O TITULO DO TICKET DA PESAGEM NOS PARAMETROS DA EMPRESA (SAX WEB)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `pesagem_ticket_titulo` VARCHAR(60) DEFAULT NULL COMMENT 'Pesagem: titulo do ticket do SAX Web, NULL = TICKET DE PESAGEM'
