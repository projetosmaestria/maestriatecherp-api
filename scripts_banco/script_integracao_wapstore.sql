-- ==============================================================================
-- Integração Wapstore no SAX Web (23/12/2026): configuração, pedidos, produtos, kits, estoque, preço, fotos e nota
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Levantamento e decisões: api/docs/integracao_wapstore/levantamento.md e decisoes.md
--
--   1. integracao_wapstore (principal)        chave única em EMPRESA_ID — só é criada quando NÃO há empresa repetida (as
--                                             repetidas são listadas e nada é apagado); colunas novas da web, todas aceitam
--                                             nulo e o desktop não as lê.
--   2. integracao_wapstore_setor_estoq        chave única (integração, setor), só sem repetidos.
--      tipo_recebimento_sax_wapstore e        índice pela integração.
--      vendedores_sax_wapstore
--   3. pedido_wapstore                        NOVA, só da web: pedidos lidos da loja, com situação, tentativas e o que já
--                                             voltou para a loja (nota, rastreio, entrega e postagem reversa).
--   4. wapstore_foto                          NOVA, só da web: fotos já enviadas (não reenviar as mesmas) e as antigas que
--                                             ainda falta apagar na loja.
--   5. cad_prod, grades e cad_padr (publico)  índice em WAPSTORE_ID (busca do produto do pedido pelo código da loja).
--      produto_wapstore, categoria_*_wapstore e padronizado_wapstore_ids   índice (empresa, registro).
--   6. log_wapstore (xlog)                    NOVA, só da web: log das chamadas à loja (sem acesso nem dados pessoais).
--
-- Órfãos: nenhum vínculo é apagado nem alterado. Sem chave estrangeira em campos que o desktop grava com 0.
-- Impacto no SAX desktop: nenhum no funcionamento (colunas novas aceitam nulo; as chaves únicas só impedem vínculo repetido).
-- Reexecutável (CREATE TABLE IF NOT EXISTS; colunas e índices conferidos antes).
-- ==============================================================================

SET NAMES utf8;

-- 1. integracao_wapstore ----------------------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;

