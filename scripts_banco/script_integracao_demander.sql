-- ==============================================================================
-- Integração Demander no SAX Web (19/12/2026), etapas 1 e 2: parâmetros e importação dos pedidos pela API
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Levantamento e decisões: api/docs/integracao_demander/levantamento.md e decisoes.md
--
--   1. integracao_demander (principal)     chave única em EMPRESA_ID — só é criada quando NÃO há empresa repetida
--                                          (repetidas são listadas e nada é apagado); colunas novas da web (aceitam
--                                          nulo; o desktop não as lê): PROCESSADO_POR (WEB = a API importa os pedidos
--                                          e o desktop pula a empresa), CREDENCIAIS_WEB (token cifrado pela API) e
--                                          DATA_ALTERACAO_WEB. Vínculos que apontam para registro que não existe mais
--                                          (centro de custo, status, setor, tabela de preço, tipo de pedido) recebem NULL.
--   2. demander_tipo_pedido                chave única (INTEGRACAO_DEMANDER_ID, TIPO_PEDIDO_ID) só sem repetidos.
--      faturamento_pedido_demander         chave única (INTEGRACAO_DEMANDER_ID, EMPRESA_ID) só sem repetidos.
--   3. cad_clie (publico)                  índice em DEMANDER_ID (o pedido acha o cliente pelo código da Demander).
--   4. pedido_demander (principal)         NOVA, só da web: pedidos lidos da Demander, único por empresa + número, com as
--                                          linhas do arquivo (para reprocessar sem ler de novo), situação, tentativas e
--                                          o pedido gravado no SAX (cad_orca).
--   5. log_demander (xlog)                 NOVA, só da web: log das chamadas à Demander (sem o token).
--
-- Impacto no SAX desktop: nenhum no funcionamento (colunas novas aceitam nulo; as chaves únicas só recusam vínculo
-- repetido, que a tela do desktop não grava; as tabelas novas ele não lê). Com PROCESSADO_POR = 'WEB', o desktop com o
-- ajuste do ramo tarefa/demander-pedidos-web pula a importação da empresa.
-- Reexecutável (CREATE TABLE IF NOT EXISTS; colunas e índices conferidos antes).
-- ==============================================================================

SET NAMES utf8;

-- 1. integracao_demander ------------------------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;

SELECT 'integracao_demander: empresa repetida (chave unica NAO criada)' AS aviso, EMPRESA_ID, COUNT(*) AS qtd, GROUP_CONCAT(ID) AS ids
  FROM `${DB_PREFIX}_principal`.`integracao_demander` GROUP BY EMPRESA_ID HAVING COUNT(*) > 1;
SET @repetidas := (SELECT COUNT(*) FROM (SELECT EMPRESA_ID FROM `${DB_PREFIX}_principal`.`integracao_demander`
                    GROUP BY EMPRESA_ID HAVING COUNT(*) > 1) r);
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_demander' AND INDEX_NAME = 'UNQ_INTEGRACAO_DEMANDER_EMPRESA');
SET @sql := IF(@existe = 0 AND @repetidas = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_demander` ADD UNIQUE KEY `UNQ_INTEGRACAO_DEMANDER_EMPRESA` (`EMPRESA_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_demander' AND COLUMN_NAME = 'PROCESSADO_POR');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_demander` ADD COLUMN `PROCESSADO_POR` VARCHAR(10) DEFAULT NULL COMMENT ''SAX Web: WEB = a API importa os pedidos desta empresa (o desktop pula). NULL = desktop''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_demander' AND COLUMN_NAME = 'CREDENCIAIS_WEB');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_demander` ADD COLUMN `CREDENCIAIS_WEB` TEXT COMMENT ''SAX Web: token da Demander cifrado pela API (AES-256-GCM, chave fora do banco)''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_demander' AND COLUMN_NAME = 'DATA_ALTERACAO_WEB');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_demander` ADD COLUMN `DATA_ALTERACAO_WEB` DATETIME DEFAULT NULL COMMENT ''SAX Web: ultima gravacao dos parametros pela web''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- Vínculos órfãos: o campo recebe NULL (nada é apagado)
UPDATE `${DB_PREFIX}_principal`.`integracao_demander` i SET i.CENTRO_CUSTO_PEDIDO_ID = NULL
 WHERE i.CENTRO_CUSTO_PEDIDO_ID > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`centro_custo` c WHERE c.CODIGO = i.CENTRO_CUSTO_PEDIDO_ID);
