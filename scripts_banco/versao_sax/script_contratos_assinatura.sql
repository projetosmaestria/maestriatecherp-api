/***STATUS DO CONTRATO AO CONCLUIR A ASSINATURA D4SIGN***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_assinaturaeletronicad4sign` ADD COLUMN `STATUS_ASSINATURA_CONCLUIDA` int(10) DEFAULT '0' COMMENT 'SAX Web: status do contrato ao concluir a assinatura (com ALTERA_STATUS = S, 0 = nao troca)' AFTER `STATUS_SOLICITACAO_ASSINATURA`;
