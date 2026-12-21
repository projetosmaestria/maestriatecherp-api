-- ==============================================================================
-- Integração SIS eCommerce no SAX Web (19/12/2026): configuração, pedidos e fila de estoque e preço
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Levantamento e decisões: api/docs/integracao_sisecommerce/levantamento.md e decisoes.md
--
--   1. integracao_sisecommerce (principal)     chave única em EMPRESA_ID — só é criada quando NÃO há empresa repetida
--                                              (repetidas são listadas e nada é apagado); colunas novas da web (todas
--                                              aceitam nulo; o desktop não as lê): PROCESSADO_POR (WEB = a API processa),
--                                              CREDENCIAIS_WEB (token cifrado pela API), SETOR_PEDIDO_ID, FRETE_PEDIDO,
--                                              INTEGRAR_PRECO, conferência noturna e DATA_ALTERACAO_WEB.
--   2. integracao_sisecommerce_setor_est        chave única (INTEGRACAO_SISECOMMERCE_ID, SETOR_ESTOQUE_ID) só sem repetidos
--                                              (o índice UNQ_ do desktop não é único).
--      vendedores_sax_sisecommerce             índice (INTEGRACAO_SISECOMMERCE_ID, SISECOMMERCE_ID) para o cupom/canal.
--   3. produto/grade/padronizado _sisecommerce_filial (publico): chave única (registro, EMPRESA_ID) só sem repetidos.
--      produto/grade/padronizado _sisecommerce_ids (publico): índice (EMPRESA_ID, SISECOMMERCE_ID) para achar o
--                                              produto pelo SKU do item do pedido.
--      fornecedor_marketplaces_ids (publico)   índice (MARKETPLACE, MARKETPLACE_ID) para achar o intermediador do canal.
--   4. integracao_sisecommerce_pagamento       NOVA, só da web: de-para forma de pagamento da loja → tipo de recebimento
--                                              (e forma de pagamento do SAX, opcional), única por empresa + forma.
--   5. pedido_sisecommerce (principal)         NOVA, só da web: pedidos lidos da loja, único por empresa + id do pedido,
--                                              ligado ao cad_orca (PEDIDO_ID), com situação e tentativas.
--   6. log_sisecommerce (xlog)                 NOVA, só da web: log das chamadas à loja (sem token nem dados pessoais).
--
-- Órfãos: nenhum vínculo é apagado nem alterado (os setores e os canais já têm chave estrangeira com cascata). Sem
-- chave estrangeira em campos que o desktop grava com 0.
-- Impacto no SAX desktop: nenhum no funcionamento (colunas novas aceitam nulo; o desktop não lê as tabelas novas; as
-- chaves únicas só impedem vínculo repetido, que o desktop não grava de propósito).
-- Reexecutável (CREATE TABLE IF NOT EXISTS; colunas e índices conferidos antes).
-- ==============================================================================

SET NAMES utf8;

-- 1. integracao_sisecommerce --------------------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;

SELECT 'integracao_sisecommerce: empresa repetida (chave unica NAO criada)' AS aviso, EMPRESA_ID, COUNT(*) AS qtd
  FROM `${DB_PREFIX}_principal`.`integracao_sisecommerce` GROUP BY EMPRESA_ID HAVING COUNT(*) > 1;
