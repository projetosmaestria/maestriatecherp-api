-- ==============================================================================
-- Integração API Distribuidor no SAX Web (23/12/2026): configuração, pedidos, formas de pagamento, produtos e permissão
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Levantamento e decisões: api/docs/integracao_distribuidor/levantamento.md e decisoes.md
--
--   1. integracao_distribuidor (principal)     chave única em EMPRESA_ID, só quando NÃO há empresa repetida (as repetidas são
--                                              listadas e nada é apagado); colunas novas da web (todas aceitam nulo; o desktop
--                                              não as lê): PROCESSADO_POR (WEB = a API processa), CREDENCIAIS_WEB e TOKEN_WEB
--                                              (cifrados pela API), vendedor, setor, tipo de recebimento e forma padrão,
--                                              STATUS_CANCELADOS, CALCULO_ESTOQUE, SETORES_ESTOQUE, ULTIMA_LEITURA e
--                                              DATA_ALTERACAO_WEB.
--   2. integracao_distribuidor_pagamento       NOVA, só da web: forma de pagamento do distribuidor → forma e tipo de
--                                              recebimento do SAX, única por empresa.
--   3. pedido_distribuidor                     NOVA, só da web: pedidos lidos do distribuidor, único por empresa + id, ligado ao
--                                              cad_orca (PEDIDO_ID), com o conteúdo lido (a API não lê um pedido pelo id).
--   4. Permissão 1069 - API Distribuidor       01 Consultar pedidos, 02 Sincronizar pedidos, 03 Enviar produtos, 04 Excluir
--                                              pendências (ao lado da 433 - Integrações SAX). Ninguém recebe automaticamente.
--   5. produto_distribuidor (publico)          chave única (PRODUTO_ID, EMPRESA_ID), só sem repetidos, e índice
--                                              (EMPRESA_ID, PRODUTO_ID), que vale também na base com repetidos.
--   6. log_distribuidor (xlog)                 NOVA, só da web: log das chamadas (sem senha, token nem dados pessoais).
--
-- Órfãos: nenhum vínculo é apagado nem alterado. Sem chave estrangeira em campos que o desktop grava com 0.
-- Impacto no SAX desktop: nenhum no funcionamento. A permissão nova entra também no PERMISSOES.xml e nos TREEVIEW do módulo
-- Vendas. Reexecutável (CREATE TABLE IF NOT EXISTS; colunas, índices e permissão conferidos antes).
-- ==============================================================================

SET NAMES utf8;


-- 1. integracao_distribuidor --------------------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;

SELECT 'integracao_distribuidor: registro repetido (chave unica NAO criada)' AS aviso, EMPRESA_ID, COUNT(*) AS qtd
  FROM `${DB_PREFIX}_principal`.`integracao_distribuidor` GROUP BY EMPRESA_ID HAVING COUNT(*) > 1;
