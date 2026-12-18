-- ==============================================================================
-- Integração Loja Integrada no SAX Web (17/12/2026): banco, configuração, pedidos, fila e retorno à loja
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Levantamento e decisões: api/docs/integracao_lojaintegrada/levantamento.md e decisoes.md
--
--   1. integracao_lojaintegrada (principal)    chave única em EMPRESA_ID — só é criada quando NÃO há empresa repetida
--                                              (repetidas são listadas e nada é apagado); colunas novas da web (todas
--                                              aceitam nulo; o desktop não as lê): PROCESSADO_POR (WEB = a API processa),
--                                              CREDENCIAIS_WEB (chave da API e da aplicação cifradas pela API),
--                                              SETOR_PEDIDO_ID, TRANSPORTADORA_PADRAO_ID, FRETE_PEDIDO, opções do retorno
--                                              à loja, conferência noturna e DATA_ALTERACAO_WEB.
--   2. integracao_lojaintegrada_set_es         chave única (INTEGRACAO_LOJAINTEGRADA_ID, SETOR_ESTOQUE_ID) só sem repetidos
--                                              (o índice UNQ_ do desktop não é único).
--      vendedores_sax_lojaintegrada            índice (INTEGRACAO_LOJAINTEGRADA_ID, LOJAINTEGRADA_ID) para o cupom.
--   3. produto/padronizado _lojaintegrada_filial (publico): chave única (PRODUTO/PADRONIZADO_ID, EMPRESA_ID) só sem
--                                              repetidos. grade_lojaintegrada_filial: criada se faltar (o desktop a lê
--                                              em Grades > Integrações > Loja Integrada e quebrava sem ela).
--      produto/grade/padronizado _lojaintegrada_ids (publico): índice (EMPRESA_ID, LOJAINTEGRADA_ID) para achar o
--                                              produto pelo código do item do pedido.
--   4. integracao_lojaintegrada_pagamento      NOVA, só da web: de-para forma de pagamento da loja → tipo de recebimento
--                                              (e forma de pagamento do SAX, opcional), única por empresa + forma.
--   5. pedido_lojaintegrada (principal)        NOVA, só da web: pedidos lidos da loja, único por empresa + número,
--                                              ligado ao cad_orca (PEDIDO_ID), com situação, tentativas e o retorno.
--   6. log_lojaintegrada (xlog)                NOVA, só da web: log das chamadas à loja (sem chaves nem dados pessoais).
--
-- Órfãos: nenhum vínculo é apagado. Sem chave estrangeira em campos que o desktop grava com 0.
-- Impacto no SAX desktop: nenhum no funcionamento (colunas novas aceitam nulo; o desktop não lê as tabelas novas; as
-- chaves únicas só impedem vínculo repetido, que o desktop não grava de propósito; a tabela de grade passa a existir).
-- Reexecutável (CREATE TABLE IF NOT EXISTS; colunas e índices conferidos antes).
-- ==============================================================================

SET NAMES utf8;

-- 1. integracao_lojaintegrada -------------------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;

SELECT 'integracao_lojaintegrada: empresa repetida (chave unica NAO criada)' AS aviso, EMPRESA_ID, COUNT(*) AS qtd, GROUP_CONCAT(ID) AS ids
  FROM `${DB_PREFIX}_principal`.`integracao_lojaintegrada` GROUP BY EMPRESA_ID HAVING COUNT(*) > 1;
