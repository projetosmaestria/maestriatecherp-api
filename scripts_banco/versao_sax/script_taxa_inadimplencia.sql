/*** SAX WEB: script_taxa_inadimplencia.sql ***/

/***CRIANDO COLUNA INADIMPLENCIA_CONTAS_FATURAMENTO EM EMPRESA_PARAMETROS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `inadimplencia_contas_faturamento` VARCHAR(255) NULL DEFAULT NULL COMMENT 'Contabil: contas do plano contabil do faturamento na taxa de inadimplencia (codigos reduzidos separados por virgula)';
