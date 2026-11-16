/*** SAX WEB: script_projeto_atividades.sql ***/

/***INCLUINDO A PERMISSAO 1033 - ATIVIDADES DO PROJETO (FINANCEIRO, CADASTROS, NO LUGAR DA 1023)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1033 - Atividades do projeto'), '1033', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `banco_principal`.`permissoes_item` i WHERE i.opcao IN ('1023', '1021', '146') AND i.modulo_id = 3 AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1033') ORDER BY FIELD(i.opcao, '1023', '1021', '146') LIMIT 1;

/***INCLUINDO AS FUNCOES DA PERMISSAO 1033***/
/***IGNORAR_FALHA***/
INSERT IGNORE INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES (0, '1033', 'Atividades do projeto', 'Consultar', '01', '1033.01', NULL), (0, '1033', 'Atividades do projeto', 'Novo', '02', '1033.02', NULL), (0, '1033', 'Atividades do projeto', 'Alterar', '03', '1033.03', NULL), (0, '1033', 'Atividades do projeto', 'Excluir', '04', '1033.04', NULL), (0, '1033', 'Atividades do projeto', 'Relatorios', '05', '1033.05', NULL);

/***CRIANDO INDICE IDX_PROJETO_ATIVIDADES_PROJETO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`projeto_atividades` ADD INDEX `IDX_PROJETO_ATIVIDADES_PROJETO` (`LIG_ID_PROJETO`);
