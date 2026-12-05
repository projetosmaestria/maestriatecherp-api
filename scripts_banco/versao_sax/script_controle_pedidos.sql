/*** SAX WEB: script_controle_pedidos.sql ***/

/***PEDIDOS COM PROJETO QUE NAO EXISTE MAIS FICAM SEM PROJETO (NULL), SEM EXCLUIR NADA***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`cad_orca` o SET o.`ID_PROJETO` = NULL WHERE o.`ID_PROJETO` > 0 AND NOT EXISTS (SELECT 1 FROM `banco_publico`.`projeto` p WHERE p.`ID_PROJETO` = o.`ID_PROJETO`);
