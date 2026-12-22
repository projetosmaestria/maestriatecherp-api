/*** SAX WEB: script_contador_cbs.sql ***/

/***CRIANDO O GRUPO DE USUARIOS CONTADOR (CBS): CONSULTA E RELATORIOS DA CBS, SEM GRAVAR NEM GERAR DARF***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`grupo_usuario` (DESCRICAO, DATA_CADASTRO, ATIVO) SELECT 'Contador (CBS)', CURDATE(), -1 FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`grupo_usuario` g WHERE LOWER(TRIM(g.DESCRICAO)) = 'contador (cbs)');

/***PERMISSOES DO GRUPO CONTADOR (CBS): 1052.01, 1052.05, 1060.01, 1060.04, 1063.01, 1063.04 E 1064.01 (SO AS QUE EXISTEM)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_grupo_usuario` (GRUPO_USUARIO_ID, OPCOES) SELECT g.ID, f.ITEM_IDX FROM `banco_principal`.`grupo_usuario` g JOIN `banco_principal`.`permissoes_funcoes` f ON f.ITEM_IDX IN ('1052.01', '1052.05', '1060.01', '1060.04', '1063.01', '1063.04', '1064.01') WHERE g.ID = (SELECT MIN(x.ID) FROM `banco_principal`.`grupo_usuario` x WHERE LOWER(TRIM(x.DESCRICAO)) = 'contador (cbs)') AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_grupo_usuario` p WHERE p.GRUPO_USUARIO_ID = g.ID AND p.OPCOES = f.ITEM_IDX);
