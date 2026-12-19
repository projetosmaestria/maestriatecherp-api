/*** SAX WEB: script_integracao_balanca.sql (Integracoes > Balancas: carga de produtos para balancas etiquetadoras) ***/

/***CRIANDO CHAVE PRIMARIA EM BALANCAS (FALHA SE JA EXISTE)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`balancas` ADD PRIMARY KEY (`ID`);

/***AMPLIANDO CAMINHO_TXT DE BALANCAS PARA 255 CARACTERES***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`balancas` MODIFY `CAMINHO_TXT` VARCHAR(255) DEFAULT NULL;

/***CRIANDO CHAVE UNICA UNQ_BALANCAS_FILIAL_MODELO EM BALANCAS (FALHA SE HOUVER MODELO REPETIDO NA EMPRESA - NADA E APAGADO)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`balancas` ADD UNIQUE KEY `UNQ_BALANCAS_FILIAL_MODELO` (`FILIAL`, `MODELO_BALANCA`);

/***ADICIONANDO CAMPO CARGA_VERSAO EM BALANCAS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`balancas` ADD COLUMN `CARGA_VERSAO` VARCHAR(16) DEFAULT NULL COMMENT 'SAX Web: versao da ultima carga gravada pelo SAX Balanca na pasta';

/***ADICIONANDO CAMPO CARGA_DATA EM BALANCAS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`balancas` ADD COLUMN `CARGA_DATA` DATETIME DEFAULT NULL COMMENT 'SAX Web: quando a estacao informou a ultima carga';

/***ADICIONANDO CAMPO CARGA_ESTACAO EM BALANCAS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`balancas` ADD COLUMN `CARGA_ESTACAO` VARCHAR(60) DEFAULT NULL COMMENT 'SAX Web: computador que gravou a ultima carga';

/***ADICIONANDO CAMPO CARGA_MENSAGEM EM BALANCAS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`balancas` ADD COLUMN `CARGA_MENSAGEM` VARCHAR(255) DEFAULT NULL COMMENT 'SAX Web: resultado da ultima gravacao (pasta ou erro)';

/***CRIANDO CHAVE PRIMARIA EM INTEGRACAO_BALANCA (FALHA SE JA EXISTE)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_balanca` ADD PRIMARY KEY (`ID`);

/***INTEGRACAO_BALANCA: PRODUTO QUE NAO EXISTE MAIS VIRA NULL (ORFAOS NAO SAO EXCLUIDOS)***/
UPDATE `banco_principal`.`integracao_balanca` SET `PRODUTO_ID` = NULL
 WHERE IFNULL(`PRODUTO_ID`, 0) <> 0
   AND NOT EXISTS (SELECT 1 FROM `banco_publico`.`cad_prod` p WHERE p.`CODIGO` = `banco_principal`.`integracao_balanca`.`PRODUTO_ID`);

/***INTEGRACAO_BALANCA: BALANCA QUE NAO EXISTE MAIS VIRA NULL (ORFAOS NAO SAO EXCLUIDOS)***/
UPDATE `banco_principal`.`integracao_balanca` SET `BALANCA_ID` = NULL
 WHERE IFNULL(`BALANCA_ID`, 0) <> 0
   AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`balancas` b WHERE b.`ID` = `banco_principal`.`integracao_balanca`.`BALANCA_ID`);

/***INTEGRACAO_BALANCA: REMOVENDO VINCULO REPETIDO (MESMA EMPRESA, PRODUTO E BALANCA) - FICA O DE MENOR ID***/
DELETE FROM `banco_principal`.`integracao_balanca`
 WHERE `ID` IN (SELECT x.`ID` FROM (SELECT a.`ID` FROM `banco_principal`.`integracao_balanca` a
                  JOIN `banco_principal`.`integracao_balanca` b
                    ON b.`FILIAL` = a.`FILIAL` AND b.`PRODUTO_ID` = a.`PRODUTO_ID` AND b.`BALANCA_ID` = a.`BALANCA_ID` AND b.`ID` < a.`ID`) x);

/***CRIANDO CHAVE UNICA UNQ_INTEGRACAO_BALANCA_PRODUTO EM INTEGRACAO_BALANCA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_balanca` ADD UNIQUE KEY `UNQ_INTEGRACAO_BALANCA_PRODUTO` (`FILIAL`, `PRODUTO_ID`, `BALANCA_ID`);

/***CRIANDO INDICE IDX_INTEGRACAO_BALANCA_BALANCA EM INTEGRACAO_BALANCA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_balanca` ADD INDEX `IDX_INTEGRACAO_BALANCA_BALANCA` (`BALANCA_ID`, `FILIAL`);
