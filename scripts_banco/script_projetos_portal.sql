-- ==============================================================================
-- Gestão de projetos — etapa 7a: portal do cliente do projeto (link sem login, um por pessoa do cliente).
-- Decisões aprovadas em 08/12/2026: api/docs/projetos/gestao_projetos_decisoes.md ("Etapa 7a — portal do cliente").
-- Depende de script_projetos_tarefas.sql (etapa 1) e script_projetos_linha_tempo.sql (etapa 2).
--
-- Banco alvo: MySQL 5.6+ — troque ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad).
-- Reexecutável: CREATE TABLE IF NOT EXISTS e cada coluna só é criada se ainda não existir.
--
-- Tabelas novas (${DB_PREFIX}_publico), usadas só pelo SAX Web:
--   projeto_portal_link    um link por pessoa do cliente (nome, e-mail, telefone), vários por projeto. O banco guarda
--                          só o SHA-256 do código do link (TOKEN_HASH, único); validade, revogação, envio e acessos
--   projeto_portal_acesso  cada acesso ao portal (data, IP, navegador e a ação: V abriu, C comentou, A aprovou,
--                          J pediu ajuste, D baixou um arquivo)
--
-- Colunas novas:
--   projeto_registro.VISIVEL_CLIENTE   S = comentário que aparece no portal do cliente (padrão N)
--   projeto_registro.PORTAL_LINK_ID    link do portal de quem escreveu (comentário, aprovação ou pedido de ajuste
--                                      feitos pelo cliente; vazio = equipe)
--   projeto_registro.AUTOR_EXTERNO     nome da pessoa do cliente (fica mesmo que o link seja apagado)
--   projeto_tarefa.PEDE_APROVACAO      S = a tarefa pede a aprovação do cliente quando está "Em revisão" (padrão N)
--   projeto_tarefa.APROVACAO_SITUACAO  A aprovada, J ajuste pedido; vazio = sem resposta nesta revisão (ao voltar
--                                      para "Em revisão" a API limpa)
--   projeto_tarefa.APROVACAO_EM / APROVACAO_LINK_ID / APROVACAO_PESSOA  quando e quem respondeu
--
-- Chaves estrangeiras só entre as tabelas novas e as da gestão de projetos, com ON DELETE CASCADE (apagar o link
-- apaga os acessos). PORTAL_LINK_ID e APROVACAO_LINK_ID sem chave estrangeira: o nome fica gravado.
--
-- Impacto no desktop: nenhum (tabelas novas; colunas novas com valor padrão em tabelas que só o SAX Web usa).
-- ==============================================================================

SET NAMES utf8mb4;

USE `${DB_PREFIX}_publico`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_publico`.`projeto_portal_link` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PROJETO_ID` int(10) NOT NULL COMMENT 'publico.projeto.ID_PROJETO',
  `FILIAL` int(10) DEFAULT NULL COMMENT 'principal.empresas.FILIAL: logo e dados da página, SMTP e XKEYchat do envio',
  `NOME` varchar(120) NOT NULL COMMENT 'Pessoa do cliente que recebe o link',
  `EMAIL` varchar(120) DEFAULT NULL,
  `TELEFONE` varchar(20) DEFAULT NULL,
  `TOKEN_HASH` char(64) NOT NULL COMMENT 'SHA-256 do código do link (o código não é guardado)',
  `CRIADO_EM` datetime NOT NULL,
  `CRIADO_POR` int(10) NOT NULL DEFAULT '0' COMMENT 'publico.cad_vend.CODIGO',
  `CODIGO_GERADO_EM` datetime DEFAULT NULL COMMENT 'Último código gerado (um novo invalida o anterior)',
  `EXPIRA_EM` datetime NOT NULL,
  `REVOGADO_EM` datetime DEFAULT NULL,
  `REVOGADO_POR` int(10) DEFAULT NULL,
  `PROJETO_INATIVO_EM` datetime DEFAULT NULL COMMENT 'Quando a API viu o projeto inativo (o link vale mais 30 dias)',
  `ENVIADO_EM` datetime DEFAULT NULL,
  `ENVIADO_POR` int(10) DEFAULT NULL,
  `ENVIADO_CANAL` char(1) DEFAULT NULL COMMENT 'C copiado, W WhatsApp Web, X XKEYchat, E e-mail',
  `ENVIADO_PARA` varchar(255) DEFAULT NULL,
  `PRIMEIRO_ACESSO` datetime DEFAULT NULL,
  `ULTIMO_ACESSO` datetime DEFAULT NULL,
  `ACESSOS` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PROJETO_PORTAL_TOKEN` (`TOKEN_HASH`),
  KEY `IDX_PROJETO_PORTAL_PROJETO` (`PROJETO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: links do portal do cliente dos projetos (um por pessoa)';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_publico`.`projeto_portal_acesso` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `LINK_ID` int(10) NOT NULL,
  `DATA_HORA` datetime NOT NULL,
  `IP` varchar(45) NOT NULL DEFAULT '',
  `NAVEGADOR` varchar(255) NOT NULL DEFAULT '',
  `ACAO` char(1) NOT NULL DEFAULT 'V' COMMENT 'V abriu, C comentou, A aprovou, J pediu ajuste, D baixou arquivo',
  PRIMARY KEY (`ID`),
  KEY `IDX_PROJETO_PORTAL_ACESSO_LINK` (`LINK_ID`, `DATA_HORA`),
  CONSTRAINT `FK_PROJETO_PORTAL_ACESSO_LINK` FOREIGN KEY (`LINK_ID`) REFERENCES `projeto_portal_link` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: acessos ao portal do cliente dos projetos';

