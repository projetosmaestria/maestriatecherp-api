/*** SAX WEB: script_creditos_ibscbs_presumido.sql ***/

/***CREDITOS DE CBS/IBS: COLUNA PRESUMIDO_CBS (CREDITO PRESUMIDO DA CBS)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`credito_ibscbs_documento` ADD COLUMN `PRESUMIDO_CBS` decimal(15,2) DEFAULT NULL COMMENT 'Credito presumido da CBS na nota emitida pela propria empresa, nulo = lida antes da regra' AFTER `DESTACADO_IBS_MUNICIPAL`;

/***CREDITOS DE CBS/IBS: COLUNA PRESUMIDO_IBS (CREDITO PRESUMIDO DO IBS)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`credito_ibscbs_documento` ADD COLUMN `PRESUMIDO_IBS` decimal(15,2) DEFAULT NULL COMMENT 'Credito presumido do IBS (inclui o da ZFM) na nota emitida pela propria empresa' AFTER `PRESUMIDO_CBS`;
