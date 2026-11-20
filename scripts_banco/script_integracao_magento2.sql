-- ==============================================================================
-- Integração Magento 2 no SAX Web — etapa 1 (19/11/2026): banco, cliente HTTP, simulador e parâmetros
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Levantamento e decisões: api/docs/integracao_magento2/levantamento.md e decisoes.md
--
--   1. integracao_magento2 (principal)         chave única em EMPRESA_ID — só é criada quando NÃO há empresa repetida
--                                              (repetidas são listadas e nada é apagado); colunas novas da web (todas
--                                              aceitam nulo; o desktop não as lê): PROCESSADO_POR (trava WEB, decisão 2),
--                                              AUTENTICACAO (BEARER/OAUTH), CREDENCIAIS_WEB (segredos cifrados pela API),
--                                              WEBSITE_ID, MODO_ESTOQUE (MSI/LEGADO), FONTE_ESTOQUE (source_code do MSI),
--                                              ULTIMA_LEITURA_PEDIDOS (maior updated_at lido) e DATA_ALTERACAO_WEB.
--                                              O tipo de recebimento padrão é a coluna do desktop TIPO_RECEBIMENTO_PEDIDO_ID.
--   2. produto_magento2_ids / grade_magento2_ids (publico), padronizado_magento2_ids (principal):
--                                              índice (EMPRESA_ID, MAGENTO2_ID) para achar o produto pelo SKU do pedido e
--                                              chave única (PRODUTO/GRADE/PADRONIZADO_ID, EMPRESA_ID) só sem repetidos.
--                                              O SKU NÃO recebe chave única: o desktop grava o mesmo SKU (Nº do fabricante)
--                                              em produtos diferentes (base do cliente: 9 produtos com 3 SKUs).
--   3. produto_magento2_filial / grade_magento2_filial (publico), padronizado_magento2_filial (principal):
--                                              chave única (PRODUTO/GRADE/PADRONIZADO_ID, EMPRESA_ID) só sem repetidos.
--   4. integracao_magento2_pagamento (principal) NOVA, só da web: de-para método de pagamento do Magento → tipo de
--                                              recebimento (e forma de pagamento opcional), único por empresa + método.
--   5. pedido_magento2 (principal)             NOVA, só da web: pedidos lidos da loja, único por empresa + entity_id,
--                                              ligado ao cad_orca (PEDIDO_ID), com situação e tentativas.
--   6. log_magento2 (xlog)                     NOVA, só da web: log das chamadas à loja (sem token nem dados pessoais).
--
-- Órfãos: nenhum vínculo é apagado. Sem chave estrangeira em campos que o desktop grava com 0.
-- Impacto no SAX desktop: nenhum no funcionamento (colunas novas aceitam nulo; o desktop não lê as tabelas novas; as
-- chaves únicas só impedem vínculo repetido, que o desktop não grava de propósito).
-- Reexecutável (CREATE TABLE IF NOT EXISTS; colunas e índices conferidos antes).
-- ==============================================================================

SET NAMES utf8;

-- 1. integracao_magento2 ------------------------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;

-- Repetidas por empresa (listadas; a chave única só é criada sem elas)
SELECT 'integracao_magento2: empresa repetida (chave unica NAO criada)' AS aviso, EMPRESA_ID, COUNT(*) AS qtd, GROUP_CONCAT(ID) AS ids
  FROM `${DB_PREFIX}_principal`.`integracao_magento2` GROUP BY EMPRESA_ID HAVING COUNT(*) > 1;