UPDATE `${DB_PREFIX}_principal`.`integracao_demander` i SET i.STATUS_PEDIDO_ID = NULL
 WHERE i.STATUS_PEDIDO_ID > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_status` s WHERE s.CODIGO = i.STATUS_PEDIDO_ID);
UPDATE `${DB_PREFIX}_principal`.`integracao_demander` i SET i.SETOR_ESTOQUE_PADRAO_ID = NULL
 WHERE i.SETOR_ESTOQUE_PADRAO_ID > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`setores` s WHERE s.CODIGO = i.SETOR_ESTOQUE_PADRAO_ID);
UPDATE `${DB_PREFIX}_principal`.`integracao_demander` i SET i.TABELA_PRECO_PEDIDO_PADRAO_ID = NULL
 WHERE i.TABELA_PRECO_PEDIDO_PADRAO_ID > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`tab_precos` t WHERE t.CODIGO = i.TABELA_PRECO_PEDIDO_PADRAO_ID);
UPDATE `${DB_PREFIX}_principal`.`integracao_demander` i SET i.TIPO_PEDIDO_PADRAO_ID = NULL
 WHERE i.TIPO_PEDIDO_PADRAO_ID > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`tipos_pedidos` t WHERE t.CODIGO = i.TIPO_PEDIDO_PADRAO_ID);

-- 2. demander_tipo_pedido e faturamento_pedido_demander -----------------------------------------------------------
SELECT 'demander_tipo_pedido: tipo de pedido repetido (chave unica NAO criada)' AS aviso, INTEGRACAO_DEMANDER_ID, TIPO_PEDIDO_ID, COUNT(*) AS qtd
  FROM `${DB_PREFIX}_principal`.`demander_tipo_pedido` GROUP BY INTEGRACAO_DEMANDER_ID, TIPO_PEDIDO_ID HAVING COUNT(*) > 1;
SET @repetidas := (SELECT COUNT(*) FROM (SELECT 1 FROM `${DB_PREFIX}_principal`.`demander_tipo_pedido`
                    GROUP BY INTEGRACAO_DEMANDER_ID, TIPO_PEDIDO_ID HAVING COUNT(*) > 1) r);
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'demander_tipo_pedido' AND INDEX_NAME = 'UNQ_DEMANDER_TIPO_PEDIDO');
SET @sql := IF(@existe = 0 AND @repetidas = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`demander_tipo_pedido` ADD UNIQUE KEY `UNQ_DEMANDER_TIPO_PEDIDO` (`INTEGRACAO_DEMANDER_ID`, `TIPO_PEDIDO_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SELECT 'faturamento_pedido_demander: empresa repetida (chave unica NAO criada)' AS aviso, INTEGRACAO_DEMANDER_ID, EMPRESA_ID, COUNT(*) AS qtd
  FROM `${DB_PREFIX}_principal`.`faturamento_pedido_demander` GROUP BY INTEGRACAO_DEMANDER_ID, EMPRESA_ID HAVING COUNT(*) > 1;
