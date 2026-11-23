/*** SAX WEB: script_tipos_servico_vinculos.sql ***/

/***INDICE DO TIPO DE SERVICO EM CAD_SERV***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`cad_serv` ADD INDEX `IX_CAD_SERV_TIPO_SERV` (`TIPO_SERV`);

/***TIPO_SERV DE CAD_SERV ACEITA NULO (TIPO QUE NAO EXISTE MAIS)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`cad_serv` MODIFY `TIPO_SERV` int(10) NULL DEFAULT '0';

/***TIPO DE SERVICO QUE NAO EXISTE MAIS NOS SERVICOS PASSA A NULL***/
/***IGNORAR_FALHA***/
UPDATE `banco_publico`.`cad_serv` s SET s.`TIPO_SERV` = NULL WHERE s.`TIPO_SERV` > 0 AND NOT EXISTS (SELECT 1 FROM `banco_publico`.`tipos_serv` t WHERE t.`CODIGO` = s.`TIPO_SERV`);
