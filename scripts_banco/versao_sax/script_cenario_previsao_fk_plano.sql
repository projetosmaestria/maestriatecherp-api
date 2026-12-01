/*** SAX WEB: script_cenario_previsao_fk_plano.sql (chave do plano financeiro dos cenarios presa numa copia renomeada) ***/

/***REMOVENDO A CHAVE FK_PLANO_FINANCEIRO DE CENARIO_PREVISAO (APONTAVA PARA A COPIA _PLANO_FINANCEIRO)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`cenario_previsao` DROP FOREIGN KEY `FK_PLANO_FINANCEIRO`;

/***CAMPO ID_CONTA DE CENARIO_PREVISAO ACEITA NULO (PREVISAO DE PLANO QUE NAO EXISTE MAIS)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`cenario_previsao` MODIFY `ID_CONTA` INT(10) NULL DEFAULT '0' COMMENT 'Codigo ID da tabela plano de contas';

/***CRIANDO A COPIA CENARIO_PREVISAO_BKP_FK_PLANO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`cenario_previsao_bkp_fk_plano` LIKE `banco_principal`.`cenario_previsao`;

/***COPIANDO AS PREVISOES DE PLANO FINANCEIRO QUE NAO EXISTE MAIS***/
/***IGNORAR_FALHA***/
INSERT IGNORE INTO `banco_principal`.`cenario_previsao_bkp_fk_plano` SELECT cp.* FROM `banco_principal`.`cenario_previsao` cp LEFT JOIN `banco_principal`.`plano_financeiro` p ON p.`CODIGO` = cp.`ID_CONTA` WHERE cp.`ID_CONTA` IS NOT NULL AND p.`CODIGO` IS NULL;

/***PREVISOES DE PLANO FINANCEIRO QUE NAO EXISTE MAIS FICAM SEM PLANO (NULL)***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`cenario_previsao` cp LEFT JOIN `banco_principal`.`plano_financeiro` p ON p.`CODIGO` = cp.`ID_CONTA` SET cp.`ID_CONTA` = NULL WHERE cp.`ID_CONTA` IS NOT NULL AND p.`CODIGO` IS NULL;

/***RECRIANDO A CHAVE FK_PLANO_FINANCEIRO DE CENARIO_PREVISAO PARA PLANO_FINANCEIRO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`cenario_previsao` ADD CONSTRAINT `FK_PLANO_FINANCEIRO` FOREIGN KEY (`ID_CONTA`) REFERENCES `banco_principal`.`plano_financeiro` (`CODIGO`) ON DELETE RESTRICT ON UPDATE RESTRICT;
