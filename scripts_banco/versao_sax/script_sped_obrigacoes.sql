/*** SAX WEB: script_sped_obrigacoes.sql ***/

/***ADICIONANDO CAMPO SPED_DIA_VENC_ICMS EM EMPRESA_PARAMETROS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `sped_dia_venc_icms` TINYINT(2) NOT NULL DEFAULT 0 COMMENT 'SPED Fiscal: dia do mes seguinte em que vence o ICMS proprio (E116 e 1926), 0 = sem parametro';

/***ADICIONANDO CAMPO SPED_DIA_VENC_ST EM EMPRESA_PARAMETROS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `sped_dia_venc_st` TINYINT(2) NOT NULL DEFAULT 0 COMMENT 'SPED Fiscal: dia do mes seguinte em que vence o ICMS ST (E250), 0 = sem parametro';

/***ADICIONANDO CAMPO SPED_DIA_VENC_DIFAL EM EMPRESA_PARAMETROS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `sped_dia_venc_difal` TINYINT(2) NOT NULL DEFAULT 0 COMMENT 'SPED Fiscal: dia do mes seguinte em que vencem o DIFAL e o FCP (E316), 0 = sem parametro';

/***ADICIONANDO CAMPO SPED_COD_OR_E116 EM EMPRESA_PARAMETROS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `sped_cod_or_e116` CHAR(3) NOT NULL DEFAULT '000' COMMENT 'SPED Fiscal: codigo da obrigacao (tabela 5.4) do ICMS proprio no E116';

/***ADICIONANDO CAMPO SPED_CONTA_INVENTARIO EM EMPRESA_PARAMETROS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `sped_conta_inventario` INT(11) NOT NULL DEFAULT 0 COMMENT 'SPED Fiscal: conta do plano contabil (codigo reduzido) do inventario no H010/0500, 0 = sem conta';
