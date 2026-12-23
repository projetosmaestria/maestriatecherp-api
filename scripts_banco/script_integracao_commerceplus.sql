-- ==============================================================================
-- Integração Commerceplus no SAX Web (23/12/2026): configuração, pedidos, produto, estoque, preço, nota e rastreio
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Levantamento e decisões: api/docs/integracao_commerceplus/levantamento.md e decisoes.md
--
--   1. integracao_commerceplus (principal)     chave única em EMPRESA_ID — só é criada quando NÃO há empresa repetida
--                                              (repetidas são listadas e nada é apagado); colunas novas da web (todas
--                                              aceitam nulo; o desktop não as lê): PROCESSADO_POR (WEB = a API processa),
--                                              CREDENCIAIS_WEB (usuário, senha e FTP cifrados pela API), SETOR_PEDIDO_ID,
--                                              VENDEDOR_PADRAO_ID, FRETE_PEDIDO, INTEGRAR_ESTOQUE/PRECO/PRODUTO, ENVIAR_XML,
--                                              conferência noturna e DATA_ALTERACAO_WEB.
--   2. integracao_commerceplus_setor_e         chave única (INTEGRACAO_COMMERCEPLUS_ID, SETOR_ESTOQUE_ID) só sem repetidos
--                                              (o índice UNQ_ do desktop não é único).
--   3. produto_commerceplus_filial (publico)   chave única (PRODUTO_ID, EMPRESA_ID) só sem repetidos e índice
--                                              (EMPRESA_ID, PRODUTO_ID), que vale também na base com repetidos.
--      produto_commerceplus_ids (publico)      índices (EMPRESA_ID, COMMERCEPLUS_ID), para achar o produto pelo SKU do
--                                              item do pedido, e (PRODUTO_ID, EMPRESA_ID).
--      grade_commerceplus_ids (publico)        índice (EMPRESA_ID, COMMERCEPLUS_ID).
--      fornecedor_marketplaces_ids (publico)   índice (MARKETPLACE, MARKETPLACE_ID) para achar o intermediador do canal.
--   4. integracao_commerceplus_pagamento       NOVA, só da web: de-para instituição de pagamento da loja (CNPJ) → tipo de
--                                              recebimento (e forma de pagamento do SAX, opcional), única por empresa.
--   5. pedido_commerceplus (principal)         NOVA, só da web: pedidos lidos da loja, único por empresa + id do pedido,
--                                              ligado ao cad_orca (PEDIDO_ID), com situação, tentativas e o que já foi
--                                              devolvido à loja (nota, XML e rastreio).
--   6. log_commerceplus (xlog)                 NOVA, só da web: log das chamadas à loja (sem senha nem dados pessoais).
--
-- Órfãos: nenhum vínculo é apagado nem alterado. Sem chave estrangeira em campos que o desktop grava com 0.
-- Impacto no SAX desktop: nenhum no funcionamento (colunas novas aceitam nulo; o desktop não lê as tabelas novas; as
-- chaves únicas só impedem vínculo repetido, que o desktop não grava de propósito).
-- Reexecutável (CREATE TABLE IF NOT EXISTS; colunas e índices conferidos antes).
-- ==============================================================================

SET NAMES utf8;


-- 1. integracao_commerceplus --------------------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;

SELECT 'integracao_commerceplus: registro repetido (chave unica NAO criada)' AS aviso, EMPRESA_ID, COUNT(*) AS qtd
  FROM `${DB_PREFIX}_principal`.`integracao_commerceplus` GROUP BY EMPRESA_ID HAVING COUNT(*) > 1;