-- projeto_registro: comentário visível ao cliente e autor externo
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'projeto_registro' AND COLUMN_NAME = 'VISIVEL_CLIENTE');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`projeto_registro` ADD COLUMN `VISIVEL_CLIENTE` CHAR(1) NOT NULL DEFAULT ''N'' COMMENT ''S = aparece no portal do cliente'' AFTER `APAGADO`',
  'SELECT ''projeto_registro.VISIVEL_CLIENTE já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'projeto_registro' AND COLUMN_NAME = 'PORTAL_LINK_ID');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`projeto_registro` ADD COLUMN `PORTAL_LINK_ID` INT(10) NULL DEFAULT NULL COMMENT ''projeto_portal_link.ID de quem escreveu (cliente)'' AFTER `VISIVEL_CLIENTE`',
  'SELECT ''projeto_registro.PORTAL_LINK_ID já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'projeto_registro' AND COLUMN_NAME = 'AUTOR_EXTERNO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`projeto_registro` ADD COLUMN `AUTOR_EXTERNO` VARCHAR(120) NULL DEFAULT NULL COMMENT ''Nome da pessoa do cliente (portal)'' AFTER `PORTAL_LINK_ID`',
  'SELECT ''projeto_registro.AUTOR_EXTERNO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'projeto_registro' AND INDEX_NAME = 'IDX_PROJETO_REGISTRO_PORTAL');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`projeto_registro` ADD KEY `IDX_PROJETO_REGISTRO_PORTAL` (`PROJETO_ID`, `VISIVEL_CLIENTE`, `DATA_HORA`)',
  'SELECT ''IDX_PROJETO_REGISTRO_PORTAL já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- projeto_tarefa: aprovação do cliente
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'projeto_tarefa' AND COLUMN_NAME = 'PEDE_APROVACAO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`projeto_tarefa` ADD COLUMN `PEDE_APROVACAO` CHAR(1) NOT NULL DEFAULT ''N'' COMMENT ''S = pede a aprovação do cliente em revisão (portal)'' AFTER `VISIVEL_CLIENTE`',
  'SELECT ''projeto_tarefa.PEDE_APROVACAO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'projeto_tarefa' AND COLUMN_NAME = 'APROVACAO_SITUACAO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`projeto_tarefa` ADD COLUMN `APROVACAO_SITUACAO` CHAR(1) NULL DEFAULT NULL COMMENT ''A aprovada, J ajuste pedido; vazio = sem resposta nesta revisão'' AFTER `PEDE_APROVACAO`',
  'SELECT ''projeto_tarefa.APROVACAO_SITUACAO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'projeto_tarefa' AND COLUMN_NAME = 'APROVACAO_EM');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`projeto_tarefa` ADD COLUMN `APROVACAO_EM` DATETIME NULL DEFAULT NULL AFTER `APROVACAO_SITUACAO`',
  'SELECT ''projeto_tarefa.APROVACAO_EM já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'projeto_tarefa' AND COLUMN_NAME = 'APROVACAO_LINK_ID');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`projeto_tarefa` ADD COLUMN `APROVACAO_LINK_ID` INT(10) NULL DEFAULT NULL COMMENT ''projeto_portal_link.ID de quem respondeu'' AFTER `APROVACAO_EM`',
  'SELECT ''projeto_tarefa.APROVACAO_LINK_ID já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'projeto_tarefa' AND COLUMN_NAME = 'APROVACAO_PESSOA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`projeto_tarefa` ADD COLUMN `APROVACAO_PESSOA` VARCHAR(120) NULL DEFAULT NULL COMMENT ''Nome de quem respondeu no portal'' AFTER `APROVACAO_LINK_ID`',
  'SELECT ''projeto_tarefa.APROVACAO_PESSOA já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
