/*** SAX WEB: script_crm_tarefas.sql ***/

/***PROJETO_TAREFA.PROJETO_ID ACEITA NULO (TAREFA DA OPORTUNIDADE DO CRM NAO TEM PROJETO)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`projeto_tarefa` MODIFY COLUMN `PROJETO_ID` int(10) NULL COMMENT 'publico.projeto.ID_PROJETO, vazio = tarefa do CRM (CRM_TIPO/CRM_ID)';

/***PROJETO_TAREFA.CRM_TIPO (O OPORTUNIDADE, L LEAD)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`projeto_tarefa` ADD COLUMN `CRM_TIPO` CHAR(1) NULL COMMENT 'Dono no CRM: O oportunidade, L lead, vazio = tarefa de projeto' AFTER `PROJETO_ID`;

/***PROJETO_TAREFA.CRM_ID (CODIGO DA OPORTUNIDADE OU DO LEAD)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`projeto_tarefa` ADD COLUMN `CRM_ID` INT(10) NULL COMMENT 'principal.crm_oportunidade.ID_OPORTUNIDADE (O) ou o lead (L)' AFTER `CRM_TIPO`;

/***INDICE DAS TAREFAS DE UM REGISTRO DO CRM***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`projeto_tarefa` ADD INDEX `IDX_PROJETO_TAREFA_CRM` (`CRM_TIPO`, `CRM_ID`);

/***PROJETO_REGISTRO.PROJETO_ID ACEITA NULO (LINHA DO TEMPO DAS TAREFAS DO CRM)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`projeto_registro` MODIFY COLUMN `PROJETO_ID` int(10) NULL COMMENT 'publico.projeto.ID_PROJETO, vazio = tarefa do CRM';

/***PROJETO_ANEXO.PROJETO_ID ACEITA NULO (ARQUIVOS DOS COMENTARIOS DAS TAREFAS DO CRM)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`projeto_anexo` MODIFY COLUMN `PROJETO_ID` int(10) NULL COMMENT 'publico.projeto.ID_PROJETO, vazio = tarefa do CRM';