SET @repetidas := (SELECT COUNT(*) FROM (SELECT 1 FROM `${DB_PREFIX}_principal`.`integracao_commerceplus`
                    GROUP BY EMPRESA_ID HAVING COUNT(*) > 1) r);
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_commerceplus' AND INDEX_NAME = 'UNQ_INTEGRACAO_COMMERCEPLUS_EMPRESA');
SET @sql := IF(@existe = 0 AND @repetidas = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_commerceplus` ADD UNIQUE KEY `UNQ_INTEGRACAO_COMMERCEPLUS_EMPRESA` (`EMPRESA_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_commerceplus' AND COLUMN_NAME = 'PROCESSADO_POR');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_commerceplus` ADD COLUMN `PROCESSADO_POR` VARCHAR(10) DEFAULT NULL COMMENT ''SAX Web: WEB = a API importa os pedidos e processa a fila desta empresa. NULL = desktop''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_commerceplus' AND COLUMN_NAME = 'CREDENCIAIS_WEB');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_commerceplus` ADD COLUMN `CREDENCIAIS_WEB` TEXT COMMENT ''SAX Web: usuario, senha e acesso ao FTP cifrados pela API (AES-256-GCM, chave fora do banco). Os campos do desktop nao sao alterados''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_commerceplus' AND COLUMN_NAME = 'SETOR_PEDIDO_ID');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_commerceplus` ADD COLUMN `SETOR_PEDIDO_ID` INT(10) DEFAULT NULL COMMENT ''SAX Web: setor de estoque dos pedidos importados (vazio = 1o setor de integracao_commerceplus_setor_e; o desktop usava o setor 1)''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_commerceplus' AND COLUMN_NAME = 'VENDEDOR_PADRAO_ID');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_commerceplus` ADD COLUMN `VENDEDOR_PADRAO_ID` INT(10) DEFAULT NULL COMMENT ''SAX Web: vendedor dos pedidos importados (o desktop usava o usuario que sincronizou)''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_commerceplus' AND COLUMN_NAME = 'FRETE_PEDIDO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_commerceplus` ADD COLUMN `FRETE_PEDIDO` CHAR(1) DEFAULT NULL COMMENT ''SAX Web: modalidade do frete dos pedidos (C, F, T, R, D, S). NULL = C (CIF, como o desktop)''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_commerceplus' AND COLUMN_NAME = 'INTEGRAR_ESTOQUE');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_commerceplus` ADD COLUMN `INTEGRAR_ESTOQUE` CHAR(1) DEFAULT NULL COMMENT ''SAX Web: S = envia o estoque dos produtos ligados. NULL = S''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_commerceplus' AND COLUMN_NAME = 'INTEGRAR_PRECO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_commerceplus` ADD COLUMN `INTEGRAR_PRECO` CHAR(1) DEFAULT NULL COMMENT ''SAX Web: S = envia o preco dos produtos ligados. NULL = S''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_commerceplus' AND COLUMN_NAME = 'INTEGRAR_PRODUTO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_commerceplus` ADD COLUMN `INTEGRAR_PRODUTO` CHAR(1) DEFAULT NULL COMMENT ''SAX Web: S = envia o cadastro dos produtos ligados. NULL = S''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_commerceplus' AND COLUMN_NAME = 'ENVIAR_XML');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_commerceplus` ADD COLUMN `ENVIAR_XML` CHAR(1) DEFAULT NULL COMMENT ''SAX Web: S = envia o XML da nota ao pedido da loja. NULL = N''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_commerceplus' AND COLUMN_NAME = 'CONFERENCIA_NOTURNA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_commerceplus` ADD COLUMN `CONFERENCIA_NOTURNA` CHAR(1) DEFAULT NULL COMMENT ''SAX Web: S = reenvia de madrugada o estoque e o preco de todos os produtos ligados. NULL = N''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_commerceplus' AND COLUMN_NAME = 'ULTIMA_CONFERENCIA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_commerceplus` ADD COLUMN `ULTIMA_CONFERENCIA` DATETIME DEFAULT NULL COMMENT ''SAX Web: ultima conferencia de estoque e preco''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_commerceplus' AND COLUMN_NAME = 'DATA_ALTERACAO_WEB');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_commerceplus` ADD COLUMN `DATA_ALTERACAO_WEB` DATETIME DEFAULT NULL COMMENT ''SAX Web: ultima gravacao da configuracao pela web''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 2. Setores de estoque ------------------------------------------------------------------------------------------
SELECT 'integracao_commerceplus_setor_e: registro repetido (chave unica NAO criada)' AS aviso, INTEGRACAO_COMMERCEPLUS_ID, SETOR_ESTOQUE_ID, COUNT(*) AS qtd
  FROM `${DB_PREFIX}_principal`.`integracao_commerceplus_setor_e` GROUP BY INTEGRACAO_COMMERCEPLUS_ID, SETOR_ESTOQUE_ID HAVING COUNT(*) > 1;
