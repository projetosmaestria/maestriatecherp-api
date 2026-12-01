/*** SAX WEB: script_cartao_corporativo_alcada.sql ***/

/***ADICIONANDO CAMPO APROVACAO_ALCADA EM CARTAO_CORPORATIVO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_financeiro`.`cartao_corporativo` ADD COLUMN `APROVACAO_ALCADA` CHAR(1) NOT NULL DEFAULT 'T' COMMENT 'T = aprovacao a cada titulo (compra), F = so a fatura fechada passa pela alcada';
