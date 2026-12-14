/*** SAX WEB: script_crm_status_oportunidade_permissoes.sql ***/

/***AMPLIANDO PERMISSOES_FUNCOES.ITEM_CODIGO PARA 4 CARACTERES (CODIGOS 1000+), COMO NO SCRIPT_MOTORISTAS_CAIXAS_PERMISSOES***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`permissoes_funcoes` MODIFY `ITEM_CODIGO` VARCHAR(4) NOT NULL DEFAULT '0';

/***INCLUINDO A PERMISSAO 1049 - STATUS DE OPORTUNIDADES (CRM, CADASTRO, AO LADO DA 194)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1049 - Status de oportunidades'), '1049', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `banco_principal`.`permissoes_item` i WHERE i.opcao IN ('194', '190') AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1049') ORDER BY FIELD(i.opcao, '194', '190') LIMIT 1;

/***INCLUINDO AS FUNCOES DA PERMISSAO 1049 (SO AS QUE FALTAM E SO COM O CATALOGO DO CRM JA CARREGADO)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1049', CONVERT('Status de oportunidades' USING utf8), f.ITEM, f.NUMERO, CONCAT('1049.', f.NUMERO), NULL FROM (SELECT '01' AS NUMERO, CONVERT('Consultar' USING utf8) AS ITEM UNION ALL SELECT '02', CONVERT('Novo' USING utf8) UNION ALL SELECT '03', CONVERT('Alterar' USING utf8) UNION ALL SELECT '04', CONVERT('Excluir' USING utf8) UNION ALL SELECT '05', CONVERT(X'52656C6174C3B372696F73' USING utf8)) f WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = CONCAT('1049.', f.NUMERO)) AND EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` y WHERE y.ITEM_CODIGO = '194') ORDER BY f.NUMERO;