SET @repetidas := (SELECT COUNT(*) FROM (SELECT 1 FROM `${DB_PREFIX}_principal`.`integracao_sisecommerce`
                    GROUP BY EMPRESA_ID HAVING COUNT(*) > 1) r);
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_sisecommerce' AND INDEX_NAME = 'UNQ_INTEGRACAO_SISECOMMERCE_EMPRESA');
SET @sql := IF(@existe = 0 AND @repetidas = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_sisecommerce` ADD UNIQUE KEY `UNQ_INTEGRACAO_SISECOMMERCE_EMPRESA` (`EMPRESA_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_sisecommerce' AND COLUMN_NAME = 'PROCESSADO_POR');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_sisecommerce` ADD COLUMN `PROCESSADO_POR` VARCHAR(10) DEFAULT NULL COMMENT ''SAX Web: WEB = a API importa os pedidos e processa a fila desta empresa (o desktop deve pular). NULL = desktop''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_sisecommerce' AND COLUMN_NAME = 'CREDENCIAIS_WEB');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_sisecommerce` ADD COLUMN `CREDENCIAIS_WEB` TEXT COMMENT ''SAX Web: token cifrado pela API (AES-256-GCM, chave fora do banco). O TOKEN do desktop nao e alterado''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_sisecommerce' AND COLUMN_NAME = 'SETOR_PEDIDO_ID');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_sisecommerce` ADD COLUMN `SETOR_PEDIDO_ID` INT(10) DEFAULT NULL COMMENT ''SAX Web: setor de estoque dos pedidos importados (vazio = 1o setor de integracao_sisecommerce_setor_est; o desktop usava o setor 1)''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_sisecommerce' AND COLUMN_NAME = 'FRETE_PEDIDO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_sisecommerce` ADD COLUMN `FRETE_PEDIDO` CHAR(1) DEFAULT NULL COMMENT ''SAX Web: modalidade do frete dos pedidos (C, F, T, R, D, S). NULL = C (CIF, como o desktop)''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_sisecommerce' AND COLUMN_NAME = 'INTEGRAR_PRECO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_sisecommerce` ADD COLUMN `INTEGRAR_PRECO` CHAR(1) DEFAULT NULL COMMENT ''SAX Web: S = envia o preco dos produtos ligados. NULL = S''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_sisecommerce' AND COLUMN_NAME = 'CONFERENCIA_NOTURNA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_sisecommerce` ADD COLUMN `CONFERENCIA_NOTURNA` CHAR(1) DEFAULT NULL COMMENT ''SAX Web: S = reenvia de madrugada o estoque e o preco de todos os produtos ligados. NULL = N''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_sisecommerce' AND COLUMN_NAME = 'ULTIMA_CONFERENCIA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_sisecommerce` ADD COLUMN `ULTIMA_CONFERENCIA` DATETIME DEFAULT NULL COMMENT ''SAX Web: ultima conferencia de estoque e preco''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_sisecommerce' AND COLUMN_NAME = 'DATA_ALTERACAO_WEB');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_sisecommerce` ADD COLUMN `DATA_ALTERACAO_WEB` DATETIME DEFAULT NULL COMMENT ''SAX Web: ultima gravacao da configuracao pela web''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 2. Setores de estoque e vendedores (cupom/canal) -----------------------------------------------------------------
SELECT 'integracao_sisecommerce_setor_est: setor repetido na integracao (chave unica NAO criada)' AS aviso, INTEGRACAO_SISECOMMERCE_ID, SETOR_ESTOQUE_ID, COUNT(*) AS qtd
  FROM `${DB_PREFIX}_principal`.`integracao_sisecommerce_setor_est` GROUP BY INTEGRACAO_SISECOMMERCE_ID, SETOR_ESTOQUE_ID HAVING COUNT(*) > 1;
