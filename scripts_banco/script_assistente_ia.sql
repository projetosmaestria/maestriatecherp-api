-- ==============================================================================
-- Assistentes de IA (servidor MCP, docs/mcp/decisoes.md) - 24/12/2026
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
--   principal.assistente_conexao   tabela nova: uma linha por conexão (colaborador, assistente, situação, validade, último
--                                  uso, IP e quem cancelou). Nenhum código de acesso fica guardado
--   xlog.log_assistente            tabela nova: uma linha por consulta (quem, quando, ferramenta e filtros, sem o conteúdo);
--                                  a API apaga as de mais de 180 dias
--   principal.empresa_parametros   coluna permitir_assistente_ia (padrão N: desligado)
--   permissão 1073 - Assistentes de IA: 01 Conectar assistente, 02 Ações pelo assistente (reservada para a etapa 5),
--   03 Ver e cancelar conexões de todos, ao lado da 467 - Importação FEB. Ninguém recebe a permissão: supervisores já têm
--   acesso total.
--
-- Impacto no SAX desktop: nenhum (ele não lê estas tabelas nem a coluna). As funções também entram no PERMISSOES.xml.
-- Reexecutável. Rodar depois do script_motoristas_caixas_permissoes.sql (código de permissão com 4 caracteres).
-- ==============================================================================

SET NAMES utf8;
USE `${DB_PREFIX}_principal`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`assistente_conexao` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `COLABORADOR_ID` INT(10) NOT NULL COMMENT 'cad_vend.CODIGO de quem autorizou',
  `ASSISTENTE` ENUM('CLAUDE','CHATGPT','TESTE') NOT NULL COMMENT 'TESTE = cliente de teste, so no ambiente demo',
  `SITUACAO` ENUM('AGUARDANDO','ATIVA','CANCELADA','VENCIDA') NOT NULL DEFAULT 'AGUARDANDO' COMMENT 'AGUARDANDO = autorizada, falta o assistente concluir',
  `CLIENTE_HASH` CHAR(64) NOT NULL COMMENT 'SHA-256 da identificacao do assistente',
  `RETORNO` VARCHAR(255) NOT NULL COMMENT 'Endereco do assistente que recebeu a autorizacao',
  `DESAFIO` VARCHAR(128) NOT NULL COMMENT 'Desafio PKCE (S256) da autorizacao',
  `RENOVACAO` INT(11) NOT NULL DEFAULT 0 COMMENT 'Vez da renovacao que esta valendo',
  `RENOVADA_EM` DATETIME NULL DEFAULT NULL,
  `DATA_AUTORIZACAO` DATETIME NOT NULL,
  `VALIDADE` DATETIME NOT NULL COMMENT 'Depois desta data e preciso autorizar de novo',
  `ULTIMO_USO` DATETIME NULL DEFAULT NULL,
  `ULTIMO_IP` VARCHAR(45) NULL DEFAULT NULL,
  `IP_AUTORIZACAO` VARCHAR(45) NULL DEFAULT NULL,
  `CANCELADA_EM` DATETIME NULL DEFAULT NULL,
  `CANCELADA_POR` INT(10) NULL DEFAULT NULL COMMENT 'cad_vend.CODIGO',
  `MOTIVO_CANCELAMENTO` ENUM('PELO_USUARIO','POR_OUTRO_USUARIO','PELO_ASSISTENTE','SEGURANCA') NULL DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_ASSISTENTE_CONEXAO_COLABORADOR` (`COLABORADOR_ID`, `SITUACAO`),
  KEY `IDX_ASSISTENTE_CONEXAO_SITUACAO` (`SITUACAO`, `DATA_AUTORIZACAO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Assistentes de IA conectados (SAX Web)';

-- Parâmetro por empresa
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'permitir_assistente_ia') = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `permitir_assistente_ia` ENUM(''N'',''S'') NOT NULL DEFAULT ''N'' COMMENT ''S = os usuarios com a permissao 1073.01 podem conectar assistentes de IA''', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- PERMISSÃO 1073 - Assistentes de IA
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1073 - Assistentes de IA'), '1073', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `${DB_PREFIX}_principal`.`permissoes_item` i WHERE i.opcao = '467' AND i.modulo_id = 1 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1073') LIMIT 1;
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1073', 'Assistentes de IA', 'Conectar assistente', '01', '1073.01', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1073.01');
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1073', 'Assistentes de IA', 'Ações pelo assistente', '02', '1073.02', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1073.02');
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1073', 'Assistentes de IA', 'Ver e cancelar conexões de todos', '03', '1073.03', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1073.03');

USE `${DB_PREFIX}_xlog`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_xlog`.`log_assistente` (
  `ID` BIGINT(20) NOT NULL AUTO_INCREMENT,
  `DATA_HORA` DATETIME NOT NULL,
  `CONEXAO_ID` INT(11) NOT NULL COMMENT 'principal.assistente_conexao',
  `COLABORADOR_ID` INT(10) NOT NULL COMMENT 'cad_vend.CODIGO',
  `FERRAMENTA` VARCHAR(40) NOT NULL,
  `FILTROS` VARCHAR(1000) NOT NULL DEFAULT '' COMMENT 'JSON com o que foi pedido, sem a resposta',
  `RESULTADO` ENUM('SUCESSO','RECUSADA','ERRO') NOT NULL,
  `REGISTROS` INT(11) NULL DEFAULT NULL COMMENT 'Quantidade devolvida',
  `DURACAO_MS` INT(11) NOT NULL DEFAULT 0,
  PRIMARY KEY (`ID`),
  KEY `IDX_LOG_ASSISTENTE_DATA` (`DATA_HORA`),
  KEY `IDX_LOG_ASSISTENTE_CONEXAO` (`CONEXAO_ID`, `DATA_HORA`),
  KEY `IDX_LOG_ASSISTENTE_COLABORADOR` (`COLABORADOR_ID`, `DATA_HORA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Consultas feitas pelos assistentes de IA (SAX Web)';