SET @repetidas := (SELECT COUNT(*) FROM (SELECT 1 FROM `${DB_PREFIX}_principal`.`integracao_commerceplus_setor_e`
                    GROUP BY INTEGRACAO_COMMERCEPLUS_ID, SETOR_ESTOQUE_ID HAVING COUNT(*) > 1) r);
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_commerceplus_setor_e' AND INDEX_NAME = 'UNQ_COMMERCEPLUS_SETOR_EST');
SET @sql := IF(@existe = 0 AND @repetidas = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_commerceplus_setor_e` ADD UNIQUE KEY `UNQ_COMMERCEPLUS_SETOR_EST` (`INTEGRACAO_COMMERCEPLUS_ID`, `SETOR_ESTOQUE_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 4. De-para instituição de pagamento da loja → tipo de recebimento ----------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`integracao_commerceplus_pagamento` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL,
  `FORMA` varchar(20) NOT NULL COMMENT 'CNPJ da instituicao de pagamento na loja, so numeros (cnpjinstituicaopagamento)',
  `DESCRICAO` varchar(100) DEFAULT NULL COMMENT 'Nome da instituicao para o usuario',
  `TIPO_RECEBIMENTO_ID` int(10) DEFAULT NULL COMMENT 'tip_rece.CODIGO',
  `FORMA_PAGAMENTO_ID` int(10) DEFAULT NULL COMMENT 'Forma/condicao de pagamento do SAX (opcional): prazos das parcelas',
  `USUARIO_ID` int(10) DEFAULT NULL,
  `DATA_ALTERACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_COMMERCEPLUS_PAGAMENTO_FORMA` (`EMPRESA_ID`, `FORMA`),
  KEY `IDX_COMMERCEPLUS_PAGAMENTO_TIPO` (`TIPO_RECEBIMENTO_ID`),
  KEY `IDX_COMMERCEPLUS_PAGAMENTO_FPGT` (`FORMA_PAGAMENTO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Commerceplus: de-para das instituicoes de pagamento da loja (SAX Web)';

-- 5. Pedidos lidos da loja ----------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`pedido_commerceplus` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL,
  `NUMERO` varchar(40) NOT NULL COMMENT 'idpedido na loja (gravado tambem em cad_orca.ID_INTERNA, como o desktop)',
  `PEDIDO_ID` int(10) DEFAULT NULL COMMENT 'cad_orca.CODIGO do pedido/orcamento gravado no SAX',
  `STATUS_LOJA` varchar(40) DEFAULT NULL COMMENT 'status do pedido na loja na ultima vez em que foi tratado (NULL = ainda nao tratado)',
  `CANAL_VENDA` varchar(100) DEFAULT NULL COMMENT 'canal do pedido',
  `FORMA_PAGAMENTO` varchar(20) DEFAULT NULL COMMENT 'CNPJ da instituicao de pagamento (cnpjinstituicaopagamento)',
  `DATA_PEDIDO_LOJA` datetime DEFAULT NULL COMMENT 'data do pedido na loja',
  `CLIENTE_NOME` varchar(100) DEFAULT NULL,
  `CLIENTE_DOCUMENTO` varchar(20) DEFAULT NULL,
  `VALOR_TOTAL` decimal(14,2) DEFAULT NULL,
  `RESUMO` mediumtext COMMENT 'JSON resumido do pedido da loja (itens, totais, pagamento, entrega)',
  `SITUACAO` char(1) NOT NULL DEFAULT 'P' COMMENT 'P aguardando, I importado, E erro, G descartado',
  `PENDENCIA` varchar(200) DEFAULT NULL COMMENT 'Aviso para o usuario (ex.: instituicao de pagamento sem de-para, cancelado na loja)',
  `TENTATIVAS` tinyint(3) NOT NULL DEFAULT '0',
  `PROXIMA_TENTATIVA` datetime DEFAULT NULL,
  `MENSAGEM` text COMMENT 'Ultimo erro ou motivo da espera',
  `VERSAO_PEDIDO` varchar(40) DEFAULT NULL COMMENT 'Versao do cad_orca ao importar (pedido_versao): diferente = alterado no SAX',
  `ULTIMA_CONSULTA` datetime DEFAULT NULL COMMENT 'Ultima consulta do pedido na loja para saber se foi cancelado',
  `RETORNO_NOTA_ID` int(10) DEFAULT NULL COMMENT 'cad_nf.CODIGO da ultima nota avisada a loja',
  `RETORNO_XML_NOTA_ID` int(10) DEFAULT NULL COMMENT 'cad_nf.CODIGO da ultima nota com o XML enviado',
  `RETORNO_RASTREIO_ID` int(10) DEFAULT NULL COMMENT 'codigo_rastreamento.CODIGO avisado a loja',
  `RETORNO_RASTREIO` varchar(60) DEFAULT NULL COMMENT 'Codigo de rastreio avisado a loja',
  `RETORNO_STATUS` varchar(20) DEFAULT NULL COMMENT 'Ultima situacao avisada a loja: preparando, enviado ou entregue',
  `RETORNO_DATA` datetime DEFAULT NULL,
  `USUARIO_ID` int(10) DEFAULT NULL COMMENT 'Ultimo usuario que reprocessou ou descartou',
  `DATA_CADASTRO` datetime NOT NULL,
  `DATA_ATUALIZACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PEDIDO_COMMERCEPLUS_NUMERO` (`EMPRESA_ID`, `NUMERO`),
  KEY `IDX_PEDIDO_COMMERCEPLUS_PEDIDO` (`PEDIDO_ID`),
  KEY `IDX_PEDIDO_COMMERCEPLUS_SITUACAO` (`SITUACAO`, `PROXIMA_TENTATIVA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Commerceplus: pedidos lidos da loja e vinculo com o cad_orca (SAX Web)';


-- 3. Vínculos de produto e grade; canais de venda (publico) -------------------------------------------------------
USE `${DB_PREFIX}_publico`;

SELECT 'produto_commerceplus_filial: registro repetido (chave unica NAO criada)' AS aviso, PRODUTO_ID, EMPRESA_ID, COUNT(*) AS qtd
  FROM `${DB_PREFIX}_publico`.`produto_commerceplus_filial` GROUP BY PRODUTO_ID, EMPRESA_ID HAVING COUNT(*) > 1;
SET @repetidas := (SELECT COUNT(*) FROM (SELECT 1 FROM `${DB_PREFIX}_publico`.`produto_commerceplus_filial`
                    GROUP BY PRODUTO_ID, EMPRESA_ID HAVING COUNT(*) > 1) r);
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'produto_commerceplus_filial' AND INDEX_NAME = 'UNQ_PRODUTO_COMMERCEPLUS_FILIAL');
SET @sql := IF(@existe = 0 AND @repetidas = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`produto_commerceplus_filial` ADD UNIQUE KEY `UNQ_PRODUTO_COMMERCEPLUS_FILIAL` (`PRODUTO_ID`, `EMPRESA_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'produto_commerceplus_filial' AND INDEX_NAME = 'IDX_PRODUTO_COMMERCEPLUS_EMPRESA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`produto_commerceplus_filial` ADD INDEX `IDX_PRODUTO_COMMERCEPLUS_EMPRESA` (`EMPRESA_ID`, `PRODUTO_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'produto_commerceplus_ids' AND INDEX_NAME = 'IDX_PRODUTO_COMMERCEPLUS_CODIGO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`produto_commerceplus_ids` ADD INDEX `IDX_PRODUTO_COMMERCEPLUS_CODIGO` (`EMPRESA_ID`, `COMMERCEPLUS_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'produto_commerceplus_ids' AND INDEX_NAME = 'IDX_PRODUTO_COMMERCEPLUS_PRODUTO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`produto_commerceplus_ids` ADD INDEX `IDX_PRODUTO_COMMERCEPLUS_PRODUTO` (`PRODUTO_ID`, `EMPRESA_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'grade_commerceplus_ids' AND INDEX_NAME = 'IDX_GRADE_COMMERCEPLUS_CODIGO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`grade_commerceplus_ids` ADD INDEX `IDX_GRADE_COMMERCEPLUS_CODIGO` (`EMPRESA_ID`, `COMMERCEPLUS_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'fornecedor_marketplaces_ids' AND INDEX_NAME = 'IDX_FORNECEDOR_MARKETPLACE_CODIGO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`fornecedor_marketplaces_ids` ADD INDEX `IDX_FORNECEDOR_MARKETPLACE_CODIGO` (`MARKETPLACE`, `MARKETPLACE_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;


-- 6. Log das chamadas à loja (sem senha nem dados pessoais; a API apaga o que passar de 30 dias) ------------------
USE `${DB_PREFIX}_xlog`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_xlog`.`log_commerceplus` (
  `ID` bigint(20) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `DATA` datetime NOT NULL,
  `METODO` varchar(7) NOT NULL DEFAULT '',
  `ROTA` varchar(255) NOT NULL DEFAULT '' COMMENT 'Caminho chamado (sem a URL da loja)',
  `STATUS` smallint(5) NOT NULL DEFAULT '0' COMMENT 'Status HTTP (0 = sem resposta)',
  `DURACAO_MS` int(10) NOT NULL DEFAULT '0',
  `TENTATIVA` tinyint(3) NOT NULL DEFAULT '1',
  `ORIGEM` varchar(30) DEFAULT NULL COMMENT 'testar, pedidos, produto, estoque, preco, nota...',
  `RESUMO` varchar(500) DEFAULT NULL COMMENT 'Mensagem de erro resumida (dados pessoais mascarados)',
  PRIMARY KEY (`ID`),
  KEY `IDX_LOG_COMMERCEPLUS_EMPRESA` (`EMPRESA_ID`, `DATA`),
  KEY `IDX_LOG_COMMERCEPLUS_DATA` (`DATA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Commerceplus: log das chamadas a loja (SAX Web)';