SET @repetidas := (SELECT COUNT(*) FROM (SELECT 1 FROM `${DB_PREFIX}_principal`.`integracao_sisecommerce_setor_est`
                    GROUP BY INTEGRACAO_SISECOMMERCE_ID, SETOR_ESTOQUE_ID HAVING COUNT(*) > 1) r);
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_sisecommerce_setor_est' AND INDEX_NAME = 'UNQ_SISECOMMERCE_SETOR_EST');
SET @sql := IF(@existe = 0 AND @repetidas = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_sisecommerce_setor_est` ADD UNIQUE KEY `UNQ_SISECOMMERCE_SETOR_EST` (`INTEGRACAO_SISECOMMERCE_ID`, `SETOR_ESTOQUE_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'vendedores_sax_sisecommerce' AND INDEX_NAME = 'IDX_VENDEDORES_SISECOMMERCE_CUPOM');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`vendedores_sax_sisecommerce` ADD INDEX `IDX_VENDEDORES_SISECOMMERCE_CUPOM` (`INTEGRACAO_SISECOMMERCE_ID`, `SISECOMMERCE_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 4. De-para forma de pagamento da loja → tipo de recebimento -----------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`integracao_sisecommerce_pagamento` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL,
  `FORMA` varchar(100) NOT NULL COMMENT 'Codigo da forma de pagamento na loja (pagamento.forma_de_pagamento_id)',
  `DESCRICAO` varchar(100) DEFAULT NULL COMMENT 'Nome da forma para o usuario (pagamento.forma_de_pagamento_nome)',
  `TIPO_RECEBIMENTO_ID` int(10) DEFAULT NULL COMMENT 'tip_rece.CODIGO',
  `FORMA_PAGAMENTO_ID` int(10) DEFAULT NULL COMMENT 'Forma/condicao de pagamento do SAX (opcional): prazos das parcelas',
  `USUARIO_ID` int(10) DEFAULT NULL,
  `DATA_ALTERACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_SISECOMMERCE_PAGAMENTO_FORMA` (`EMPRESA_ID`, `FORMA`),
  KEY `IDX_SISECOMMERCE_PAGAMENTO_TIPO` (`TIPO_RECEBIMENTO_ID`),
  KEY `IDX_SISECOMMERCE_PAGAMENTO_FPGT` (`FORMA_PAGAMENTO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SIS eCommerce: de-para das formas de pagamento da loja (SAX Web)';

-- 5. Pedidos lidos da loja ------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`pedido_sisecommerce` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL,
  `NUMERO` varchar(40) NOT NULL COMMENT 'id do pedido na loja (gravado tambem em cad_orca.ID_INTERNA, como o desktop)',
  `PEDIDO_ID` int(10) DEFAULT NULL COMMENT 'cad_orca.CODIGO do pedido/orcamento gravado no SAX',
  `STATUS_LOJA` int(10) DEFAULT NULL COMMENT 'status_codigo do pedido na ultima vez em que foi tratado (NULL = ainda nao tratado)',
  `CANAL_VENDA` varchar(100) DEFAULT NULL COMMENT 'canal_venda_nome (ou canal_venda_id) do pedido',
  `FORMA_PAGAMENTO` varchar(100) DEFAULT NULL COMMENT 'pagamento.forma_de_pagamento_id',
  `DATA_PEDIDO_LOJA` datetime DEFAULT NULL COMMENT 'data do pedido na loja',
  `CLIENTE_NOME` varchar(100) DEFAULT NULL,
  `CLIENTE_DOCUMENTO` varchar(20) DEFAULT NULL,
  `VALOR_TOTAL` decimal(14,2) DEFAULT NULL,
  `RESUMO` mediumtext COMMENT 'JSON resumido do pedido da loja (itens, totais, pagamento, entrega)',
  `SITUACAO` char(1) NOT NULL DEFAULT 'P' COMMENT 'P aguardando, I importado, E erro, G descartado',
  `PENDENCIA` varchar(200) DEFAULT NULL COMMENT 'Pendencia para o usuario (ex.: forma de pagamento sem de-para)',
  `TENTATIVAS` tinyint(3) NOT NULL DEFAULT '0',
  `PROXIMA_TENTATIVA` datetime DEFAULT NULL,
  `MENSAGEM` text COMMENT 'Ultimo erro',
  `VERSAO_PEDIDO` varchar(40) DEFAULT NULL COMMENT 'Versao do cad_orca ao importar (pedido_versao): diferente = alterado no SAX',
  `USUARIO_ID` int(10) DEFAULT NULL COMMENT 'Ultimo usuario que reprocessou ou descartou',
  `DATA_CADASTRO` datetime NOT NULL,
  `DATA_ATUALIZACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PEDIDO_SISECOMMERCE_NUMERO` (`EMPRESA_ID`, `NUMERO`),
  KEY `IDX_PEDIDO_SISECOMMERCE_PEDIDO` (`PEDIDO_ID`),
  KEY `IDX_PEDIDO_SISECOMMERCE_SITUACAO` (`SITUACAO`, `PROXIMA_TENTATIVA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SIS eCommerce: pedidos lidos da loja e vinculo com o cad_orca (SAX Web)';


-- 3. Vínculos de produto, grade e padronizado; canais de venda (publico) ------------------------------------------
USE `${DB_PREFIX}_publico`;

SELECT 'produto_sisecommerce_filial: produto repetido na empresa (chave unica NAO criada)' AS aviso, PRODUTO_ID, EMPRESA_ID, COUNT(*) AS qtd
  FROM `${DB_PREFIX}_publico`.`produto_sisecommerce_filial` GROUP BY PRODUTO_ID, EMPRESA_ID HAVING COUNT(*) > 1;
SET @repetidas := (SELECT COUNT(*) FROM (SELECT 1 FROM `${DB_PREFIX}_publico`.`produto_sisecommerce_filial`
                    GROUP BY PRODUTO_ID, EMPRESA_ID HAVING COUNT(*) > 1) r);
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'produto_sisecommerce_filial' AND INDEX_NAME = 'UNQ_PRODUTO_SISECOMMERCE_FILIAL');
SET @sql := IF(@existe = 0 AND @repetidas = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`produto_sisecommerce_filial` ADD UNIQUE KEY `UNQ_PRODUTO_SISECOMMERCE_FILIAL` (`PRODUTO_ID`, `EMPRESA_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SELECT 'grade_sisecommerce_filial: grade repetido na empresa (chave unica NAO criada)' AS aviso, GRADE_ID, EMPRESA_ID, COUNT(*) AS qtd
  FROM `${DB_PREFIX}_publico`.`grade_sisecommerce_filial` GROUP BY GRADE_ID, EMPRESA_ID HAVING COUNT(*) > 1;
SET @repetidas := (SELECT COUNT(*) FROM (SELECT 1 FROM `${DB_PREFIX}_publico`.`grade_sisecommerce_filial`
                    GROUP BY GRADE_ID, EMPRESA_ID HAVING COUNT(*) > 1) r);
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'grade_sisecommerce_filial' AND INDEX_NAME = 'UNQ_GRADE_SISECOMMERCE_FILIAL');
SET @sql := IF(@existe = 0 AND @repetidas = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`grade_sisecommerce_filial` ADD UNIQUE KEY `UNQ_GRADE_SISECOMMERCE_FILIAL` (`GRADE_ID`, `EMPRESA_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SELECT 'padronizado_sisecommerce_filial: padronizado repetido na empresa (chave unica NAO criada)' AS aviso, PADRONIZADO_ID, EMPRESA_ID, COUNT(*) AS qtd
  FROM `${DB_PREFIX}_publico`.`padronizado_sisecommerce_filial` GROUP BY PADRONIZADO_ID, EMPRESA_ID HAVING COUNT(*) > 1;
SET @repetidas := (SELECT COUNT(*) FROM (SELECT 1 FROM `${DB_PREFIX}_publico`.`padronizado_sisecommerce_filial`
                    GROUP BY PADRONIZADO_ID, EMPRESA_ID HAVING COUNT(*) > 1) r);
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'padronizado_sisecommerce_filial' AND INDEX_NAME = 'UNQ_PADRONIZADO_SISECOMMERCE_FILIAL');
SET @sql := IF(@existe = 0 AND @repetidas = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`padronizado_sisecommerce_filial` ADD UNIQUE KEY `UNQ_PADRONIZADO_SISECOMMERCE_FILIAL` (`PADRONIZADO_ID`, `EMPRESA_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'produto_sisecommerce_ids' AND INDEX_NAME = 'IDX_PRODUTO_SISECOMMERCE_CODIGO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`produto_sisecommerce_ids` ADD INDEX `IDX_PRODUTO_SISECOMMERCE_CODIGO` (`EMPRESA_ID`, `SISECOMMERCE_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'grade_sisecommerce_ids' AND INDEX_NAME = 'IDX_GRADE_SISECOMMERCE_CODIGO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`grade_sisecommerce_ids` ADD INDEX `IDX_GRADE_SISECOMMERCE_CODIGO` (`EMPRESA_ID`, `SISECOMMERCE_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'padronizado_sisecommerce_ids' AND INDEX_NAME = 'IDX_PADRONIZADO_SISECOMMERCE_CODIGO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`padronizado_sisecommerce_ids` ADD INDEX `IDX_PADRONIZADO_SISECOMMERCE_CODIGO` (`EMPRESA_ID`, `SISECOMMERCE_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'fornecedor_marketplaces_ids' AND INDEX_NAME = 'IDX_FORNECEDOR_MARKETPLACE_CODIGO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`fornecedor_marketplaces_ids` ADD INDEX `IDX_FORNECEDOR_MARKETPLACE_CODIGO` (`MARKETPLACE`, `MARKETPLACE_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 6. Log das chamadas à loja (sem token nem dados pessoais; a API apaga o que passar de 30 dias) ----------------------
USE `${DB_PREFIX}_xlog`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_xlog`.`log_sisecommerce` (
  `ID` bigint(20) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `DATA` datetime NOT NULL,
  `METODO` varchar(7) NOT NULL DEFAULT '',
  `ROTA` varchar(255) NOT NULL DEFAULT '' COMMENT 'Caminho chamado (sem a URL da loja)',
  `STATUS` smallint(5) NOT NULL DEFAULT '0' COMMENT 'Status HTTP (0 = sem resposta)',
  `DURACAO_MS` int(10) NOT NULL DEFAULT '0',
  `TENTATIVA` tinyint(3) NOT NULL DEFAULT '1',
  `ORIGEM` varchar(30) DEFAULT NULL COMMENT 'testar, pedidos, estoque, preco...',
  `RESUMO` varchar(500) DEFAULT NULL COMMENT 'Mensagem de erro resumida (dados pessoais mascarados)',
  PRIMARY KEY (`ID`),
  KEY `IDX_LOG_SISECOMMERCE_EMPRESA` (`EMPRESA_ID`, `DATA`),
  KEY `IDX_LOG_SISECOMMERCE_DATA` (`DATA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SIS eCommerce: log das chamadas a loja (SAX Web)';
