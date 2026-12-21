/***COFRE PADRAO DA D4SIGN (SAX WEB)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_assinaturaeletronicad4sign` ADD COLUMN `COFRE_PADRAO` varchar(50) DEFAULT NULL COMMENT 'SAX Web: uuid do cofre da D4Sign que comeca escolhido no envio';

/***PASTA PADRAO DA D4SIGN (SAX WEB)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_assinaturaeletronicad4sign` ADD COLUMN `PASTA_PADRAO` varchar(50) DEFAULT NULL COMMENT 'SAX Web: uuid da pasta da D4Sign (do cofre padrao) que comeca escolhida no envio';

/***D4SIGN: REMOVE LINHAS REPETIDAS DA MESMA EMPRESA (FICA A DE MENOR ID)***/
/***IGNORAR_FALHA***/
DELETE FROM `banco_principal`.`integracao_assinaturaeletronicad4sign` WHERE ID IN (SELECT x.ID FROM (SELECT t.ID FROM `banco_principal`.`integracao_assinaturaeletronicad4sign` t JOIN (SELECT EMPRESA_ID, MIN(ID) primeiro FROM `banco_principal`.`integracao_assinaturaeletronicad4sign` GROUP BY EMPRESA_ID HAVING COUNT(*) > 1) r ON r.EMPRESA_ID = t.EMPRESA_ID AND t.ID > r.primeiro) x);

/***D4SIGN: UMA LINHA POR EMPRESA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_assinaturaeletronicad4sign` ADD UNIQUE KEY `UK_D4SIGN_EMPRESA` (`EMPRESA_ID`);

/***COFRE NO ENVIO DA ASSINATURA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`arquivos_upload` ADD COLUMN `COFRE` varchar(50) DEFAULT NULL;

/***PASTA NO ENVIO DA ASSINATURA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`arquivos_upload` ADD COLUMN `PASTA` varchar(50) DEFAULT NULL;

/***INDICE DO CONTRATO EM ARQUIVOS_UPLOAD***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`arquivos_upload` ADD INDEX `IDX_ARQUIVOS_UPLOAD_CONTRATO` (`CONTRATO_ID`);

/***INDICE DO CONTRATO EM ASSINATURA_ELETRONICA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`assinatura_eletronica` ADD INDEX `IDX_ASSINATURA_ELETRONICA_CONTRATO` (`CONTRATO_ID`);