SET @repetidas := (SELECT COUNT(*) FROM (SELECT EMPRESA_ID FROM `${DB_PREFIX}_principal`.`integracao_lojaintegrada`
                    GROUP BY EMPRESA_ID HAVING COUNT(*) > 1) r);
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_lojaintegrada' AND INDEX_NAME = 'UNQ_INTEGRACAO_LOJAINTEGRADA_EMPRESA');
SET @sql := IF(@existe = 0 AND @repetidas = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_lojaintegrada` ADD UNIQUE KEY `UNQ_INTEGRACAO_LOJAINTEGRADA_EMPRESA` (`EMPRESA_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_lojaintegrada' AND COLUMN_NAME = 'PROCESSADO_POR');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_lojaintegrada` ADD COLUMN `PROCESSADO_POR` VARCHAR(10) DEFAULT NULL COMMENT ''SAX Web: WEB = a API importa os pedidos e processa a fila desta empresa (o desktop deve pular). NULL = desktop''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_lojaintegrada' AND COLUMN_NAME = 'CREDENCIAIS_WEB');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_lojaintegrada` ADD COLUMN `CREDENCIAIS_WEB` TEXT COMMENT ''SAX Web: chave da API e chave da aplicacao cifradas pela API (AES-256-GCM, chave fora do banco)''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_lojaintegrada' AND COLUMN_NAME = 'SETOR_PEDIDO_ID');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_lojaintegrada` ADD COLUMN `SETOR_PEDIDO_ID` INT(10) DEFAULT NULL COMMENT ''SAX Web: setor de estoque dos pedidos importados (vazio = 1o setor de integracao_lojaintegrada_set_es)''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_lojaintegrada' AND COLUMN_NAME = 'TRANSPORTADORA_PADRAO_ID');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_lojaintegrada` ADD COLUMN `TRANSPORTADORA_PADRAO_ID` INT(10) DEFAULT NULL COMMENT ''SAX Web: transportadora quando a forma de envio da loja nao tem cadastro (cad_forn.LOJAINTEGRADA_ID) nem estado''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_lojaintegrada' AND COLUMN_NAME = 'FRETE_PEDIDO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_lojaintegrada` ADD COLUMN `FRETE_PEDIDO` CHAR(1) DEFAULT NULL COMMENT ''SAX Web: modalidade do frete dos pedidos (C, F, T, R, D, S). NULL = C (CIF, como o desktop)''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_lojaintegrada' AND COLUMN_NAME = 'IMPORTAR_EM_ANALISE');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_lojaintegrada` ADD COLUMN `IMPORTAR_EM_ANALISE` CHAR(1) DEFAULT NULL COMMENT ''SAX Web: S = pedido com pagamento em analise entra como orcamento (junto com aguardando pagamento). NULL = S''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_lojaintegrada' AND COLUMN_NAME = 'INTEGRAR_ESTOQUE');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_lojaintegrada` ADD COLUMN `INTEGRAR_ESTOQUE` CHAR(1) DEFAULT NULL COMMENT ''SAX Web: S = envia o estoque dos produtos ligados. NULL = S''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_lojaintegrada' AND COLUMN_NAME = 'INTEGRAR_PRECO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_lojaintegrada` ADD COLUMN `INTEGRAR_PRECO` CHAR(1) DEFAULT NULL COMMENT ''SAX Web: S = envia o preco (cheio, promocional e custo) dos produtos ligados. NULL = S''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_lojaintegrada' AND COLUMN_NAME = 'ENVIAR_CUSTO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_lojaintegrada` ADD COLUMN `ENVIAR_CUSTO` CHAR(1) DEFAULT NULL COMMENT ''SAX Web: S = envia o custo medio junto com o preco (o desktop enviava). NULL = S''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_lojaintegrada' AND COLUMN_NAME = 'ENVIAR_NOTA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_lojaintegrada` ADD COLUMN `ENVIAR_NOTA` CHAR(1) DEFAULT NULL COMMENT ''SAX Web: S = informa a NF-e autorizada no pedido da loja. NULL = S''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_lojaintegrada' AND COLUMN_NAME = 'SITUACAO_FATURADO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_lojaintegrada` ADD COLUMN `SITUACAO_FATURADO` VARCHAR(50) DEFAULT NULL COMMENT ''SAX Web: situacao do pedido na loja ao autorizar a nota (ex.: pedido_em_separacao, vazio = nao muda)''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_lojaintegrada' AND COLUMN_NAME = 'ENVIAR_RASTREIO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_lojaintegrada` ADD COLUMN `ENVIAR_RASTREIO` CHAR(1) DEFAULT NULL COMMENT ''SAX Web: S = envia o codigo de rastreio e a situacao pedido_enviado/pedido_entregue. NULL = S''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_lojaintegrada' AND COLUMN_NAME = 'ENVIAR_CANCELAMENTO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_lojaintegrada` ADD COLUMN `ENVIAR_CANCELAMENTO` CHAR(1) DEFAULT NULL COMMENT ''SAX Web: S = pedido cancelado no SAX vira pedido_cancelado na loja. NULL = S''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_lojaintegrada' AND COLUMN_NAME = 'CONFERENCIA_NOTURNA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_lojaintegrada` ADD COLUMN `CONFERENCIA_NOTURNA` CHAR(1) DEFAULT NULL COMMENT ''SAX Web: S = reenvia de madrugada o estoque e o preco de todos os produtos ligados. NULL = N''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_lojaintegrada' AND COLUMN_NAME = 'ULTIMA_CONFERENCIA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_lojaintegrada` ADD COLUMN `ULTIMA_CONFERENCIA` DATETIME DEFAULT NULL COMMENT ''SAX Web: ultima conferencia noturna de estoque e preco''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_lojaintegrada' AND COLUMN_NAME = 'DATA_ALTERACAO_WEB');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_lojaintegrada` ADD COLUMN `DATA_ALTERACAO_WEB` DATETIME DEFAULT NULL COMMENT ''SAX Web: ultima gravacao da configuracao pela web''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 2. Setores de estoque e vendedores (cupom) ----------------------------------------------------------------------
SELECT 'integracao_lojaintegrada_set_es: setor repetido na integracao (chave unica NAO criada)' AS aviso, INTEGRACAO_LOJAINTEGRADA_ID, SETOR_ESTOQUE_ID, COUNT(*) AS qtd
  FROM `${DB_PREFIX}_principal`.`integracao_lojaintegrada_set_es` GROUP BY INTEGRACAO_LOJAINTEGRADA_ID, SETOR_ESTOQUE_ID HAVING COUNT(*) > 1;