SET @repetidas := (SELECT COUNT(*) FROM (SELECT 1 FROM `${DB_PREFIX}_principal`.`integracao_distribuidor`
                    GROUP BY EMPRESA_ID HAVING COUNT(*) > 1) r);
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_distribuidor' AND INDEX_NAME = 'UNQ_INTEGRACAO_DISTRIBUIDOR_EMPRESA');
SET @sql := IF(@existe = 0 AND @repetidas = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_distribuidor` ADD UNIQUE KEY `UNQ_INTEGRACAO_DISTRIBUIDOR_EMPRESA` (`EMPRESA_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_distribuidor' AND COLUMN_NAME = 'PROCESSADO_POR');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_distribuidor` ADD COLUMN `PROCESSADO_POR` VARCHAR(10) DEFAULT NULL COMMENT ''SAX Web: WEB = a API importa os pedidos e envia os produtos desta empresa. NULL = desktop''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_distribuidor' AND COLUMN_NAME = 'CREDENCIAIS_WEB');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_distribuidor` ADD COLUMN `CREDENCIAIS_WEB` TEXT COMMENT ''SAX Web: usuario, senha e identificador cifrados pela API (AES-256-GCM, chave fora do banco). Os campos do desktop nao sao alterados''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_distribuidor' AND COLUMN_NAME = 'TOKEN_WEB');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_distribuidor` ADD COLUMN `TOKEN_WEB` TEXT COMMENT ''SAX Web: token de acesso cifrado pela API, renovado sozinho quando vence''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_distribuidor' AND COLUMN_NAME = 'VENDEDOR_PADRAO_ID');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_distribuidor` ADD COLUMN `VENDEDOR_PADRAO_ID` INT(10) DEFAULT NULL COMMENT ''SAX Web: vendedor do pedido quando o e-mail do vendedor nao identifica um so colaborador''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_distribuidor' AND COLUMN_NAME = 'SETOR_PEDIDO_ID');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_distribuidor` ADD COLUMN `SETOR_PEDIDO_ID` INT(10) DEFAULT NULL COMMENT ''SAX Web: setor de estoque dos pedidos importados (o desktop usava o setor 1)''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_distribuidor' AND COLUMN_NAME = 'TIPO_RECEBIMENTO_PADRAO_ID');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_distribuidor` ADD COLUMN `TIPO_RECEBIMENTO_PADRAO_ID` INT(10) DEFAULT NULL COMMENT ''SAX Web: tipo de recebimento das parcelas sem ligacao propria''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_distribuidor' AND COLUMN_NAME = 'FORMA_PAGAMENTO_PADRAO_ID');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_distribuidor` ADD COLUMN `FORMA_PAGAMENTO_PADRAO_ID` INT(10) DEFAULT NULL COMMENT ''SAX Web: forma de pagamento quando a do distribuidor nao tem ligacao nem codigo igual no SAX''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_distribuidor' AND COLUMN_NAME = 'STATUS_CANCELADOS');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_distribuidor` ADD COLUMN `STATUS_CANCELADOS` VARCHAR(50) DEFAULT NULL COMMENT ''SAX Web: codigos de status do distribuidor que significam cancelado, separados por virgula''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_distribuidor' AND COLUMN_NAME = 'CALCULO_ESTOQUE');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_distribuidor` ADD COLUMN `CALCULO_ESTOQUE` VARCHAR(20) DEFAULT NULL COMMENT ''SAX Web: estoque enviado: ESTOQUE_ATUAL (NULL) ou ESTOQUE_REAL. O desktop enviava 10 fixo''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_distribuidor' AND COLUMN_NAME = 'SETORES_ESTOQUE');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_distribuidor` ADD COLUMN `SETORES_ESTOQUE` VARCHAR(200) DEFAULT NULL COMMENT ''SAX Web: setores somados no estoque enviado (setores.CODIGO separados por virgula)''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_distribuidor' AND COLUMN_NAME = 'ULTIMA_LEITURA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_distribuidor` ADD COLUMN `ULTIMA_LEITURA` DATETIME DEFAULT NULL COMMENT ''SAX Web: inicio da ultima leitura completa dos pedidos''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_distribuidor' AND COLUMN_NAME = 'DATA_ALTERACAO_WEB');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_distribuidor` ADD COLUMN `DATA_ALTERACAO_WEB` DATETIME DEFAULT NULL COMMENT ''SAX Web: ultima gravacao da configuracao pela web''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 2. Formas de pagamento ------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`integracao_distribuidor_pagamento` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL,
  `FORMA` int(10) NOT NULL COMMENT 'Codigo da forma de pagamento no distribuidor (forma_pagamento)',
  `DESCRICAO` varchar(100) DEFAULT NULL COMMENT 'Nome da forma para o usuario',
  `FORMA_PAGAMENTO_ID` int(10) DEFAULT NULL COMMENT 'cad_fpgt.CODIGO',
  `TIPO_RECEBIMENTO_ID` int(10) DEFAULT NULL COMMENT 'tip_rece.CODIGO (vazio = o tipo padrao da integracao)',
  `USUARIO_ID` int(10) DEFAULT NULL,
  `DATA_ALTERACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_DISTRIBUIDOR_PAGAMENTO_FORMA` (`EMPRESA_ID`, `FORMA`),
  KEY `IDX_DISTRIBUIDOR_PAGAMENTO_TIPO` (`TIPO_RECEBIMENTO_ID`),
  KEY `IDX_DISTRIBUIDOR_PAGAMENTO_FPGT` (`FORMA_PAGAMENTO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='API Distribuidor: ligacao das formas de pagamento (SAX Web)';

