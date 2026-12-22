/*** SAX WEB: script_tempo_compra_solicitacao.sql ***/

/***ADICIONANDO CAMPO TEMPO_COMPRA_DIAS EM CAD_PROD***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`cad_prod` ADD COLUMN `TEMPO_COMPRA_DIAS` INT(10) NULL DEFAULT NULL COMMENT 'SAX Web: dias para a compra, NULL = usa o do grupo';

/***ADICIONANDO CAMPO TEMPO_COMPRA_DIAS EM CAD_PGRU***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`cad_pgru` ADD COLUMN `TEMPO_COMPRA_DIAS` INT(10) NULL DEFAULT NULL COMMENT 'SAX Web: dias para a compra, NULL = usa o parametro da empresa';

/***ADICIONANDO CAMPO SOLICITACAO_TEMPO_COMPRA_DIAS EM EMPRESA_PARAMETROS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `solicitacao_tempo_compra_dias` INT(10) NULL DEFAULT NULL COMMENT 'Solicitacoes de compra: dias padrao para a compra, NULL = sem data automatica';

/***ADICIONANDO CAMPO DATA_PREVISTA EM SOLIC_COMPRA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`solic_compra` ADD COLUMN `DATA_PREVISTA` DATE NULL DEFAULT NULL COMMENT 'SAX Web: data prevista na inclusao, NULL = sem previsao';

/***ADICIONANDO CAMPO JUSTIFICATIVA_URGENCIA EM SOLIC_COMPRA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`solic_compra` ADD COLUMN `JUSTIFICATIVA_URGENCIA` VARCHAR(500) CHARACTER SET utf8mb4 NULL DEFAULT NULL COMMENT 'SAX Web: motivo da data esperada anterior a prevista';

/***ADICIONANDO CAMPO DATA_PREVISTA EM SOLIC_COMPRA_SEM_CADASTRO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`solic_compra_sem_cadastro` ADD COLUMN `DATA_PREVISTA` DATE NULL DEFAULT NULL COMMENT 'Data prevista na inclusao, NULL = sem previsao';

/***ADICIONANDO CAMPO JUSTIFICATIVA_URGENCIA EM SOLIC_COMPRA_SEM_CADASTRO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`solic_compra_sem_cadastro` ADD COLUMN `JUSTIFICATIVA_URGENCIA` VARCHAR(500) CHARACTER SET utf8mb4 NULL DEFAULT NULL COMMENT 'Motivo da data esperada anterior a prevista';
