/*** SAX WEB: script_ppcp_ajuste_empenho.sql ***/

/***CRIANDO O INDICE IDX_LSE_PRODUCAO EM LOTES_SERIES_EMPENHO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`lotes_series_empenho` ADD INDEX `IDX_LSE_PRODUCAO` (`LIG_ID_PRODUCAO`, `ITEM`, `TIPO`);

/***INCLUINDO A PERMISSAO 1038 - AJUSTE DE EMPENHO (PPCP, CADASTRO, AO LADO DA 424)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1038 - Ajuste de empenho'), '1038', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `banco_principal`.`permissoes_item` i WHERE i.opcao = '424' AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1038') LIMIT 1;

/***INCLUINDO AS FUNCOES DA PERMISSAO 1038***/
/***IGNORAR_FALHA***/
INSERT IGNORE INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES (0, '1038', 'Ajuste de empenho', 'Consultar', '01', '1038.01', NULL), (0, '1038', 'Ajuste de empenho', 'Gravar o ajuste', '02', '1038.02', NULL), (0, '1038', 'Ajuste de empenho', 'Incluir, trocar e excluir componente', '03', '1038.03', NULL), (0, '1038', 'Ajuste de empenho', 'Registrar perdas', '04', '1038.04', NULL), (0, '1038', 'Ajuste de empenho', 'Relatorios', '05', '1038.05', NULL);

/***ACERTANDO APON_PERDA GRAVADA PELO SAX WEB (COMPONENTE EM PRODUTO_ORIGINAL, COMO O DESKTOP)***/
/***IGNORAR_FALHA***/
UPDATE `banco_producao`.`apon_perda` ap JOIN `banco_producao`.`producoes` p ON p.CODIGO = ap.PRODUCAO SET ap.PRODUTO_ORIGINAL = ap.PRODUTO_PERDA WHERE ap.PRODUTO_ORIGINAL = p.PRODUTO AND ap.PRODUTO_PERDA > 0 AND ap.PRODUTO_PERDA <> p.PRODUTO AND EXISTS (SELECT 1 FROM `banco_producao`.`ajuste_empenho` ae WHERE ae.PRODUCAO = ap.PRODUCAO AND ae.PRODUTO = ap.PRODUTO_PERDA);

/***AJUSTE_EMPENHO: APAGANDO COLUNA TEMPORARIA QUE TENHA SOBRADO DE UMA EXECUCAO INTERROMPIDA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_producao`.`ajuste_empenho` DROP COLUMN `TMP_DUPLICADO_ID`;

/***AJUSTE_EMPENHO: COLUNA TEMPORARIA PARA ESCOLHER A COPIA QUE FICA DAS LINHAS REPETIDAS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_producao`.`ajuste_empenho` ADD COLUMN `TMP_DUPLICADO_ID` INT NOT NULL AUTO_INCREMENT UNIQUE;

/***AJUSTE_EMPENHO: APAGANDO AS LINHAS REPETIDAS IDENTICAS DE OPS EXISTENTES (FICA UMA)***/
/***IGNORAR_FALHA***/
DELETE FROM `banco_producao`.`ajuste_empenho` WHERE `TMP_DUPLICADO_ID` IN (SELECT x.ID FROM (SELECT a.TMP_DUPLICADO_ID ID FROM `banco_producao`.`ajuste_empenho` a JOIN `banco_producao`.`producoes` p ON p.CODIGO = a.PRODUCAO JOIN `banco_producao`.`ajuste_empenho` b ON b.PRODUCAO = a.PRODUCAO AND b.PRODUTO = a.PRODUTO AND b.ITEM = a.ITEM AND b.CUSTO = a.CUSTO AND b.QUANTIDADE = a.QUANTIDADE AND b.UTILIZADO = a.UTILIZADO AND b.PERDIDO = a.PERDIDO AND b.DEVOLVIDO = a.DEVOLVIDO AND b.SUBST = a.SUBST AND b.PROD_SUBST = a.PROD_SUBST AND b.QTDE_PROD = a.QTDE_PROD AND b.LOTE_PRODUTO = a.LOTE_PRODUTO AND b.SETOR = a.SETOR AND b.ULTIMO_VALOR <=> a.ULTIMO_VALOR AND b.TMP_DUPLICADO_ID < a.TMP_DUPLICADO_ID) x);

/***AJUSTE_EMPENHO: APAGANDO A COLUNA TEMPORARIA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_producao`.`ajuste_empenho` DROP COLUMN `TMP_DUPLICADO_ID`;
