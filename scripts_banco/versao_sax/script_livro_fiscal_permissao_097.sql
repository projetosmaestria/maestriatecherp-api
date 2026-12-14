/*** SAX WEB: script_livro_fiscal_permissao_097.sql ***/

/***REMOVENDO GRUPO UTILITARIOS QUE SO TINHA O ITEM 097 - TRANSFERENCIA ENTRE PLANOS DE CONTAS***/
/***IGNORAR_FALHA***/
DELETE G FROM `banco_principal`.`permissoes_item` G JOIN `banco_principal`.`permissoes_item` I ON I.ITEM_PAI_ID = G.id AND I.opcao = '097' AND I.nome LIKE '%Transfer%ncia entre Planos%' LEFT JOIN `banco_principal`.`permissoes_item` F ON F.ITEM_PAI_ID = G.id AND F.id <> I.id WHERE G.opcao IS NULL AND F.id IS NULL;

/***REMOVENDO ITEM 097 - TRANSFERENCIA ENTRE PLANOS DE CONTAS (CODIGO REPETIDO DE REGISTROS DE SAIDAS)***/
/***IGNORAR_FALHA***/
DELETE FROM `banco_principal`.`permissoes_item` WHERE opcao = '097' AND nome LIKE '%Transfer%ncia entre Planos%';
