/*** SAX WEB: script_encerramento_contabil.sql ***/

/***TOTAL_LOTE DE CONTABIL_LOTE COM 15 DIGITOS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`contabil_lote` MODIFY `TOTAL_LOTE` decimal(15,2) NOT NULL DEFAULT 0.00 COMMENT 'Valor total do lote';

/***VALOR DE CONTABIL_LOTE_MVTO COM 15 DIGITOS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`contabil_lote_mvto` MODIFY `VALOR` decimal(15,2) NOT NULL DEFAULT 0.00;

/***SALDO DE CONTABIL_SALDOS COM 15 DIGITOS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`contabil_saldos` MODIFY `SALDO` decimal(15,2) NOT NULL DEFAULT 0.00 COMMENT 'Saldo apurado no mes/ano';

/***VALOR_UTILIZADO DE CONTABIL_MVTO_BAIXA COM 15 DIGITOS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`contabil_mvto_baixa` MODIFY `VALOR_UTILIZADO` decimal(15,2) NOT NULL DEFAULT 0.00 COMMENT 'Valor utilizado';

/***VALOR DE CONTABIL_LOTE_EXPORTACAO_ENVIO COM 15 DIGITOS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`contabil_lote_exportacao_envio` MODIFY `VALOR` decimal(15,2) NOT NULL DEFAULT 0.00 COMMENT 'Valor enviado';

/***SALDO_ACUMULADO_PUBLICIDADE DE CONTABIL_COMPETENCIA COM 15 DIGITOS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`contabil_competencia` MODIFY `SALDO_ACUMULADO_PUBLICIDADE` decimal(15,2) NULL DEFAULT NULL;
