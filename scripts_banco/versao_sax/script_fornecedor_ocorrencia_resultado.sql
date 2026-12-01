/*** SAX WEB: script_fornecedor_ocorrencia_resultado.sql ***/

/***CRIANDO COLUNA RESULTADO EM FORNECEDOR_OCORRENCIA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`fornecedor_ocorrencia` ADD COLUMN `RESULTADO` TEXT NULL COMMENT 'Resultado do plano de acao, informado ao encerrar' AFTER `PRAZO_PLANO`;

/***PASSANDO O RESULTADO DO FIM DO PLANO DE ACAO PARA A COLUNA RESULTADO***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`fornecedor_ocorrencia` SET RESULTADO = TRIM(SUBSTRING(PLANO_ACAO, LOCATE('): ', PLANO_ACAO, LOCATE('Resultado (', PLANO_ACAO)) + 3)),  PLANO_ACAO = TRIM(TRAILING CHAR(10) FROM TRIM(TRAILING CHAR(10) FROM TRIM(SUBSTRING(PLANO_ACAO, 1, LOCATE('Resultado (', PLANO_ACAO) - 1)))) WHERE LOCATE('Resultado (', IFNULL(PLANO_ACAO, '')) > 0 AND IFNULL(RESULTADO, '') = '';
