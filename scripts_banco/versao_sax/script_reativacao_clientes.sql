/*** SAX WEB: script_reativacao_clientes.sql (reativacao de clientes e filtros de compra de clientes) ***/

/***CRIANDO INDICE IDX_CADNF_CLIFOR_DATA EM CAD_NF (ULTIMA COMPRA DO CLIENTE PELAS NOTAS)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`cad_nf` ADD INDEX `IDX_CADNF_CLIFOR_DATA` (`CLI_FOR`, `CODIGO_CLI_FOR`, `DATA_EMISSAO`);

/***ADICIONANDO CAMPO REATIVACAO_DIAS_RISCO EM EMPRESA_PARAMETROS (DIAS PARA CLIENTE EM RISCO)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `reativacao_dias_risco` INT(11) NOT NULL DEFAULT '90' COMMENT 'Reativacao de clientes: dias sem comprar a partir dos quais o cliente fica em risco';

/***ADICIONANDO CAMPO REATIVACAO_DIAS_INATIVO EM EMPRESA_PARAMETROS (DIAS PARA CLIENTE INATIVO)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `reativacao_dias_inativo` INT(11) NOT NULL DEFAULT '180' COMMENT 'Reativacao de clientes: dias sem comprar a partir dos quais o cliente fica inativo';
