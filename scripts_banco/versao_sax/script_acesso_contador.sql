/*** SAX WEB: script_acesso_contador.sql ***/

/***CRIANDO COLUNA TIPO_ACESSO EM CAD_VEND***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`cad_vend` ADD COLUMN `TIPO_ACESSO` ENUM('INTERNO','CONTADOR') NOT NULL DEFAULT 'INTERNO' COMMENT 'CONTADOR = pessoa de fora, entra so pela conta Xkey e usa so as rotas do contador';

/***CRIANDO COLUNA ACESSO_VALIDO_ATE EM CAD_VEND***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`cad_vend` ADD COLUMN `ACESSO_VALIDO_ATE` DATE NULL DEFAULT NULL COMMENT 'Ultimo dia de acesso do contador, NULL = sem prazo';

/***CRIANDO O GRUPO DE USUARIOS CONTADOR (CONSULTA)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`grupo_usuario` (DESCRICAO, DATA_CADASTRO, ATIVO) SELECT 'Contador (consulta)', CURDATE(), -1 FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`grupo_usuario` g WHERE LOWER(TRIM(g.DESCRICAO)) = 'contador (consulta)');

/***PERMISSOES DO GRUPO CONTADOR (CONSULTA) (SO AS QUE EXISTEM)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_grupo_usuario` (GRUPO_USUARIO_ID, OPCOES) SELECT DISTINCT g.ID, f.ITEM_IDX FROM `banco_principal`.`grupo_usuario` g JOIN `banco_principal`.`permissoes_funcoes` f ON f.ITEM_IDX IN ('021.01','034.01','035.01','036.01','037.01','064.01','067.01','069.01','087.01','096.01','096.05','097.01','163.01','164.01','165.01','166.01','167.01','167.02','172.01','313.01','355.01','357.01','368.01','378.01','382.01','383.01','391.01','398.01','692.01','712.01','713.01','716.01','1020.01','1050.01','1051.01','1066.01','1067.01','1068.01','1070.01','1052.01','1052.05','1060.01','1060.04','1063.01','1063.04','1064.01') WHERE g.ID = (SELECT MIN(x.ID) FROM `banco_principal`.`grupo_usuario` x WHERE LOWER(TRIM(x.DESCRICAO)) = 'contador (consulta)') AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_grupo_usuario` p WHERE p.GRUPO_USUARIO_ID = g.ID AND p.OPCOES = f.ITEM_IDX);

/***CRIANDO O GRUPO DE USUARIOS CONTADOR (FISCAL)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`grupo_usuario` (DESCRICAO, DATA_CADASTRO, ATIVO) SELECT 'Contador (fiscal)', CURDATE(), -1 FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`grupo_usuario` g WHERE LOWER(TRIM(g.DESCRICAO)) = 'contador (fiscal)');

/***PERMISSOES DO GRUPO CONTADOR (FISCAL) (SO AS QUE EXISTEM)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_grupo_usuario` (GRUPO_USUARIO_ID, OPCOES) SELECT DISTINCT g.ID, f.ITEM_IDX FROM `banco_principal`.`grupo_usuario` g JOIN `banco_principal`.`permissoes_funcoes` f ON f.ITEM_IDX IN ('021.01','034.01','035.01','036.01','037.01','064.01','067.01','069.01','087.01','096.01','096.05','097.01','163.01','164.01','165.01','166.01','167.01','167.02','172.01','313.01','355.01','357.01','368.01','378.01','382.01','383.01','391.01','398.01','692.01','712.01','713.01','716.01','1020.01','1050.01','1051.01','1066.01','1067.01','1068.01','1070.01','1052.01','1052.05','1060.01','1060.04','1063.01','1063.04','1064.01','383.03','034.02','034.03','036.02','036.03','355.02','355.03','357.02','357.03','378.02','378.03','391.02','391.03','692.02','692.03','712.02','712.03','713.02','713.03','716.02','716.03','1020.02','1020.03') WHERE g.ID = (SELECT MIN(x.ID) FROM `banco_principal`.`grupo_usuario` x WHERE LOWER(TRIM(x.DESCRICAO)) = 'contador (fiscal)') AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_grupo_usuario` p WHERE p.GRUPO_USUARIO_ID = g.ID AND p.OPCOES = f.ITEM_IDX);