SET @repetidas := (SELECT COUNT(*) FROM (SELECT EMPRESA_ID FROM `${DB_PREFIX}_principal`.`integracao_magento2`
                    GROUP BY EMPRESA_ID HAVING COUNT(*) > 1) r);
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_magento2' AND INDEX_NAME = 'UNQ_INTEGRACAO_MAGENTO2_EMPRESA');
SET @sql := IF(@existe = 0 AND @repetidas = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_magento2` ADD UNIQUE KEY `UNQ_INTEGRACAO_MAGENTO2_EMPRESA` (`EMPRESA_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_magento2' AND COLUMN_NAME = 'PROCESSADO_POR');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_magento2` ADD COLUMN `PROCESSADO_POR` VARCHAR(10) DEFAULT NULL COMMENT ''SAX Web: WEB = a API processa a fila e importa os pedidos desta empresa (o desktop deve pular). NULL = desktop''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_magento2' AND COLUMN_NAME = 'AUTENTICACAO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_magento2` ADD COLUMN `AUTENTICACAO` VARCHAR(10) DEFAULT NULL COMMENT ''SAX Web: BEARER (token de integracao) ou OAUTH (OAuth 1.0a com as 4 chaves). NULL = token do desktop como Bearer''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_magento2' AND COLUMN_NAME = 'CREDENCIAIS_WEB');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_magento2` ADD COLUMN `CREDENCIAIS_WEB` TEXT COMMENT ''SAX Web: token e chaves OAuth cifrados pela API (AES-256-GCM, chave fora do banco)''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_magento2' AND COLUMN_NAME = 'WEBSITE_ID');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_magento2` ADD COLUMN `WEBSITE_ID` INT(10) DEFAULT NULL COMMENT ''SAX Web: website da loja ligado a esta empresa (pedidos e estoque)''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_magento2' AND COLUMN_NAME = 'MODO_ESTOQUE');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_magento2` ADD COLUMN `MODO_ESTOQUE` VARCHAR(10) DEFAULT NULL COMMENT ''SAX Web: MSI (source-items) ou LEGADO (stockItems). NULL = LEGADO''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_magento2' AND COLUMN_NAME = 'FONTE_ESTOQUE');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_magento2` ADD COLUMN `FONTE_ESTOQUE` VARCHAR(64) DEFAULT NULL COMMENT ''SAX Web: source_code do MSI que recebe o estoque (MODO_ESTOQUE = MSI)''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_magento2' AND COLUMN_NAME = 'ULTIMA_LEITURA_PEDIDOS');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_magento2` ADD COLUMN `ULTIMA_LEITURA_PEDIDOS` DATETIME DEFAULT NULL COMMENT ''SAX Web: maior updated_at (UTC, horario da loja) dos pedidos ja lidos''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_magento2' AND COLUMN_NAME = 'DATA_ALTERACAO_WEB');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_magento2` ADD COLUMN `DATA_ALTERACAO_WEB` DATETIME DEFAULT NULL COMMENT ''SAX Web: ultima gravacao da configuracao pela web''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 2 e 3 (principal). padronizado_magento2_ids e padronizado_magento2_filial ------------------------------------------
SELECT 'padronizado_magento2_ids: padronizado repetido na empresa (chave unica NAO criada)' AS aviso, PADRONIZADO_ID, EMPRESA_ID, COUNT(*) AS qtd
  FROM `${DB_PREFIX}_principal`.`padronizado_magento2_ids` GROUP BY PADRONIZADO_ID, EMPRESA_ID HAVING COUNT(*) > 1;
