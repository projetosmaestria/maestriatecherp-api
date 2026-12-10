/*** SAX WEB: script_xkeychat_finalizar_atendimento.sql ***/

/***ADICIONANDO CAMPO FINALIZAR_ATENDIMENTO EM PARAMETROS_COBRANCA_AUTOMATICA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`parametros_cobranca_automatica` ADD COLUMN `FINALIZAR_ATENDIMENTO` CHAR(1) NOT NULL DEFAULT 'N' COMMENT 'S = conclui no XKEYchat o atendimento aberto pelo envio da regra (nao vale com chatbot)';

/***ADICIONANDO CAMPO FINALIZACAO EM XKEYCHAT_ENVIO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`xkeychat_envio` ADD COLUMN `FINALIZACAO` VARCHAR(255) DEFAULT NULL COMMENT 'Conclusao do atendimento no XKEYchat depois do envio (cobranca automatica com FINALIZAR_ATENDIMENTO)' AFTER `SESSAO_ID`;
