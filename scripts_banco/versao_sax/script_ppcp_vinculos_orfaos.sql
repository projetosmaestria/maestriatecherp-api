/*** SAX WEB: script_ppcp_vinculos_orfaos.sql ***/

/***OPERACAO DA OP: PRODUCAO ACEITA NULO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_producao`.`operacao_producao` MODIFY COLUMN `PRODUCAO` INT(11) NULL DEFAULT 0;

/***COMPONENTE DA OP: PRODUCAO ACEITA NULO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_producao`.`ajuste_empenho` MODIFY COLUMN `PRODUCAO` INT(10) NULL DEFAULT 0;

/***APONTAMENTO: PRODUCAO ACEITA NULO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_producao`.`apontamento` MODIFY COLUMN `PRODUCAO` INT(10) NULL DEFAULT 0;

/***ETAPAS DE ROTEIRO QUE NAO EXISTE MAIS FICAM SEM ROTEIRO***/
/***IGNORAR_FALHA***/
UPDATE `banco_producao`.`itemoperacao` i
  LEFT JOIN `banco_producao`.`operacoes` o ON o.`CODIGO` = i.`OPERACAO`
   SET i.`OPERACAO` = NULL WHERE i.`OPERACAO` > 0 AND o.`CODIGO` IS NULL;

/***OPERACOES DE OP QUE NAO EXISTE MAIS FICAM SEM OP***/
/***IGNORAR_FALHA***/
UPDATE `banco_producao`.`operacao_producao` x
  LEFT JOIN `banco_producao`.`producoes` p ON p.`CODIGO` = x.`PRODUCAO`
   SET x.`PRODUCAO` = NULL WHERE x.`PRODUCAO` > 0 AND p.`CODIGO` IS NULL;

/***COMPONENTES DE OP QUE NAO EXISTE MAIS FICAM SEM OP***/
/***IGNORAR_FALHA***/
UPDATE `banco_producao`.`ajuste_empenho` x
  LEFT JOIN `banco_producao`.`producoes` p ON p.`CODIGO` = x.`PRODUCAO`
   SET x.`PRODUCAO` = NULL WHERE x.`PRODUCAO` > 0 AND p.`CODIGO` IS NULL;

/***APONTAMENTOS DE OP QUE NAO EXISTE MAIS FICAM SEM OP***/
/***IGNORAR_FALHA***/
UPDATE `banco_producao`.`apontamento` x
  LEFT JOIN `banco_producao`.`producoes` p ON p.`CODIGO` = x.`PRODUCAO`
   SET x.`PRODUCAO` = NULL WHERE x.`PRODUCAO` > 0 AND p.`CODIGO` IS NULL;

/***APONTAMENTOS DE OPERACAO QUE NAO EXISTE MAIS FICAM SEM O VINCULO***/
/***IGNORAR_FALHA***/
UPDATE `banco_producao`.`apontamento` x
  LEFT JOIN `banco_producao`.`operacao_producao` o ON o.`Id` = x.`OPERACAO_PRODUCAO_ID`
   SET x.`OPERACAO_PRODUCAO_ID` = NULL WHERE x.`OPERACAO_PRODUCAO_ID` > 0 AND o.`Id` IS NULL;

/***ROTEIRO PADRAO QUE O PRODUTO NAO TEM FICA VAZIO***/
/***IGNORAR_FALHA***/
UPDATE `banco_publico`.`cad_prod` p
  LEFT JOIN `banco_producao`.`operacoes` o ON o.`COD_PRODUTO` = p.`CODIGO` AND o.`ROTEIRO` = p.`ROTEIRO_PADRAO`
   SET p.`ROTEIRO_PADRAO` = NULL WHERE p.`ROTEIRO_PADRAO` > 0 AND o.`CODIGO` IS NULL;