SELECT 'integracao_wapstore: registro repetido (chave unica NAO criada)' AS aviso, EMPRESA_ID, COUNT(*) AS qtd FROM `${DB_PREFIX}_principal`.`integracao_wapstore` GROUP BY EMPRESA_ID HAVING COUNT(*) > 1;
SET @repetidas := (SELECT COUNT(*) FROM (SELECT 1 FROM `${DB_PREFIX}_principal`.`integracao_wapstore` GROUP BY EMPRESA_ID HAVING COUNT(*) > 1) r);
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_wapstore' AND INDEX_NAME = 'UNQ_INTEGRACAO_WAPSTORE_EMPRESA');
SET @sql := IF(@existe = 0 AND @repetidas = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_wapstore` ADD UNIQUE KEY `UNQ_INTEGRACAO_WAPSTORE_EMPRESA` (`EMPRESA_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_wapstore' AND COLUMN_NAME = 'PROCESSADO_POR');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_wapstore` ADD COLUMN `PROCESSADO_POR` VARCHAR(10) DEFAULT NULL COMMENT ''SAX Web: WEB = a API importa os pedidos e processa a fila desta empresa. NULL = desktop''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_wapstore' AND COLUMN_NAME = 'CREDENCIAIS_WEB');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_wapstore` ADD COLUMN `CREDENCIAIS_WEB` TEXT COMMENT ''SAX Web: acesso a loja cifrado pela API (AES-256-GCM, chave fora do banco). Os campos do desktop nao sao alterados''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_wapstore' AND COLUMN_NAME = 'ACESSO_RECUSADO_EM');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_wapstore` ADD COLUMN `ACESSO_RECUSADO_EM` DATETIME DEFAULT NULL COMMENT ''SAX Web: a loja recusou o acesso nesta data (NULL = sem recusa pendente)''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_wapstore' AND COLUMN_NAME = 'INTEGRAR_FOTO_PRODUTO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_wapstore` ADD COLUMN `INTEGRAR_FOTO_PRODUTO` CHAR(1) DEFAULT NULL COMMENT ''SAX Web: S = envia as fotos de produtos e kits. NULL = S''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_wapstore' AND COLUMN_NAME = 'CONFERENCIA_NOTURNA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_wapstore` ADD COLUMN `CONFERENCIA_NOTURNA` CHAR(1) DEFAULT NULL COMMENT ''SAX Web: S = reenvia de madrugada o estoque e o preco dos produtos ligados. NULL = N''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_wapstore' AND COLUMN_NAME = 'ULTIMA_CONFERENCIA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_wapstore` ADD COLUMN `ULTIMA_CONFERENCIA` DATETIME DEFAULT NULL COMMENT ''SAX Web: ultima conferencia de estoque e preco''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_wapstore' AND COLUMN_NAME = 'DATA_ALTERACAO_WEB');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_wapstore` ADD COLUMN `DATA_ALTERACAO_WEB` DATETIME DEFAULT NULL COMMENT ''SAX Web: ultima gravacao da configuracao pela web''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 2. Setores, recebimento e cupons ------------------------------------------------------------------------------
SELECT 'integracao_wapstore_setor_estoq: registro repetido (chave unica NAO criada)' AS aviso, INTEGRACAO_WAPSTORE_ID, SETOR_ESTOQUE_ID, COUNT(*) AS qtd FROM `${DB_PREFIX}_principal`.`integracao_wapstore_setor_estoq` GROUP BY INTEGRACAO_WAPSTORE_ID, SETOR_ESTOQUE_ID HAVING COUNT(*) > 1;
SET @repetidas := (SELECT COUNT(*) FROM (SELECT 1 FROM `${DB_PREFIX}_principal`.`integracao_wapstore_setor_estoq` GROUP BY INTEGRACAO_WAPSTORE_ID, SETOR_ESTOQUE_ID HAVING COUNT(*) > 1) r);
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_wapstore_setor_estoq' AND INDEX_NAME = 'UNQ_WAPSTORE_SETOR_ESTOQUE_WEB');
SET @sql := IF(@existe = 0 AND @repetidas = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_wapstore_setor_estoq` ADD UNIQUE KEY `UNQ_WAPSTORE_SETOR_ESTOQUE_WEB` (`INTEGRACAO_WAPSTORE_ID`, `SETOR_ESTOQUE_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'tipo_recebimento_sax_wapstore' AND INDEX_NAME = 'IDX_TIPO_RECEBIMENTO_WAPSTORE_INTEG');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`tipo_recebimento_sax_wapstore` ADD INDEX `IDX_TIPO_RECEBIMENTO_WAPSTORE_INTEG` (`INTEGRACAO_WAPSTORE_ID`, `WAPSTORE_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'vendedores_sax_wapstore' AND INDEX_NAME = 'IDX_VENDEDORES_WAPSTORE_INTEG');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`vendedores_sax_wapstore` ADD INDEX `IDX_VENDEDORES_WAPSTORE_INTEG` (`INTEGRACAO_WAPSTORE_ID`, `wapstore_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 3. Pedidos lidos da loja --------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`pedido_wapstore` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL,
  `NUMERO` varchar(40) NOT NULL COMMENT 'numeroPedido da loja (gravado tambem em cad_orca.ID_INTERNA, como o desktop)',
  `PEDIDO_ID` int(10) DEFAULT NULL COMMENT 'cad_orca.CODIGO do pedido/orcamento gravado no SAX',
  `STATUS_LOJA` varchar(60) DEFAULT NULL COMMENT 'codigo da situacao na loja na ultima vez em que foi tratado (NULL = ainda nao tratado)',
  `MODIFICADO_LOJA` varchar(20) DEFAULT NULL COMMENT 'data da ultima alteracao da situacao na loja quando foi tratado',
  `CANAL_VENDA` varchar(100) DEFAULT NULL COMMENT 'canal do pedido (canal)',
  `PARCEIRO_CANAL` varchar(100) DEFAULT NULL COMMENT 'parceiro do canal (parceiroCanal)',
  `FORMA_PAGAMENTO` varchar(100) DEFAULT NULL COMMENT 'forma de pagamento na loja (pagamento.gateway)',
  `DATA_PEDIDO_LOJA` datetime DEFAULT NULL COMMENT 'data do pedido na loja',
  `CLIENTE_NOME` varchar(100) DEFAULT NULL,
  `CLIENTE_DOCUMENTO` varchar(20) DEFAULT NULL,
  `VALOR_TOTAL` decimal(14,2) DEFAULT NULL,
  `RESUMO` mediumtext COMMENT 'JSON resumido do pedido da loja (itens, totais, pagamento, entrega)',
  `SITUACAO` char(1) NOT NULL DEFAULT 'P' COMMENT 'P aguardando, I importado, E erro, G descartado, C cancelado',
  `PENDENCIA` varchar(200) DEFAULT NULL COMMENT 'Aviso para o usuario (ex.: forma de pagamento sem ligacao, cancelado na loja)',
  `TENTATIVAS` tinyint(3) NOT NULL DEFAULT '0',
  `PROXIMA_TENTATIVA` datetime DEFAULT NULL,
  `MENSAGEM` text COMMENT 'Ultimo erro ou motivo da espera',
  `VERSAO_PEDIDO` varchar(40) DEFAULT NULL COMMENT 'Versao do cad_orca ao importar (pedido_versao): diferente = alterado no SAX',
  `ULTIMA_CONSULTA` datetime DEFAULT NULL COMMENT 'Ultima consulta do pedido na loja depois que saiu das listas',
  `NA_FILA` char(1) NOT NULL DEFAULT 'N' COMMENT 'S = veio da fila da loja e ainda falta retirar',
  `RETORNO_NOTA_ID` int(10) DEFAULT NULL COMMENT 'cad_nf.CODIGO da ultima nota enviada a loja',
  `RETORNO_RASTREIO_ID` int(10) DEFAULT NULL COMMENT 'codigo_rastreamento.CODIGO enviado a loja',
  `RETORNO_RASTREIO` varchar(60) DEFAULT NULL COMMENT 'Codigo de rastreio enviado a loja',
  `RETORNO_REVERSA_ID` int(10) DEFAULT NULL COMMENT 'postagem_reversa_correios.ID enviada a loja',
  `RETORNO_STATUS` varchar(20) DEFAULT NULL COMMENT 'Ultimo aviso a loja: nota, enviado, entregue ou reversa',
  `RETORNO_DATA` datetime DEFAULT NULL,
  `USUARIO_ID` int(10) DEFAULT NULL COMMENT 'Ultimo usuario que reprocessou ou descartou',
  `DATA_CADASTRO` datetime NOT NULL,
  `DATA_ATUALIZACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PEDIDO_WAPSTORE_NUMERO` (`EMPRESA_ID`, `NUMERO`),
  KEY `IDX_PEDIDO_WAPSTORE_PEDIDO` (`PEDIDO_ID`),
  KEY `IDX_PEDIDO_WAPSTORE_SITUACAO` (`SITUACAO`, `PROXIMA_TENTATIVA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Wapstore: pedidos lidos da loja e vinculo com o cad_orca (SAX Web)';

-- 4. Fotos enviadas ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`wapstore_foto` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL,
  `TIPO` varchar(12) NOT NULL COMMENT 'PRODUTO, GRADE ou PADRONIZADO',
  `REGISTRO_ID` int(10) NOT NULL COMMENT 'Codigo do registro no SAX',
  `WAPSTORE_ID` int(10) NOT NULL COMMENT 'Codigo do produto na loja',
  `ASSINATURA` varchar(64) NOT NULL COMMENT 'Resumo das fotos enviadas (muda quando uma foto muda)',
  `QUANTIDADE` tinyint(3) NOT NULL DEFAULT '0',
  `APAGAR` text COMMENT 'Fotos antigas da loja que ainda falta apagar (JSON com os codigos)',
  `DATA_ENVIO` datetime NOT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_WAPSTORE_FOTO` (`EMPRESA_ID`, `TIPO`, `REGISTRO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Wapstore: fotos ja enviadas de cada produto (SAX Web)';

-- 5. Vínculos de produto, grade e kit (publico) -----------------------------------------------------------------
USE `${DB_PREFIX}_publico`;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_prod' AND INDEX_NAME = 'IDX_CAD_PROD_WAPSTORE');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`cad_prod` ADD INDEX `IDX_CAD_PROD_WAPSTORE` (`WAPSTORE_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'grades' AND INDEX_NAME = 'IDX_GRADES_WAPSTORE');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`grades` ADD INDEX `IDX_GRADES_WAPSTORE` (`WAPSTORE_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_padr' AND INDEX_NAME = 'IDX_CAD_PADR_WAPSTORE');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`cad_padr` ADD INDEX `IDX_CAD_PADR_WAPSTORE` (`WAPSTORE_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'produto_wapstore' AND INDEX_NAME = 'IDX_PRODUTO_WAPSTORE_EMPRESA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`produto_wapstore` ADD INDEX `IDX_PRODUTO_WAPSTORE_EMPRESA` (`EMPRESA_ID`, `PRODUTO_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'categoria_produto_wapstore' AND INDEX_NAME = 'IDX_CATEGORIA_PRODUTO_WAPSTORE');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`categoria_produto_wapstore` ADD INDEX `IDX_CATEGORIA_PRODUTO_WAPSTORE` (`EMPRESA_ID`, `PRODUTO_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'categoria_padronizado_wapstore' AND INDEX_NAME = 'IDX_CATEGORIA_PADRONIZADO_WAPSTORE');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`categoria_padronizado_wapstore` ADD INDEX `IDX_CATEGORIA_PADRONIZADO_WAPSTORE` (`EMPRESA_ID`, `PADRONIZADO_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'padronizado_wapstore_ids' AND INDEX_NAME = 'IDX_PADRONIZADO_WAPSTORE_EMPRESA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`padronizado_wapstore_ids` ADD INDEX `IDX_PADRONIZADO_WAPSTORE_EMPRESA` (`EMPRESA_ID`, `PADRONIZADO_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 6. Log das chamadas -------------------------------------------------------------------------------------------
USE `${DB_PREFIX}_xlog`;
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_xlog`.`log_wapstore` (
  `ID` bigint(20) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `DATA` datetime NOT NULL,
  `METODO` varchar(7) NOT NULL DEFAULT '',
  `ROTA` varchar(255) NOT NULL DEFAULT '' COMMENT 'Caminho chamado (sem a URL da loja e sem o acesso)',
  `STATUS` smallint(5) NOT NULL DEFAULT '0' COMMENT 'Status HTTP (0 = sem resposta)',
  `DURACAO_MS` int(10) NOT NULL DEFAULT '0',
  `TENTATIVA` tinyint(3) NOT NULL DEFAULT '1',
  `ORIGEM` varchar(30) DEFAULT NULL COMMENT 'testar, pedidos, fila...',
  `RESUMO` varchar(500) DEFAULT NULL COMMENT 'Mensagem de erro resumida (dados pessoais mascarados)',
  PRIMARY KEY (`ID`),
  KEY `IDX_LOG_WAPSTORE_EMPRESA` (`EMPRESA_ID`, `DATA`),
  KEY `IDX_LOG_WAPSTORE_DATA` (`DATA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Wapstore: log das chamadas a loja (SAX Web)';
