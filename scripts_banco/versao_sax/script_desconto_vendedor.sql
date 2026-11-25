/*** SAX WEB: script_desconto_vendedor.sql ***/

/***CRIANDO COLUNA DESCONTO_VENDEDOR_ATIVO EM EMPRESA_PARAMETROS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `desconto_vendedor_ativo` CHAR(1) NOT NULL DEFAULT 'N' COMMENT 'Vendas: limita o desconto do vendedor (S/N), acima do limite finalizar exige autorizacao';

/***CRIANDO COLUNA DESCONTO_VENDEDOR_MAXIMO EM EMPRESA_PARAMETROS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `desconto_vendedor_maximo` DECIMAL(5,2) NOT NULL DEFAULT 0.00 COMMENT 'Vendas: % de desconto que o vendedor da em cada item sem autorizacao';
