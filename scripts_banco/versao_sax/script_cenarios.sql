/*** SAX WEB: script_cenarios.sql (Financeiro > Cenarios no SAX Web: repetidas, empresa/ano da previsao, chave unica e permissao 168) ***/

/***CRIANDO A COPIA CENARIO_PREVISAO_BKP_20261206***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`cenario_previsao_bkp_20261206` LIKE `banco_principal`.`cenario_previsao`;

/***COPIANDO AS PREVISOES DOS CENARIOS***/
/***IGNORAR_FALHA***/
INSERT IGNORE INTO `banco_principal`.`cenario_previsao_bkp_20261206` SELECT * FROM `banco_principal`.`cenario_previsao`;

/***CAMPO ID_PROJETO EM CENARIOS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`cenarios` ADD COLUMN `ID_PROJETO` INT(10) NOT NULL DEFAULT '0';

/***CAMPO ID_ATIVIDADE EM CENARIOS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`cenarios` ADD COLUMN `ID_ATIVIDADE` INT(10) NOT NULL DEFAULT '0';

/***CAMPO TETO_GASTOS EM CENARIOS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`cenarios` ADD COLUMN `TETO_GASTOS` ENUM('S','N') NOT NULL DEFAULT 'N' COMMENT 'o cenario sera utilizado para analise de teto de gastos';

/***CONTAS REPETIDAS NO MESMO CENARIO: FICA A LINHA COM VALOR (EMPATE, A DE MENOR ID)***/
DELETE FROM `banco_principal`.`cenario_previsao` WHERE ID IN (SELECT x.ID FROM (SELECT cp.ID FROM `banco_principal`.`cenario_previsao` cp JOIN `banco_principal`.`cenario_previsao` outra ON outra.CENARIO = cp.CENARIO AND outra.ID_CONTA = cp.ID_CONTA AND outra.ID <> cp.ID AND ((ABS(outra.VALOR_JAN)+ABS(outra.VALOR_FEV)+ABS(outra.VALOR_MAR)+ABS(outra.VALOR_ABR)+ABS(outra.VALOR_MAI)+ABS(outra.VALOR_JUN)+ABS(outra.VALOR_JUL)+ABS(outra.VALOR_AGO)+ABS(outra.VALOR_SET)+ABS(outra.VALOR_OUT)+ABS(outra.VALOR_NOV)+ABS(outra.VALOR_DEZ)) > (ABS(cp.VALOR_JAN)+ABS(cp.VALOR_FEV)+ABS(cp.VALOR_MAR)+ABS(cp.VALOR_ABR)+ABS(cp.VALOR_MAI)+ABS(cp.VALOR_JUN)+ABS(cp.VALOR_JUL)+ABS(cp.VALOR_AGO)+ABS(cp.VALOR_SET)+ABS(cp.VALOR_OUT)+ABS(cp.VALOR_NOV)+ABS(cp.VALOR_DEZ)) OR ((ABS(outra.VALOR_JAN)+ABS(outra.VALOR_FEV)+ABS(outra.VALOR_MAR)+ABS(outra.VALOR_ABR)+ABS(outra.VALOR_MAI)+ABS(outra.VALOR_JUN)+ABS(outra.VALOR_JUL)+ABS(outra.VALOR_AGO)+ABS(outra.VALOR_SET)+ABS(outra.VALOR_OUT)+ABS(outra.VALOR_NOV)+ABS(outra.VALOR_DEZ)) = (ABS(cp.VALOR_JAN)+ABS(cp.VALOR_FEV)+ABS(cp.VALOR_MAR)+ABS(cp.VALOR_ABR)+ABS(cp.VALOR_MAI)+ABS(cp.VALOR_JUN)+ABS(cp.VALOR_JUL)+ABS(cp.VALOR_AGO)+ABS(cp.VALOR_SET)+ABS(cp.VALOR_OUT)+ABS(cp.VALOR_NOV)+ABS(cp.VALOR_DEZ)) AND outra.ID < cp.ID))) x);

/***EMPRESA E ANO DA PREVISAO IGUAIS AOS DO CENARIO***/
UPDATE `banco_principal`.`cenario_previsao` cp JOIN `banco_principal`.`cenarios` c ON c.CODIGO = cp.CENARIO SET cp.FILIAL = c.FILIAL, cp.ANO = c.ANO WHERE cp.FILIAL <> c.FILIAL OR cp.ANO <> c.ANO;

/***CHAVE UNICA DA PREVISAO POR CENARIO E CONTA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`cenario_previsao` ADD UNIQUE KEY `UNQ_CENARIO_PREVISAO_CONTA` (`CENARIO`, `ID_CONTA`);

/***INDICE DOS CENARIOS POR ANO E CENTRO DE CUSTO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`cenarios` ADD KEY `IDX_CENARIOS_ANO` (`ANO`, `LIG_ID_CENTROCUSTO`);

/***PERMISSAO 168.01 CONSULTAR***/
UPDATE `banco_principal`.`permissoes_funcoes` SET ITEM = 'Consultar' WHERE ITEM_IDX = '168.01';

/***PERMISSAO 168.02 NOVO***/
INSERT IGNORE INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT f.PERMISSOES_ITEM_ID, '168', f.ITEM_NOME, 'Novo', '02', '168.02', f.NUMERO_LINHA_ARQUIVO FROM `banco_principal`.`permissoes_funcoes` f WHERE f.ITEM_IDX = '168.01';

/***PERMISSAO 168.03 ALTERAR***/
INSERT IGNORE INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT f.PERMISSOES_ITEM_ID, '168', f.ITEM_NOME, 'Alterar', '03', '168.03', f.NUMERO_LINHA_ARQUIVO FROM `banco_principal`.`permissoes_funcoes` f WHERE f.ITEM_IDX = '168.01';

/***PERMISSAO 168.04 EXCLUIR***/
INSERT IGNORE INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT f.PERMISSOES_ITEM_ID, '168', f.ITEM_NOME, 'Excluir', '04', '168.04', f.NUMERO_LINHA_ARQUIVO FROM `banco_principal`.`permissoes_funcoes` f WHERE f.ITEM_IDX = '168.01';

/***PERMISSAO 168.05 RELATORIOS***/
INSERT IGNORE INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT f.PERMISSOES_ITEM_ID, '168', f.ITEM_NOME, CONVERT(X'52656C6174C3B372696F73' USING utf8), '05', '168.05', f.NUMERO_LINHA_ARQUIVO FROM `banco_principal`.`permissoes_funcoes` f WHERE f.ITEM_IDX = '168.01';
