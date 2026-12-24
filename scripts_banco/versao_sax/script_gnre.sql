/***GUIA GNRE DO FATURAMENTO NO SAX WEB: vinculos que aceitam nulo, referencia da apuracao e imposto dos padroes por UF***/
ALTER TABLE `banco_principal`.`gnre` MODIFY COLUMN `NOTA_FISCAL_ID` int(10) NULL DEFAULT NULL, MODIFY COLUMN `CONTA_PAGAR_ID` int(10) NULL DEFAULT NULL;

/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`gnre` ADD COLUMN `MES_REFERENCIA` tinyint(2) DEFAULT NULL COMMENT 'SAX Web: mes de referencia da apuracao (1 a 12)';

/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`gnre` ADD COLUMN `ANO_REFERENCIA` smallint(4) DEFAULT NULL COMMENT 'SAX Web: ano de referencia da apuracao';

/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`gnre` ADD COLUMN `DATA_DESPACHO_ADUANEIRO` date DEFAULT NULL COMMENT 'SAX Web: data do despacho aduaneiro, quando o campo extra do documento exige';

UPDATE `banco_principal`.`gnre` g LEFT JOIN `banco_principal`.`cad_nf` n ON n.CODIGO = g.NOTA_FISCAL_ID
   SET g.NOTA_FISCAL_ID = NULL WHERE g.NOTA_FISCAL_ID IS NOT NULL AND n.CODIGO IS NULL;

UPDATE `banco_principal`.`gnre` g LEFT JOIN `banco_financeiro`.`ct_pagar` p ON p.CODIGO = g.CONTA_PAGAR_ID
   SET g.CONTA_PAGAR_ID = NULL WHERE g.CONTA_PAGAR_ID IS NOT NULL AND p.CODIGO IS NULL;

UPDATE `banco_principal`.`gnre` g LEFT JOIN `banco_principal`.`receitas_gnre` x ON x.ID = g.RECEITA_GNRE_ID
   SET g.RECEITA_GNRE_ID = NULL WHERE g.RECEITA_GNRE_ID IS NOT NULL AND x.ID IS NULL;

UPDATE `banco_principal`.`gnre` g LEFT JOIN `banco_principal`.`documentos_gnre` x ON x.ID = g.DOCUMENTO_GNRE_ID
   SET g.DOCUMENTO_GNRE_ID = NULL WHERE g.DOCUMENTO_GNRE_ID IS NOT NULL AND x.ID IS NULL;

UPDATE `banco_principal`.`gnre` g LEFT JOIN `banco_principal`.`produtos_gnre` x ON x.ID = g.PRODUTO_GNRE_ID
   SET g.PRODUTO_GNRE_ID = NULL WHERE g.PRODUTO_GNRE_ID IS NOT NULL AND x.ID IS NULL;

UPDATE `banco_principal`.`gnre` g LEFT JOIN `banco_principal`.`detalhamentos_gnre` x ON x.ID = g.DETALHAMENTO_GNRE_ID
   SET g.DETALHAMENTO_GNRE_ID = NULL WHERE g.DETALHAMENTO_GNRE_ID IS NOT NULL AND x.ID IS NULL;

ALTER TABLE `banco_principal`.`parametro_gnre_padrao_estado` MODIFY COLUMN `TIPO_IMPOSTO` enum('ICMS','DIFAL','NENHUM','ICMS +FCP','ICMS_FCP') NOT NULL DEFAULT 'ICMS';

UPDATE `banco_principal`.`parametro_gnre_padrao_estado` SET `TIPO_IMPOSTO` = 'ICMS_FCP' WHERE `TIPO_IMPOSTO` = 'ICMS +FCP';

ALTER TABLE `banco_principal`.`parametro_gnre_padrao_estado` MODIFY COLUMN `TIPO_IMPOSTO` enum('ICMS','DIFAL','NENHUM','ICMS_FCP') NOT NULL DEFAULT 'ICMS';
