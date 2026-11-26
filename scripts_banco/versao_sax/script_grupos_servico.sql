/*** SAX WEB: script_grupos_servico.sql ***/

/***INDICE DO GRUPO DE SERVICO EM TRANSACOES_GRUPOS_SERVICO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`transacoes_grupos_servico` ADD INDEX `IX_TGS_GRUPO_SERVICO` (`GRUPO_SERVICO`);

/***INDICE DA TRANSACAO EM TRANSACOES_GRUPOS_SERVICO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`transacoes_grupos_servico` ADD INDEX `IX_TGS_TRANSACAO` (`FILIAL`, `TRANSACAO`);

/***GRUPO_SERVICO DE TRANSACOES_GRUPOS_SERVICO ACEITA NULO (GRUPO QUE NAO EXISTE MAIS)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`transacoes_grupos_servico` MODIFY `GRUPO_SERVICO` int(10) NULL DEFAULT '0' COMMENT 'Codigo do grupo de servico';

/***GRUPO QUE NAO EXISTE MAIS NAS TRANSACOES PASSA A NULL***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`transacoes_grupos_servico` t SET t.`GRUPO_SERVICO` = NULL WHERE t.`GRUPO_SERVICO` > 0 AND NOT EXISTS (SELECT 1 FROM `banco_publico`.`cad_sgru` g WHERE g.`CODIGO` = t.`GRUPO_SERVICO`);

/***GRUPO DE CAD_SERV ACEITA NULO (GRUPO QUE NAO EXISTE MAIS)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`cad_serv` MODIFY `GRUPO` int(10) NULL DEFAULT '0';

/***GRUPO QUE NAO EXISTE MAIS NOS SERVICOS PASSA A NULL***/
/***IGNORAR_FALHA***/
UPDATE `banco_publico`.`cad_serv` s SET s.`GRUPO` = NULL WHERE s.`GRUPO` > 0 AND NOT EXISTS (SELECT 1 FROM `banco_publico`.`cad_sgru` g WHERE g.`CODIGO` = s.`GRUPO`);