-- 3. Pedidos lidos do distribuidor --------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`pedido_distribuidor` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL,
  `NUMERO` varchar(20) NOT NULL COMMENT 'id do pedido no distribuidor (tambem em cad_orca.ID_INTERNA e APIDISTRIBUIDOR_ID, como o desktop)',
  `PEDIDO_ID` int(10) DEFAULT NULL COMMENT 'cad_orca.CODIGO do orcamento/pedido gravado no SAX',
  `STATUS_DISTRIBUIDOR` varchar(20) DEFAULT NULL COMMENT 'Codigo do status no distribuidor',
  `CANCELADO` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'S = cancelado no distribuidor',
  `FORMA_PAGAMENTO` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo da forma de pagamento no distribuidor (0 = nao informada)',
  `VENDEDOR_EMAIL` varchar(100) DEFAULT NULL,
  `INTEGRADOR_NOME` varchar(100) DEFAULT NULL,
  `INTEGRADOR_DOCUMENTO` varchar(20) DEFAULT NULL,
  `DATA_PEDIDO_DISTRIBUIDOR` datetime DEFAULT NULL,
  `CLIENTE_NOME` varchar(100) DEFAULT NULL,
  `CLIENTE_DOCUMENTO` varchar(20) DEFAULT NULL,
  `VALOR_TOTAL` decimal(14,2) DEFAULT NULL,
  `DADOS` mediumtext COMMENT 'JSON do pedido na ultima leitura (a API do distribuidor nao le um pedido pelo id)',
  `ASSINATURA` char(40) DEFAULT NULL COMMENT 'Conteudo que esta no SAX (da importacao ou da ultima atualizacao)',
  `ASSINATURA_LIDA` char(40) DEFAULT NULL COMMENT 'Ultimo conteudo lido: diferente de ASSINATURA = alterado no distribuidor',
  `SITUACAO` char(1) NOT NULL DEFAULT 'P' COMMENT 'P aguardando, I importado, E erro, G descartado',
  `PENDENCIA` varchar(200) DEFAULT NULL COMMENT 'Aviso ou erro para o usuario',
  `TENTATIVAS` tinyint(3) NOT NULL DEFAULT '0',
  `PROXIMA_TENTATIVA` datetime DEFAULT NULL,
  `MENSAGEM` text COMMENT 'Texto completo do aviso ou erro',
  `VERSAO_PEDIDO` varchar(40) DEFAULT NULL COMMENT 'Versao do cad_orca ao importar (pedido_versao): diferente = alterado no SAX',
  `USUARIO_ID` int(10) DEFAULT NULL COMMENT 'Ultimo usuario que reprocessou, atualizou ou descartou',
  `DATA_CADASTRO` datetime NOT NULL,
  `DATA_ATUALIZACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PEDIDO_DISTRIBUIDOR_NUMERO` (`EMPRESA_ID`, `NUMERO`),
  KEY `IDX_PEDIDO_DISTRIBUIDOR_PEDIDO` (`PEDIDO_ID`),
  KEY `IDX_PEDIDO_DISTRIBUIDOR_SITUACAO` (`EMPRESA_ID`, `SITUACAO`),
  KEY `IDX_PEDIDO_DISTRIBUIDOR_DATA` (`DATA_PEDIDO_DISTRIBUIDOR`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='API Distribuidor: pedidos lidos e vinculo com o cad_orca (SAX Web)';

-- 4. Permissão 1069 - API Distribuidor ----------------------------------------------------------------------------
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1069 - API Distribuidor'), '1069', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `${DB_PREFIX}_principal`.`permissoes_item` i WHERE i.opcao = '433' AND i.modulo_id = 1 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1069') LIMIT 1;
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1069', 'API Distribuidor', 'Consultar pedidos', '01', '1069.01', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1069.01');
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1069', 'API Distribuidor', 'Sincronizar pedidos', '02', '1069.02', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1069.02');
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1069', 'API Distribuidor', 'Enviar produtos', '03', '1069.03', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1069.03');
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1069', 'API Distribuidor', 'Excluir pendências', '04', '1069.04', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1069.04');

-- 5. Vínculo dos produtos (publico) -------------------------------------------------------------------------------
USE `${DB_PREFIX}_publico`;

SELECT 'produto_distribuidor: registro repetido (chave unica NAO criada)' AS aviso, PRODUTO_ID, EMPRESA_ID, COUNT(*) AS qtd
  FROM `${DB_PREFIX}_publico`.`produto_distribuidor` GROUP BY PRODUTO_ID, EMPRESA_ID HAVING COUNT(*) > 1;
SET @repetidas := (SELECT COUNT(*) FROM (SELECT 1 FROM `${DB_PREFIX}_publico`.`produto_distribuidor`
                    GROUP BY PRODUTO_ID, EMPRESA_ID HAVING COUNT(*) > 1) r);
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'produto_distribuidor' AND INDEX_NAME = 'UNQ_PRODUTO_DISTRIBUIDOR');
SET @sql := IF(@existe = 0 AND @repetidas = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`produto_distribuidor` ADD UNIQUE KEY `UNQ_PRODUTO_DISTRIBUIDOR` (`PRODUTO_ID`, `EMPRESA_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'produto_distribuidor' AND INDEX_NAME = 'IDX_PRODUTO_DISTRIBUIDOR_EMPRESA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`produto_distribuidor` ADD INDEX `IDX_PRODUTO_DISTRIBUIDOR_EMPRESA` (`EMPRESA_ID`, `PRODUTO_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;


-- 6. Log das chamadas (sem senha, token nem dados pessoais; a API apaga o que passar de 30 dias) ------------------
USE `${DB_PREFIX}_xlog`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_xlog`.`log_distribuidor` (
  `ID` bigint(20) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `DATA` datetime NOT NULL,
  `METODO` varchar(7) NOT NULL DEFAULT '',
  `ROTA` varchar(255) NOT NULL DEFAULT '' COMMENT 'Caminho chamado (sem a URL do distribuidor)',
  `STATUS` smallint(5) NOT NULL DEFAULT '0' COMMENT 'Status HTTP (0 = sem resposta)',
  `DURACAO_MS` int(10) NOT NULL DEFAULT '0',
  `TENTATIVA` tinyint(3) NOT NULL DEFAULT '1',
  `ORIGEM` varchar(30) DEFAULT NULL COMMENT 'testar, pedidos ou produto',
  `RESUMO` varchar(500) DEFAULT NULL COMMENT 'Mensagem de erro resumida (dados pessoais mascarados)',
  PRIMARY KEY (`ID`),
  KEY `IDX_LOG_DISTRIBUIDOR_EMPRESA` (`EMPRESA_ID`, `DATA`),
  KEY `IDX_LOG_DISTRIBUIDOR_DATA` (`DATA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='API Distribuidor: log das chamadas (SAX Web)';
