-- ==============================================================================
-- Acesso do contador (docs/contador/01_decisoes.md, etapa 1)
-- Banco alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad). Reexecutável.
--
-- 1. ${DB_PREFIX}_publico.cad_vend: TIPO_ACESSO (INTERNO, padrão, ou CONTADOR) e ACESSO_VALIDO_ATE (nulo = sem prazo). Sem chave
--    estrangeira nem índice (a leitura é sempre pelo CODIGO).
-- 2. Grupos de usuários prontos, aplicados em Colaboradores > Permissões de acesso > "Aplicar permissões de um grupo":
--      Contador (consulta)  livros, apurações, XML em lote, SPED já gerados, regras e CBS, sem alterar;
--      Contador (fiscal)    a consulta mais incluir e alterar regras de tributação e gerar o SPED (383.03). Sem excluir.
--    Só entram as permissões que existem no catálogo: rodar de novo depois completa o grupo.
--
-- Ordem: depois do script_cad_vend_xkey_usuario.sql (o contador entra pela conta Xkey).
-- Impacto no SAX desktop: nenhum nas telas (colunas que ele não lê nem grava; os grupos aparecem no cadastro de grupos).
-- Quem vira contador perde a senha do SAX e deixa de entrar no desktop.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_publico`;

DROP PROCEDURE IF EXISTS `tmp_acesso_contador`;

DELIMITER $$
CREATE PROCEDURE `tmp_acesso_contador`()
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cad_vend' AND COLUMN_NAME = 'TIPO_ACESSO') THEN
        ALTER TABLE `cad_vend` ADD COLUMN `TIPO_ACESSO` ENUM('INTERNO','CONTADOR') NOT NULL DEFAULT 'INTERNO' COMMENT 'CONTADOR = pessoa de fora, entra so pela conta Xkey e usa so as rotas do contador';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cad_vend' AND COLUMN_NAME = 'ACESSO_VALIDO_ATE') THEN
        ALTER TABLE `cad_vend` ADD COLUMN `ACESSO_VALIDO_ATE` DATE NULL DEFAULT NULL COMMENT 'Ultimo dia de acesso do contador, NULL = sem prazo';
    END IF;
END$$
DELIMITER ;

CALL `tmp_acesso_contador`();
DROP PROCEDURE IF EXISTS `tmp_acesso_contador`;

USE `${DB_PREFIX}_principal`;

-- Contador (consulta)
INSERT INTO `${DB_PREFIX}_principal`.`grupo_usuario` (DESCRICAO, DATA_CADASTRO, ATIVO) SELECT 'Contador (consulta)', CURDATE(), -1 FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`grupo_usuario` g WHERE LOWER(TRIM(g.DESCRICAO)) = 'contador (consulta)');
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_grupo_usuario` (GRUPO_USUARIO_ID, OPCOES) SELECT DISTINCT g.ID, f.ITEM_IDX FROM `${DB_PREFIX}_principal`.`grupo_usuario` g JOIN `${DB_PREFIX}_principal`.`permissoes_funcoes` f ON f.ITEM_IDX IN ('021.01','034.01','035.01','036.01','037.01','064.01','067.01','069.01','087.01','096.01','096.05','097.01','163.01','164.01','165.01','166.01','167.01','167.02','172.01','313.01','355.01','357.01','368.01','378.01','382.01','383.01','391.01','398.01','692.01','712.01','713.01','716.01','1020.01','1050.01','1051.01','1066.01','1067.01','1068.01','1070.01','1052.01','1052.05','1060.01','1060.04','1063.01','1063.04','1064.01') WHERE g.ID = (SELECT MIN(x.ID) FROM `${DB_PREFIX}_principal`.`grupo_usuario` x WHERE LOWER(TRIM(x.DESCRICAO)) = 'contador (consulta)') AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_grupo_usuario` p WHERE p.GRUPO_USUARIO_ID = g.ID AND p.OPCOES = f.ITEM_IDX);

-- Contador (fiscal)
INSERT INTO `${DB_PREFIX}_principal`.`grupo_usuario` (DESCRICAO, DATA_CADASTRO, ATIVO) SELECT 'Contador (fiscal)', CURDATE(), -1 FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`grupo_usuario` g WHERE LOWER(TRIM(g.DESCRICAO)) = 'contador (fiscal)');
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_grupo_usuario` (GRUPO_USUARIO_ID, OPCOES) SELECT DISTINCT g.ID, f.ITEM_IDX FROM `${DB_PREFIX}_principal`.`grupo_usuario` g JOIN `${DB_PREFIX}_principal`.`permissoes_funcoes` f ON f.ITEM_IDX IN ('021.01','034.01','035.01','036.01','037.01','064.01','067.01','069.01','087.01','096.01','096.05','097.01','163.01','164.01','165.01','166.01','167.01','167.02','172.01','313.01','355.01','357.01','368.01','378.01','382.01','383.01','391.01','398.01','692.01','712.01','713.01','716.01','1020.01','1050.01','1051.01','1066.01','1067.01','1068.01','1070.01','1052.01','1052.05','1060.01','1060.04','1063.01','1063.04','1064.01','383.03','034.02','034.03','036.02','036.03','355.02','355.03','357.02','357.03','378.02','378.03','391.02','391.03','692.02','692.03','712.02','712.03','713.02','713.03','716.02','716.03','1020.02','1020.03') WHERE g.ID = (SELECT MIN(x.ID) FROM `${DB_PREFIX}_principal`.`grupo_usuario` x WHERE LOWER(TRIM(x.DESCRICAO)) = 'contador (fiscal)') AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_grupo_usuario` p WHERE p.GRUPO_USUARIO_ID = g.ID AND p.OPCOES = f.ITEM_IDX);

-- Conferência
SELECT g.ID, g.DESCRICAO, COUNT(p.OPCOES) permissoes
  FROM `${DB_PREFIX}_principal`.`grupo_usuario` g LEFT JOIN `${DB_PREFIX}_principal`.`permissoes_grupo_usuario` p ON p.GRUPO_USUARIO_ID = g.ID
 WHERE g.DESCRICAO LIKE 'Contador (%' GROUP BY g.ID, g.DESCRICAO;