SET @repetidas := (SELECT COUNT(*) FROM (SELECT 1 FROM `${DB_PREFIX}_principal`.`integracao_lojaintegrada_set_es`
                    GROUP BY INTEGRACAO_LOJAINTEGRADA_ID, SETOR_ESTOQUE_ID HAVING COUNT(*) > 1) r);
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_lojaintegrada_set_es' AND INDEX_NAME = 'UNQ_LOJAINTEGRADA_SET_ES');
SET @sql := IF(@existe = 0 AND @repetidas = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_lojaintegrada_set_es` ADD UNIQUE KEY `UNQ_LOJAINTEGRADA_SET_ES` (`INTEGRACAO_LOJAINTEGRADA_ID`, `SETOR_ESTOQUE_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'vendedores_sax_lojaintegrada' AND INDEX_NAME = 'IDX_VENDEDORES_LOJAINTEGRADA_CUPOM');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`vendedores_sax_lojaintegrada` ADD INDEX `IDX_VENDEDORES_LOJAINTEGRADA_CUPOM` (`INTEGRACAO_LOJAINTEGRADA_ID`, `LOJAINTEGRADA_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 4. De-para forma de pagamento da loja → tipo de recebimento -----------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`integracao_lojaintegrada_pagamento` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL,
  `FORMA` varchar(100) NOT NULL COMMENT 'Codigo da forma de pagamento na loja (pagamentos[].forma_pagamento.codigo), ex.: pagali-cartao, pix, boleto',
  `DESCRICAO` varchar(100) DEFAULT NULL COMMENT 'Nome da forma para o usuario',
  `TIPO_RECEBIMENTO_ID` int(10) DEFAULT NULL COMMENT 'tip_rece.CODIGO',
  `FORMA_PAGAMENTO_ID` int(10) DEFAULT NULL COMMENT 'Forma/condicao de pagamento do SAX (opcional): prazos das parcelas',
  `USUARIO_ID` int(10) DEFAULT NULL,
  `DATA_ALTERACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_LOJAINTEGRADA_PAGAMENTO_FORMA` (`EMPRESA_ID`, `FORMA`),
  KEY `IDX_LOJAINTEGRADA_PAGAMENTO_TIPO` (`TIPO_RECEBIMENTO_ID`),
  KEY `IDX_LOJAINTEGRADA_PAGAMENTO_FPGT` (`FORMA_PAGAMENTO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Loja Integrada: de-para das formas de pagamento da loja (SAX Web)';

-- 5. Pedidos lidos da loja ------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`pedido_lojaintegrada` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL,
  `NUMERO` bigint(20) NOT NULL COMMENT 'Numero do pedido na loja (usado nas chamadas e visto pelo cliente)',
  `PEDIDO_ID` int(10) DEFAULT NULL COMMENT 'cad_orca.CODIGO do pedido/orcamento gravado no SAX',
  `SITUACAO_LOJA` varchar(50) DEFAULT NULL COMMENT 'situacao.codigo do pedido na loja (aguardando_pagamento, pedido_pago...)',
  `FORMA_PAGAMENTO` varchar(100) DEFAULT NULL COMMENT 'forma_pagamento.codigo do 1o pagamento',
  `ENVIO_ID` int(11) DEFAULT NULL COMMENT 'envios[0].id (usado para mandar o rastreio)',
  `DATA_MODIFICACAO_LOJA` datetime DEFAULT NULL COMMENT 'data_modificacao do pedido na ultima leitura (horario da loja)',
  `DATA_PEDIDO_LOJA` datetime DEFAULT NULL COMMENT 'data_criacao do pedido na loja',
  `CLIENTE_NOME` varchar(100) DEFAULT NULL,
  `CLIENTE_DOCUMENTO` varchar(20) DEFAULT NULL,
  `VALOR_TOTAL` decimal(14,2) DEFAULT NULL,
  `RESUMO` mediumtext COMMENT 'JSON resumido do pedido da loja (itens, totais, pagamento, entrega)',
  `SITUACAO` char(1) NOT NULL DEFAULT 'P' COMMENT 'P aguardando, I importado, E erro, G descartado, C cancelado',
  `PENDENCIA` varchar(200) DEFAULT NULL COMMENT 'Pendencia para o usuario (ex.: forma de pagamento sem de-para)',
  `TENTATIVAS` tinyint(3) NOT NULL DEFAULT '0',
  `PROXIMA_TENTATIVA` datetime DEFAULT NULL,
  `MENSAGEM` text COMMENT 'Ultimo erro',
  `VERSAO_PEDIDO` varchar(40) DEFAULT NULL COMMENT 'Versao do cad_orca ao importar (pedido_versao): diferente = alterado no SAX',
  `USUARIO_ID` int(10) DEFAULT NULL COMMENT 'Ultimo usuario que reprocessou ou descartou',
  `RETORNO_NOTA_ID` int(10) DEFAULT NULL COMMENT 'cad_nf.CODIGO da ultima nota informada a loja',
  `RETORNO_RASTREIO_ID` int(10) DEFAULT NULL COMMENT 'codigo_rastreamento.CODIGO do ultimo rastreio enviado',
  `RETORNO_RASTREIO` varchar(60) DEFAULT NULL COMMENT 'Ultimo codigo de rastreio enviado a loja',
  `RETORNO_SITUACAO` varchar(50) DEFAULT NULL COMMENT 'Ultima situacao enviada a loja pelo SAX',
  `RETORNO_DATA` datetime DEFAULT NULL COMMENT 'Ultimo retorno enviado a loja',
  `DATA_CADASTRO` datetime NOT NULL,
  `DATA_ATUALIZACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PEDIDO_LOJAINTEGRADA_NUMERO` (`EMPRESA_ID`, `NUMERO`),
  KEY `IDX_PEDIDO_LOJAINTEGRADA_PEDIDO` (`PEDIDO_ID`),
  KEY `IDX_PEDIDO_LOJAINTEGRADA_SITUACAO` (`SITUACAO`, `PROXIMA_TENTATIVA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Loja Integrada: pedidos lidos da loja e vinculo com o cad_orca (SAX Web)';

-- 3. Vínculos de produto, grade e padronizado (publico) -------------------------------------------------------------
USE `${DB_PREFIX}_publico`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_publico`.`grade_lojaintegrada_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `GRADE_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `INTEGRAR_LOJAINTEGRADA` enum('S','N') NOT NULL DEFAULT 'N',
  `PRAZO_ADICIONAL` int(3) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_GRADE_LOJAINTEGRADA_FILIAL` (`GRADE_ID`, `EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;

SELECT 'produto_lojaintegrada_filial: produto repetido na empresa (chave unica NAO criada)' AS aviso, PRODUTO_ID, EMPRESA_ID, COUNT(*) AS qtd
  FROM `${DB_PREFIX}_publico`.`produto_lojaintegrada_filial` GROUP BY PRODUTO_ID, EMPRESA_ID HAVING COUNT(*) > 1;
SET @repetidas := (SELECT COUNT(*) FROM (SELECT 1 FROM `${DB_PREFIX}_publico`.`produto_lojaintegrada_filial`
                    GROUP BY PRODUTO_ID, EMPRESA_ID HAVING COUNT(*) > 1) r);
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'produto_lojaintegrada_filial' AND INDEX_NAME = 'UNQ_PRODUTO_LOJAINTEGRADA_FILIAL');
SET @sql := IF(@existe = 0 AND @repetidas = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`produto_lojaintegrada_filial` ADD UNIQUE KEY `UNQ_PRODUTO_LOJAINTEGRADA_FILIAL` (`PRODUTO_ID`, `EMPRESA_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SELECT 'padronizado_lojaintegrada_filial: padronizado repetido na empresa (chave unica NAO criada)' AS aviso, PADRONIZADO_ID, EMPRESA_ID, COUNT(*) AS qtd
  FROM `${DB_PREFIX}_publico`.`padronizado_lojaintegrada_filial` GROUP BY PADRONIZADO_ID, EMPRESA_ID HAVING COUNT(*) > 1;
SET @repetidas := (SELECT COUNT(*) FROM (SELECT 1 FROM `${DB_PREFIX}_publico`.`padronizado_lojaintegrada_filial`
                    GROUP BY PADRONIZADO_ID, EMPRESA_ID HAVING COUNT(*) > 1) r);
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'padronizado_lojaintegrada_filial' AND INDEX_NAME = 'UNQ_PADRONIZADO_LOJAINTEGRADA_FILIAL');
SET @sql := IF(@existe = 0 AND @repetidas = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`padronizado_lojaintegrada_filial` ADD UNIQUE KEY `UNQ_PADRONIZADO_LOJAINTEGRADA_FILIAL` (`PADRONIZADO_ID`, `EMPRESA_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'produto_lojaintegrada_ids' AND INDEX_NAME = 'IDX_PRODUTO_LOJAINTEGRADA_CODIGO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`produto_lojaintegrada_ids` ADD INDEX `IDX_PRODUTO_LOJAINTEGRADA_CODIGO` (`EMPRESA_ID`, `LOJAINTEGRADA_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'grade_lojaintegrada_ids' AND INDEX_NAME = 'IDX_GRADE_LOJAINTEGRADA_CODIGO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`grade_lojaintegrada_ids` ADD INDEX `IDX_GRADE_LOJAINTEGRADA_CODIGO` (`EMPRESA_ID`, `LOJAINTEGRADA_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'padronizado_lojaintegrada_ids' AND INDEX_NAME = 'IDX_PADRONIZADO_LOJAINTEGRADA_CODIGO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`padronizado_lojaintegrada_ids` ADD INDEX `IDX_PADRONIZADO_LOJAINTEGRADA_CODIGO` (`EMPRESA_ID`, `LOJAINTEGRADA_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 6. Log das chamadas à loja (sem chaves nem dados pessoais; a API apaga o que passar de 30 dias) ---------------------
USE `${DB_PREFIX}_xlog`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_xlog`.`log_lojaintegrada` (
  `ID` bigint(20) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `DATA` datetime NOT NULL,
  `METODO` varchar(7) NOT NULL DEFAULT '',
  `ROTA` varchar(255) NOT NULL DEFAULT '' COMMENT 'Caminho chamado (sem a URL da loja e sem a query, que leva as chaves)',
  `STATUS` smallint(5) NOT NULL DEFAULT '0' COMMENT 'Status HTTP (0 = sem resposta)',
  `DURACAO_MS` int(10) NOT NULL DEFAULT '0',
  `TENTATIVA` tinyint(3) NOT NULL DEFAULT '1',
  `ORIGEM` varchar(30) DEFAULT NULL COMMENT 'testar, pedidos, estoque, preco...',
  `RESUMO` varchar(500) DEFAULT NULL COMMENT 'Mensagem de erro resumida (dados pessoais mascarados)',
  PRIMARY KEY (`ID`),
  KEY `IDX_LOG_LOJAINTEGRADA_EMPRESA` (`EMPRESA_ID`, `DATA`),
  KEY `IDX_LOG_LOJAINTEGRADA_DATA` (`DATA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Loja Integrada: log das chamadas a loja (SAX Web)';