SET @repetidas := (SELECT COUNT(*) FROM (SELECT 1 FROM `${DB_PREFIX}_principal`.`faturamento_pedido_demander`
                    GROUP BY INTEGRACAO_DEMANDER_ID, EMPRESA_ID HAVING COUNT(*) > 1) r);
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'faturamento_pedido_demander' AND INDEX_NAME = 'UNQ_FATURAMENTO_PEDIDO_DEMANDER');
SET @sql := IF(@existe = 0 AND @repetidas = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`faturamento_pedido_demander` ADD UNIQUE KEY `UNQ_FATURAMENTO_PEDIDO_DEMANDER` (`INTEGRACAO_DEMANDER_ID`, `EMPRESA_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 3. cad_clie.DEMANDER_ID -----------------------------------------------------------------------------------------
USE `${DB_PREFIX}_publico`;
SET @coluna := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_clie' AND COLUMN_NAME = 'DEMANDER_ID');
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_clie' AND INDEX_NAME = 'IDX_CAD_CLIE_DEMANDER');
SET @sql := IF(@coluna = 1 AND @existe = 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`cad_clie` ADD KEY `IDX_CAD_CLIE_DEMANDER` (`DEMANDER_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 4. Pedidos lidos da Demander --------------------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`pedido_demander` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL,
  `NUMERO` bigint(20) NOT NULL COMMENT 'Numero do pedido na Demander (registro 16, campo 12; vai para cad_orca.COD_EXTERNO e ID_INTERNA)',
  `IDENTIFICADOR` bigint(20) DEFAULT NULL COMMENT 'Identificador do pedido na Demander (registro 16, campo 1; vai para cad_orca.DEMANDER_ID)',
  `PEDIDO_ID` int(10) DEFAULT NULL COMMENT 'cad_orca.CODIGO do pedido/orcamento gravado no SAX',
  `STATUS_DEMANDER` int(10) DEFAULT NULL COMMENT 'Codigo do status do pedido na Demander',
  `CANCELADO_DEMANDER` enum('N','S') NOT NULL DEFAULT 'N',
  `DATA_PEDIDO_DEMANDER` datetime DEFAULT NULL COMMENT 'Data e hora de emissao na Demander',
  `CLIENTE_NOME` varchar(100) DEFAULT NULL,
  `CLIENTE_DOCUMENTO` varchar(20) DEFAULT NULL,
  `VENDEDOR_ID` int(10) DEFAULT NULL COMMENT 'Codigo do vendedor informado pela Demander (cad_vend.CODIGO)',
  `VALOR_TOTAL` decimal(14,2) DEFAULT NULL,
  `LINHAS` mediumtext COMMENT 'Linhas do arquivo da Demander deste pedido (registros 16, 17 e o 18 do cliente)',
  `ASSINATURA` char(40) DEFAULT NULL COMMENT 'SHA-1 das linhas: igual = sem mudanca desde a ultima leitura',
  `SITUACAO` enum('AGUARDANDO','IMPORTADO','COM_ERRO','DESCARTADO','CANCELADO') NOT NULL DEFAULT 'AGUARDANDO',
  `ORIGEM` enum('LEITURA','PRONTA_ENTREGA') NOT NULL DEFAULT 'LEITURA' COMMENT 'LEITURA = rotina/sincronizar; PRONTA_ENTREGA = enviado pela Demander',
  `PENDENCIA` varchar(200) DEFAULT NULL COMMENT 'Pendencia para o usuario (ex.: vendedor nao encontrado)',
  `TENTATIVAS` tinyint(3) NOT NULL DEFAULT '0',
  `PROXIMA_TENTATIVA` datetime DEFAULT NULL,
  `MENSAGEM` text COMMENT 'Ultimo erro ou avisos',
  `VERSAO_PEDIDO` varchar(40) DEFAULT NULL COMMENT 'Versao do cad_orca ao importar (pedido_versao): diferente = alterado no SAX',
  `USUARIO_ID` int(10) DEFAULT NULL COMMENT 'Ultimo usuario que reprocessou ou descartou',
  `DATA_CADASTRO` datetime NOT NULL,
  `DATA_ATUALIZACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PEDIDO_DEMANDER_NUMERO` (`EMPRESA_ID`, `NUMERO`),
  KEY `IDX_PEDIDO_DEMANDER_PEDIDO` (`PEDIDO_ID`),
  KEY `IDX_PEDIDO_DEMANDER_SITUACAO` (`EMPRESA_ID`, `SITUACAO`, `PROXIMA_TENTATIVA`),
  KEY `IDX_PEDIDO_DEMANDER_DATA` (`DATA_PEDIDO_DEMANDER`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Demander: pedidos lidos do portal B2B (SAX Web)';

-- 5. Log das chamadas à Demander ------------------------------------------------------------------------------------
USE `${DB_PREFIX}_xlog`;
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_xlog`.`log_demander` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `DATA` datetime NOT NULL,
  `METODO` varchar(7) NOT NULL,
  `ROTA` varchar(250) DEFAULT NULL COMMENT 'Etapa da chamada (consulta do periodo ou download do arquivo), sem token',
  `STATUS` smallint(5) NOT NULL DEFAULT '0' COMMENT 'HTTP; 0 = sem resposta',
  `DURACAO_MS` int(10) NOT NULL DEFAULT '0',
  `TENTATIVA` tinyint(3) NOT NULL DEFAULT '1',
  `ORIGEM` varchar(30) DEFAULT NULL,
  `RESUMO` varchar(500) DEFAULT NULL COMMENT 'Resumo do erro, com dados pessoais mascarados',
  PRIMARY KEY (`ID`),
  KEY `IDX_LOG_DEMANDER_EMPRESA` (`EMPRESA_ID`, `DATA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Demander: log das chamadas da API do SAX Web';
