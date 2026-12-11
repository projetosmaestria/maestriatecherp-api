/*** SAX WEB: script_conciliacao_marketplace_filiais.sql ***/

/***EMPRESAS_FATURAMENTO EM MARKETPLACE_CONTA (OUTRAS FILIAIS QUE FATURAM PELA CONTA DO MERCADO LIVRE)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`marketplace_conta` ADD COLUMN `EMPRESAS_FATURAMENTO` VARCHAR(100) NOT NULL DEFAULT '' COMMENT 'Outras empresas (filiais) que faturam pela conta, separadas por virgula; vazio = so EMPRESA_ID';
