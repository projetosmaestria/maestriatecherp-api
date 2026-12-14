/*** SAX WEB: script_contabil_publicidade.sql ***/

/***ADICIONANDO CAMPO RECUPERACAO EM CONTABIL_PUBLICIDADE***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`contabil_publicidade` ADD COLUMN `RECUPERACAO` char(1) NOT NULL DEFAULT 'N' COMMENT 'S = conta de receita que entra como recuperacao de despesa (SAX Web)';

/***REMOVENDO CONTA REPETIDA NA MESMA EMPRESA DA PUBLICIDADE***/
/***IGNORAR_FALHA***/
DELETE c FROM `banco_principal`.`contabil_publicidade` c JOIN `banco_principal`.`contabil_publicidade` p ON p.`FILIAL` = c.`FILIAL` AND p.`ID_CONTA` = c.`ID_CONTA` AND p.`ID` < c.`ID`;

/***ID_CONTA DA PUBLICIDADE ACEITA NULO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`contabil_publicidade` MODIFY `ID_CONTA` int(10) NULL DEFAULT '0';

/***FILIAL DA PUBLICIDADE ACEITA NULO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`contabil_publicidade` MODIFY `FILIAL` int(10) NULL DEFAULT '0';

/***CONTA QUE NAO EXISTE NO PLANO NA PUBLICIDADE VIRA NULL***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`contabil_publicidade` SET `ID_CONTA` = NULL WHERE `ID_CONTA` > 0 AND `ID_CONTA` NOT IN (SELECT `CODIGO` FROM `banco_principal`.`plano_contabil`);

/***EMPRESA QUE NAO EXISTE NA PUBLICIDADE VIRA NULL***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`contabil_publicidade` SET `FILIAL` = NULL WHERE `FILIAL` > 0 AND `FILIAL` NOT IN (SELECT `FILIAL` FROM `banco_principal`.`empresas`);

/***CHAVE UNICA EMPRESA E CONTA EM CONTABIL_PUBLICIDADE***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`contabil_publicidade` ADD UNIQUE KEY `UNQ_CONTABIL_PUBLICIDADE_FILIAL_CONTA` (`FILIAL`, `ID_CONTA`);

/***INDICE DA CONTA EM CONTABIL_PUBLICIDADE***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`contabil_publicidade` ADD INDEX `IDX_CONTABIL_PUBLICIDADE_CONTA` (`ID_CONTA`);

/***ADICIONANDO CAMPO SALDO_ACUMULADO_PUBLICIDADE EM CONTABIL_COMPETENCIA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`contabil_competencia` ADD COLUMN `SALDO_ACUMULADO_PUBLICIDADE` decimal(10,2) NULL DEFAULT NULL;
