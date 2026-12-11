/*** SAX WEB: script_corretor_estoque.sql ***/

/***CORRETOR DE ESTOQUE: REMOVE OS PRODUTOS REPETIDOS NO FILTRO DO MESMO CORRETOR (FICA O DE MENOR ID)***/
DELETE FROM `banco_principal`.`corretor_produtos` WHERE ID IN (SELECT x.ID FROM (SELECT r.ID FROM `banco_principal`.`corretor_produtos` r JOIN `banco_principal`.`corretor_produtos` o ON o.LIG_ID_CORRETOR = r.LIG_ID_CORRETOR AND o.PRODUTO = r.PRODUTO AND o.ID < r.ID) x);

/***CHAVE UNICA DOS PRODUTOS DO FILTRO DO CORRETOR***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`corretor_produtos` ADD UNIQUE KEY `UNQ_CORRETOR_PRODUTOS` (`LIG_ID_CORRETOR`, `PRODUTO`);