SET @repetidas := (SELECT COUNT(*) FROM (SELECT 1 FROM `${DB_PREFIX}_principal`.`padronizado_magento2_ids`
                    GROUP BY PADRONIZADO_ID, EMPRESA_ID HAVING COUNT(*) > 1) r);
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'padronizado_magento2_ids' AND INDEX_NAME = 'UNQ_PADRONIZADO_MAGENTO2_IDS');
SET @sql := IF(@existe = 0 AND @repetidas = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`padronizado_magento2_ids` ADD UNIQUE KEY `UNQ_PADRONIZADO_MAGENTO2_IDS` (`PADRONIZADO_ID`, `EMPRESA_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'padronizado_magento2_ids' AND INDEX_NAME = 'IDX_PADRONIZADO_MAGENTO2_SKU');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`padronizado_magento2_ids` ADD INDEX `IDX_PADRONIZADO_MAGENTO2_SKU` (`EMPRESA_ID`, `MAGENTO2_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SELECT 'padronizado_magento2_filial: padronizado repetido na empresa (chave unica NAO criada)' AS aviso, PADRONIZADO_ID, EMPRESA_ID, COUNT(*) AS qtd
  FROM `${DB_PREFIX}_principal`.`padronizado_magento2_filial` GROUP BY PADRONIZADO_ID, EMPRESA_ID HAVING COUNT(*) > 1;
SET @repetidas := (SELECT COUNT(*) FROM (SELECT 1 FROM `${DB_PREFIX}_principal`.`padronizado_magento2_filial`
                    GROUP BY PADRONIZADO_ID, EMPRESA_ID HAVING COUNT(*) > 1) r);
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'padronizado_magento2_filial' AND INDEX_NAME = 'UNQ_PADRONIZADO_MAGENTO2_FILIAL');
SET @sql := IF(@existe = 0 AND @repetidas = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`padronizado_magento2_filial` ADD UNIQUE KEY `UNQ_PADRONIZADO_MAGENTO2_FILIAL` (`PADRONIZADO_ID`, `EMPRESA_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 4. De-para método de pagamento do Magento → tipo de recebimento ------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`integracao_magento2_pagamento` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL,
  `METODO` varchar(100) NOT NULL COMMENT 'Código do método no Magento (payment.method), ex.: pagarme_creditcard, pix, checkmo',
  `DESCRICAO` varchar(100) DEFAULT NULL COMMENT 'Nome do método para o usuário',
  `TIPO_RECEBIMENTO_ID` int(10) DEFAULT NULL COMMENT 'tip_rece.CODIGO',
  `FORMA_PAGAMENTO_ID` int(10) DEFAULT NULL COMMENT 'Forma/condição de pagamento (opcional): prazos das parcelas',
  `USUARIO_ID` int(10) DEFAULT NULL,
  `DATA_ALTERACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_MAGENTO2_PAGAMENTO_METODO` (`EMPRESA_ID`, `METODO`),
  KEY `IDX_MAGENTO2_PAGAMENTO_TIPO` (`TIPO_RECEBIMENTO_ID`),
  KEY `IDX_MAGENTO2_PAGAMENTO_FORMA` (`FORMA_PAGAMENTO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Magento 2: de-para dos metodos de pagamento da loja (SAX Web)';

-- 5. Pedidos lidos da loja -----------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`pedido_magento2` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL,
  `ENTITY_ID` int(11) NOT NULL COMMENT 'Id interno do pedido no Magento (usado nas chamadas)',
  `INCREMENT_ID` varchar(50) NOT NULL DEFAULT '' COMMENT 'Número do pedido que o cliente vê',
  `PEDIDO_ID` int(10) DEFAULT NULL COMMENT 'cad_orca.CODIGO do pedido/orçamento gravado no SAX',
  `STATUS_MAGENTO` varchar(50) DEFAULT NULL,
  `METODO_PAGAMENTO` varchar(100) DEFAULT NULL,
  `UPDATED_AT_MAGENTO` datetime DEFAULT NULL COMMENT 'updated_at do pedido na última leitura (UTC da loja)',
  `SITUACAO` char(1) NOT NULL DEFAULT 'P' COMMENT 'P pendente, I importado, E erro, G ignorado, C cancelado',
  `PENDENCIA` varchar(200) DEFAULT NULL COMMENT 'Pendência para o usuário (ex.: Método de pagamento sem de-para)',
  `TENTATIVAS` tinyint(3) NOT NULL DEFAULT '0',
  `PROXIMA_TENTATIVA` datetime DEFAULT NULL,
  `MENSAGEM` text COMMENT 'Último erro',
  `DATA_CADASTRO` datetime NOT NULL,
  `DATA_ATUALIZACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PEDIDO_MAGENTO2_ENTITY` (`EMPRESA_ID`, `ENTITY_ID`),
  KEY `IDX_PEDIDO_MAGENTO2_PEDIDO` (`PEDIDO_ID`),
  KEY `IDX_PEDIDO_MAGENTO2_INCREMENT` (`EMPRESA_ID`, `INCREMENT_ID`),
  KEY `IDX_PEDIDO_MAGENTO2_SITUACAO` (`SITUACAO`, `PROXIMA_TENTATIVA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Magento 2: pedidos lidos da loja e vinculo com o cad_orca (SAX Web)';

-- 2 e 3 (publico). produto/grade _magento2_ids e _magento2_filial ---------------------------------------------------
USE `${DB_PREFIX}_publico`;

SELECT 'produto_magento2_ids: produto repetido na empresa (chave unica NAO criada)' AS aviso, PRODUTO_ID, EMPRESA_ID, COUNT(*) AS qtd
  FROM `${DB_PREFIX}_publico`.`produto_magento2_ids` GROUP BY PRODUTO_ID, EMPRESA_ID HAVING COUNT(*) > 1;
SET @repetidas := (SELECT COUNT(*) FROM (SELECT 1 FROM `${DB_PREFIX}_publico`.`produto_magento2_ids`
                    GROUP BY PRODUTO_ID, EMPRESA_ID HAVING COUNT(*) > 1) r);
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'produto_magento2_ids' AND INDEX_NAME = 'UNQ_PRODUTO_MAGENTO2_IDS');
SET @sql := IF(@existe = 0 AND @repetidas = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`produto_magento2_ids` ADD UNIQUE KEY `UNQ_PRODUTO_MAGENTO2_IDS` (`PRODUTO_ID`, `EMPRESA_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'produto_magento2_ids' AND INDEX_NAME = 'IDX_PRODUTO_MAGENTO2_SKU');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`produto_magento2_ids` ADD INDEX `IDX_PRODUTO_MAGENTO2_SKU` (`EMPRESA_ID`, `MAGENTO2_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SELECT 'grade_magento2_ids: grade repetida na empresa (chave unica NAO criada)' AS aviso, GRADE_ID, EMPRESA_ID, COUNT(*) AS qtd
  FROM `${DB_PREFIX}_publico`.`grade_magento2_ids` GROUP BY GRADE_ID, EMPRESA_ID HAVING COUNT(*) > 1;
SET @repetidas := (SELECT COUNT(*) FROM (SELECT 1 FROM `${DB_PREFIX}_publico`.`grade_magento2_ids`
                    GROUP BY GRADE_ID, EMPRESA_ID HAVING COUNT(*) > 1) r);
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'grade_magento2_ids' AND INDEX_NAME = 'UNQ_GRADE_MAGENTO2_IDS');
SET @sql := IF(@existe = 0 AND @repetidas = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`grade_magento2_ids` ADD UNIQUE KEY `UNQ_GRADE_MAGENTO2_IDS` (`GRADE_ID`, `EMPRESA_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'grade_magento2_ids' AND INDEX_NAME = 'IDX_GRADE_MAGENTO2_SKU');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`grade_magento2_ids` ADD INDEX `IDX_GRADE_MAGENTO2_SKU` (`EMPRESA_ID`, `MAGENTO2_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SELECT 'produto_magento2_filial: produto repetido na empresa (chave unica NAO criada)' AS aviso, PRODUTO_ID, EMPRESA_ID, COUNT(*) AS qtd
  FROM `${DB_PREFIX}_publico`.`produto_magento2_filial` GROUP BY PRODUTO_ID, EMPRESA_ID HAVING COUNT(*) > 1;
SET @repetidas := (SELECT COUNT(*) FROM (SELECT 1 FROM `${DB_PREFIX}_publico`.`produto_magento2_filial`
                    GROUP BY PRODUTO_ID, EMPRESA_ID HAVING COUNT(*) > 1) r);
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'produto_magento2_filial' AND INDEX_NAME = 'UNQ_PRODUTO_MAGENTO2_FILIAL');
SET @sql := IF(@existe = 0 AND @repetidas = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`produto_magento2_filial` ADD UNIQUE KEY `UNQ_PRODUTO_MAGENTO2_FILIAL` (`PRODUTO_ID`, `EMPRESA_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SELECT 'grade_magento2_filial: grade repetida na empresa (chave unica NAO criada)' AS aviso, GRADE_ID, EMPRESA_ID, COUNT(*) AS qtd
  FROM `${DB_PREFIX}_publico`.`grade_magento2_filial` GROUP BY GRADE_ID, EMPRESA_ID HAVING COUNT(*) > 1;
SET @repetidas := (SELECT COUNT(*) FROM (SELECT 1 FROM `${DB_PREFIX}_publico`.`grade_magento2_filial`
                    GROUP BY GRADE_ID, EMPRESA_ID HAVING COUNT(*) > 1) r);
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'grade_magento2_filial' AND INDEX_NAME = 'UNQ_GRADE_MAGENTO2_FILIAL');
SET @sql := IF(@existe = 0 AND @repetidas = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`grade_magento2_filial` ADD UNIQUE KEY `UNQ_GRADE_MAGENTO2_FILIAL` (`GRADE_ID`, `EMPRESA_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 6. Log das chamadas à loja (sem token nem dados pessoais; a API apaga o que passar de 30 dias) ---------------------
USE `${DB_PREFIX}_xlog`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_xlog`.`log_magento2` (
  `ID` bigint(20) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `DATA` datetime NOT NULL,
  `METODO` varchar(7) NOT NULL DEFAULT '',
  `ROTA` varchar(255) NOT NULL DEFAULT '' COMMENT 'Caminho chamado (sem a URL da loja e sem valores de filtros pessoais)',
  `STATUS` smallint(5) NOT NULL DEFAULT '0' COMMENT 'Status HTTP (0 = sem resposta)',
  `DURACAO_MS` int(10) NOT NULL DEFAULT '0',
  `TENTATIVA` tinyint(3) NOT NULL DEFAULT '1',
  `ORIGEM` varchar(30) DEFAULT NULL COMMENT 'testar, pedidos, estoque, preco...',
  `RESUMO` varchar(500) DEFAULT NULL COMMENT 'Mensagem de erro resumida (dados pessoais mascarados)',
  PRIMARY KEY (`ID`),
  KEY `IDX_LOG_MAGENTO2_EMPRESA` (`EMPRESA_ID`, `DATA`),
  KEY `IDX_LOG_MAGENTO2_DATA` (`DATA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Magento 2: log das chamadas a loja (SAX Web)';

-- 7. Etapa 2 (importação de pedidos, 19/11/2026): colunas novas da web, todas aceitando nulo ------------------------
USE `${DB_PREFIX}_principal`;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_magento2' AND COLUMN_NAME = 'VENDEDOR_PADRAO_ID');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_magento2` ADD COLUMN `VENDEDOR_PADRAO_ID` INT(10) DEFAULT NULL COMMENT ''SAX Web: vendedor dos pedidos da loja quando a loja nao esta em vendedores_sax_magento2''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_magento2' AND COLUMN_NAME = 'SETOR_PEDIDO_ID');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_magento2` ADD COLUMN `SETOR_PEDIDO_ID` INT(10) DEFAULT NULL COMMENT ''SAX Web: setor de estoque dos pedidos importados (vazio = 1o setor de integracao_magento2_setor_est)''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_magento2' AND COLUMN_NAME = 'TRANSPORTADORA_PADRAO_ID');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_magento2` ADD COLUMN `TRANSPORTADORA_PADRAO_ID` INT(10) DEFAULT NULL COMMENT ''SAX Web: transportadora quando o metodo de envio da loja nao tem cadastro (cad_forn.MAGENTO2_ID)''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_magento2' AND COLUMN_NAME = 'FRETE_PEDIDO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_magento2` ADD COLUMN `FRETE_PEDIDO` CHAR(1) DEFAULT NULL COMMENT ''SAX Web: modalidade do frete dos pedidos (C, F, T, R, D, S). NULL = C (CIF, como o desktop)''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_magento2' AND COLUMN_NAME = 'ATRIBUTO_DOCUMENTO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_magento2` ADD COLUMN `ATRIBUTO_DOCUMENTO` VARCHAR(60) DEFAULT NULL COMMENT ''SAX Web: atributo do cliente na loja com o CPF/CNPJ quando nao vem no taxvat nem no vat_id. NULL = cpf''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
USE `${DB_PREFIX}_principal`;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'pedido_magento2' AND COLUMN_NAME = 'STATE_MAGENTO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`pedido_magento2` ADD COLUMN `STATE_MAGENTO` VARCHAR(30) DEFAULT NULL COMMENT ''state do pedido na loja (new, processing, complete, canceled...)''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'pedido_magento2' AND COLUMN_NAME = 'CLIENTE_NOME');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`pedido_magento2` ADD COLUMN `CLIENTE_NOME` VARCHAR(100) DEFAULT NULL COMMENT ''Nome do cliente no pedido da loja''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'pedido_magento2' AND COLUMN_NAME = 'CLIENTE_DOCUMENTO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`pedido_magento2` ADD COLUMN `CLIENTE_DOCUMENTO` VARCHAR(20) DEFAULT NULL COMMENT ''CPF/CNPJ do cliente no pedido da loja''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'pedido_magento2' AND COLUMN_NAME = 'VALOR_TOTAL');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`pedido_magento2` ADD COLUMN `VALOR_TOTAL` DECIMAL(14,2) DEFAULT NULL COMMENT ''grand_total do pedido na loja''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'pedido_magento2' AND COLUMN_NAME = 'DATA_PEDIDO_MAGENTO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`pedido_magento2` ADD COLUMN `DATA_PEDIDO_MAGENTO` DATETIME DEFAULT NULL COMMENT ''created_at do pedido (UTC da loja)''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'pedido_magento2' AND COLUMN_NAME = 'VERSAO_PEDIDO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`pedido_magento2` ADD COLUMN `VERSAO_PEDIDO` VARCHAR(40) DEFAULT NULL COMMENT ''Versao do cad_orca ao importar (pedido_versao): diferente = alterado no SAX''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'pedido_magento2' AND COLUMN_NAME = 'RESUMO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`pedido_magento2` ADD COLUMN `RESUMO` MEDIUMTEXT COMMENT ''JSON resumido do pedido da loja (itens, totais, pagamento, entrega)''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'pedido_magento2' AND COLUMN_NAME = 'USUARIO_ID');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`pedido_magento2` ADD COLUMN `USUARIO_ID` INT(10) DEFAULT NULL COMMENT ''Ultimo usuario que reprocessou ou descartou''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 8. Etapas 3, 4 e 5 (20/11/2026): fila MAGENTO2 pela web (estoque, preço e situação de volta para a loja) -----------
--    integracao_magento2: opções do retorno à loja e da conferência noturna (todas aceitam nulo; o desktop não as lê).
--    pedido_magento2: o que já foi avisado à loja (nota, fatura, envio/rastreio, cancelamento), para a varredura da web
--    não enfileirar de novo. Nada é apagado.
USE `${DB_PREFIX}_principal`;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_magento2' AND COLUMN_NAME = 'ENVIAR_FATURA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_magento2` ADD COLUMN `ENVIAR_FATURA` CHAR(1) DEFAULT NULL COMMENT ''SAX Web: S = ao faturar o pedido no SAX cria a fatura (invoice) na loja. NULL = N''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_magento2' AND COLUMN_NAME = 'COMENTARIO_FATURADO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_magento2` ADD COLUMN `COMENTARIO_FATURADO` CHAR(1) DEFAULT NULL COMMENT ''SAX Web: S = ao faturar grava um comentario com a nota no pedido da loja. NULL = S''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_magento2' AND COLUMN_NAME = 'STATUS_FATURADO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_magento2` ADD COLUMN `STATUS_FATURADO` VARCHAR(50) DEFAULT NULL COMMENT ''SAX Web: status do pedido na loja junto com o comentario de faturado (vazio = nao muda)''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_magento2' AND COLUMN_NAME = 'NOTIFICAR_CLIENTE');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_magento2` ADD COLUMN `NOTIFICAR_CLIENTE` CHAR(1) DEFAULT NULL COMMENT ''SAX Web: S = a loja avisa o cliente por e-mail (fatura, envio e comentario). NULL = S''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_magento2' AND COLUMN_NAME = 'ENVIAR_RASTREIO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_magento2` ADD COLUMN `ENVIAR_RASTREIO` CHAR(1) DEFAULT NULL COMMENT ''SAX Web: S = envio (ship) com o codigo de rastreio na loja. NULL = S''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_magento2' AND COLUMN_NAME = 'ENVIAR_CANCELAMENTO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_magento2` ADD COLUMN `ENVIAR_CANCELAMENTO` CHAR(1) DEFAULT NULL COMMENT ''SAX Web: S = pedido cancelado no SAX e cancelado na loja. NULL = S''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_magento2' AND COLUMN_NAME = 'CONFERENCIA_NOTURNA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_magento2` ADD COLUMN `CONFERENCIA_NOTURNA` CHAR(1) DEFAULT NULL COMMENT ''SAX Web: S = reenvia de madrugada o estoque e o preco de todos os produtos ligados. NULL = N''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_magento2' AND COLUMN_NAME = 'ULTIMA_CONFERENCIA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_magento2` ADD COLUMN `ULTIMA_CONFERENCIA` DATETIME DEFAULT NULL COMMENT ''SAX Web: ultima conferencia noturna de estoque e preco''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'pedido_magento2' AND COLUMN_NAME = 'RETORNO_NOTA_ID');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`pedido_magento2` ADD COLUMN `RETORNO_NOTA_ID` INT(10) DEFAULT NULL COMMENT ''cad_nf.CODIGO da ultima nota avisada a loja (comentario/fatura)''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'pedido_magento2' AND COLUMN_NAME = 'RETORNO_FATURA_ID');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`pedido_magento2` ADD COLUMN `RETORNO_FATURA_ID` VARCHAR(30) DEFAULT NULL COMMENT ''Id da fatura (invoice) criada na loja''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'pedido_magento2' AND COLUMN_NAME = 'RETORNO_ENVIO_ID');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`pedido_magento2` ADD COLUMN `RETORNO_ENVIO_ID` VARCHAR(30) DEFAULT NULL COMMENT ''Id do envio (shipment) criado na loja''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'pedido_magento2' AND COLUMN_NAME = 'RETORNO_RASTREIO_ID');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`pedido_magento2` ADD COLUMN `RETORNO_RASTREIO_ID` INT(10) DEFAULT NULL COMMENT ''codigo_rastreamento.CODIGO do ultimo rastreio enviado''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'pedido_magento2' AND COLUMN_NAME = 'RETORNO_RASTREIO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`pedido_magento2` ADD COLUMN `RETORNO_RASTREIO` VARCHAR(60) DEFAULT NULL COMMENT ''Ultimo codigo de rastreio enviado a loja''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'pedido_magento2' AND COLUMN_NAME = 'RETORNO_CANCELADO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`pedido_magento2` ADD COLUMN `RETORNO_CANCELADO` DATETIME DEFAULT NULL COMMENT ''Quando o cancelamento do SAX foi enviado (ou descartado) para a loja''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'pedido_magento2' AND COLUMN_NAME = 'RETORNO_DATA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`pedido_magento2` ADD COLUMN `RETORNO_DATA` DATETIME DEFAULT NULL COMMENT ''Ultimo retorno (fatura, envio ou cancelamento) enviado a loja''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 9. Etapa 6 (20/11/2026): catálogo pela web (marca, categorias, produto simples, grade configurável e fotos) ----------
--    integracao_magento2: opções do catálogo (todas aceitam nulo; o desktop não as lê).
--    integracao_magento2_atributo (NOVA, só da web): característica da grade → código do atributo configurável na loja
--                                  (sem linha = procura pelo nome da característica, como o desktop).
--    magento2_vinculo (NOVA, só da web): código da marca (opção do atributo) e das categorias (grupo e subgrupo) na loja
--                                  POR EMPRESA (decisão 12; cad_pmar/cad_pgru/subgrupos.MAGENTO2_ID do desktop são globais).
--    magento2_foto (NOVA, só da web): foto do SAX (fotos_prod.CODIGO) já enviada a um SKU da loja, com o id na loja e o
--                                  hash do conteúdo, para enviar só as novas ou alteradas e remover as que saíram.
--    Nada é apagado; sem chave estrangeira.
USE `${DB_PREFIX}_principal`;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_magento2' AND COLUMN_NAME = 'CONJUNTO_ATRIBUTOS_ID');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_magento2` ADD COLUMN `CONJUNTO_ATRIBUTOS_ID` INT(10) DEFAULT NULL COMMENT ''SAX Web: conjunto de atributos (attribute_set_id) dos produtos criados na loja. NULL = nao cria produto novo''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_magento2' AND COLUMN_NAME = 'CATEGORIA_RAIZ_ID');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_magento2` ADD COLUMN `CATEGORIA_RAIZ_ID` INT(10) DEFAULT NULL COMMENT ''SAX Web: categoria da loja onde ficam os grupos do SAX. NULL = 2 (Default Category)''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_magento2' AND COLUMN_NAME = 'ENVIAR_FOTOS');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_magento2` ADD COLUMN `ENVIAR_FOTOS` CHAR(1) DEFAULT NULL COMMENT ''SAX Web: S = envia as fotos dos produtos (so as novas ou alteradas). NULL = S''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_magento2' AND COLUMN_NAME = 'ATRIBUTO_MARCA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_magento2` ADD COLUMN `ATRIBUTO_MARCA` VARCHAR(60) DEFAULT NULL COMMENT ''SAX Web: codigo do atributo da marca na loja. NULL = manufacturer''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_magento2' AND COLUMN_NAME = 'ATRIBUTO_LARGURA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_magento2` ADD COLUMN `ATRIBUTO_LARGURA` VARCHAR(60) DEFAULT NULL COMMENT ''SAX Web: codigo do atributo da largura na loja (vazio = nao envia). NULL = correios_width''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_magento2' AND COLUMN_NAME = 'ATRIBUTO_ALTURA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_magento2` ADD COLUMN `ATRIBUTO_ALTURA` VARCHAR(60) DEFAULT NULL COMMENT ''SAX Web: codigo do atributo da altura na loja (vazio = nao envia). NULL = correios_height''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_magento2' AND COLUMN_NAME = 'ATRIBUTO_COMPRIMENTO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_magento2` ADD COLUMN `ATRIBUTO_COMPRIMENTO` VARCHAR(60) DEFAULT NULL COMMENT ''SAX Web: codigo do atributo do comprimento na loja (vazio = nao envia). NULL = correios_depth''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_magento2' AND COLUMN_NAME = 'ATRIBUTO_CODIGO_BARRAS');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_magento2` ADD COLUMN `ATRIBUTO_CODIGO_BARRAS` VARCHAR(60) DEFAULT NULL COMMENT ''SAX Web: codigo do atributo do codigo de barras (Num. do fabricante) na loja (vazio = nao envia). NULL = codigo_de_barras''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`integracao_magento2_atributo` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL,
  `CARACTERISTICA_ID` int(10) NOT NULL COMMENT 'carac_grade.CODIGO',
  `ATRIBUTO` varchar(60) NOT NULL COMMENT 'Codigo do atributo (lista suspensa, escopo global) na loja',
  `USUARIO_ID` int(10) DEFAULT NULL,
  `DATA_ALTERACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_MAGENTO2_ATRIBUTO_CARAC` (`EMPRESA_ID`, `CARACTERISTICA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Magento 2: caracteristica da grade x atributo configuravel da loja (SAX Web)';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`magento2_vinculo` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL,
  `OBJETO` varchar(20) NOT NULL COMMENT 'MARCA (cad_pmar.CODIGO), GRUPO (cad_pgru.CODIGO) ou SUBGRUPO (subgrupos.ID)',
  `REGISTRO_ID` int(10) NOT NULL,
  `MAGENTO2_ID` varchar(50) NOT NULL COMMENT 'Opcao do atributo da marca ou id da categoria na loja',
  `DATA_ALTERACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_MAGENTO2_VINCULO` (`EMPRESA_ID`, `OBJETO`, `REGISTRO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Magento 2: codigos de marca e categorias na loja por empresa (SAX Web)';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`magento2_foto` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL,
  `SKU` varchar(64) NOT NULL COMMENT 'SKU da loja que recebeu a foto (produto, variacao ou grade)',
  `FOTO_ID` int(11) NOT NULL COMMENT 'fotos_prod.CODIGO',
  `ENTRY_ID` int(11) NOT NULL COMMENT 'Id da foto na galeria do produto na loja',
  `HASH` char(40) NOT NULL COMMENT 'SHA-1 do conteudo enviado',
  `POSICAO` int(5) NOT NULL DEFAULT '0',
  `DATA_ENVIO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_MAGENTO2_FOTO` (`EMPRESA_ID`, `SKU`, `FOTO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Magento 2: fotos do SAX ja enviadas a loja (SAX Web)';
