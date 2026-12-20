-- ==============================================================================
-- Integração AnyMarket no SAX Web (20/12/2026): banco, configuração, pedidos, fila e vínculos
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Levantamento e decisões: api/docs/integracao_anymarket/ (decisoes.md, 01 a 03)
--
--   1. integracao_anymarket (principal)        uma configuração por empresa: repetidas são juntadas na de menor ID
--                                              (a ativa, se houver), com os setores e vendedores movidos para ela e
--                                              uma cópia das removidas em integracao_anymarket_bkp_repetidos; chave
--                                              única em EMPRESA_ID; colunas novas da web (todas aceitam nulo; o desktop
--                                              não as lê): CREDENCIAIS_WEB (token cifrado pela API), PROCESSADO_POR
--                                              (DESKTOP/WEB), VENDEDOR_PADRAO_ID, TRANSPORTADORA_PADRAO_ID,
--                                              DATA_ALTERACAO_WEB.
--   2. integracao_anymarket_setor_est          repetidos removidos e chave única (integração, setor).
--      vendedores_sax_anymarket                PREENCHER_FRETE criado se faltar (o desktop o lê) e índice
--                                              (INTEGRACAO_ANYMARKET_ID, ANYMARKET_ID); órfãos viram NULL.
--   3. produto/grade _anymarket_filial         repetidos removidos e chave única (produto ou grade, empresa).
--      produto/grade _anymarket_ids            índice (EMPRESA_ID, ANYMARKET_ID); grade com chave única
--                                              (GRADE_ID, ANYMARKET_ID, EMPRESA_ID) depois de remover repetidos.
--      padronizado_anymarket_ids               NOVA, só da web: código do kit na AnyMarket (o desktop não tinha).
--      transportadora_anymarket                índice (ANYMARKET_ID) para achar a transportadora do pedido.
--      fornecedor_anymarket_estados            repetidos removidos e chave única (fornecedor, UF).
--   4. pedido_anymarket (principal)            NOVA, só da web: pedidos lidos do feed, único por empresa + id da
--                                              AnyMarket, ligado ao cad_orca (PEDIDO_ID), com situação, tentativas
--                                              e o retorno (nota, XML, rastreio, cancelamento).
--   5. log_anymarket (xlog)                    NOVA, só da web: log das chamadas à AnyMarket (sem token nem dados
--                                              pessoais).
--   6. Catálogo (etapa 2, 20/12/2026)          integracao_anymarket.ESTOQUE_POR_LOCAL (N/S, aceita nulo; S = estoque de
--                                              cada setor no seu local da AnyMarket); vínculos que o envio do catálogo
--                                              lê: cad_pgru.CATEGORIA_PRODUTO_ID (categoria do grupo) e as
--                                              características de medida da integração — órfãos viram NULL. Os ids
--                                              da AnyMarket (ANYMARKET_ID de cad_pmar, cad_categ, cad_pgru, subgrupos
--                                              e setores) já existem no desktop e não mudam.
--
-- Órfãos: nenhum registro é apagado; o campo do vínculo com registro que não existe mais vira NULL (a coluna passa a
-- aceitar nulo só quando há órfão). Sem chave estrangeira em campos que o desktop grava com 0.
-- Impacto no SAX desktop: nenhum no funcionamento (colunas e tabelas novas aceitam nulo e o desktop não as lê; as
-- chaves únicas só impedem vínculo repetido). Com "Quem processa" = SAX Web, a tela desliga a integração automática
-- do desktop da empresa (INTEGRACAO_AUTOMATICA = 'N').
-- Reexecutável (CREATE TABLE IF NOT EXISTS; colunas e índices conferidos antes).
-- ==============================================================================

SET NAMES utf8;

-- 1. integracao_anymarket -------------------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;

DROP TEMPORARY TABLE IF EXISTS tmp_anymarket_manter;
CREATE TEMPORARY TABLE tmp_anymarket_manter AS
  SELECT EMPRESA_ID, COALESCE(MIN(CASE WHEN ATIVO = 'S' THEN ID END), MIN(ID)) AS MANTER, COUNT(*) AS QTD
    FROM `${DB_PREFIX}_principal`.`integracao_anymarket` GROUP BY EMPRESA_ID HAVING COUNT(*) > 1;
SELECT 'integracao_anymarket: empresa repetida (juntada na configuracao mantida)' AS aviso, EMPRESA_ID, MANTER, QTD FROM tmp_anymarket_manter;
SET @repetidas := (SELECT COUNT(*) FROM tmp_anymarket_manter);
SET @sql := IF(@repetidas > 0, 'CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`integracao_anymarket_bkp_repetidos` LIKE `${DB_PREFIX}_principal`.`integracao_anymarket`', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@repetidas > 0, 'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_anymarket_bkp_repetidos` SELECT a.* FROM `${DB_PREFIX}_principal`.`integracao_anymarket` a JOIN tmp_anymarket_manter m ON m.EMPRESA_ID = a.EMPRESA_ID AND a.ID <> m.MANTER', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
UPDATE `${DB_PREFIX}_principal`.`integracao_anymarket_setor_est` s
  JOIN `${DB_PREFIX}_principal`.`integracao_anymarket` a ON a.ID = s.INTEGRACAO_ANYMARKET_ID
  JOIN tmp_anymarket_manter m ON m.EMPRESA_ID = a.EMPRESA_ID AND a.ID <> m.MANTER
   SET s.INTEGRACAO_ANYMARKET_ID = m.MANTER;
UPDATE `${DB_PREFIX}_principal`.`vendedores_sax_anymarket` v
  JOIN `${DB_PREFIX}_principal`.`integracao_anymarket` a ON a.ID = v.INTEGRACAO_ANYMARKET_ID
  JOIN tmp_anymarket_manter m ON m.EMPRESA_ID = a.EMPRESA_ID AND a.ID <> m.MANTER
   SET v.INTEGRACAO_ANYMARKET_ID = m.MANTER;
DELETE a FROM `${DB_PREFIX}_principal`.`integracao_anymarket` a JOIN tmp_anymarket_manter m ON m.EMPRESA_ID = a.EMPRESA_ID AND a.ID <> m.MANTER;
DROP TEMPORARY TABLE IF EXISTS tmp_anymarket_manter;

SET @orfaos := (SELECT COUNT(*) FROM `${DB_PREFIX}_principal`.`integracao_anymarket` WHERE `EMPRESA_ID` <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`empresas` o WHERE o.`FILIAL` = `integracao_anymarket`.`EMPRESA_ID`));
SELECT 'integracao_anymarket.EMPRESA_ID: orfaos (viram NULL)' AS aviso, @orfaos AS qtd;
SET @sql := IF(@orfaos > 0 AND (SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_anymarket' AND COLUMN_NAME = 'EMPRESA_ID') = 'NO', 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_anymarket` MODIFY `EMPRESA_ID` INT(10) NULL DEFAULT NULL', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@orfaos > 0, 'UPDATE `${DB_PREFIX}_principal`.`integracao_anymarket` SET `EMPRESA_ID` = NULL WHERE `EMPRESA_ID` <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`empresas` o WHERE o.`FILIAL` = `integracao_anymarket`.`EMPRESA_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_anymarket' AND INDEX_NAME = 'UNQ_INTEGRACAO_ANYMARKET_EMPRESA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_anymarket` ADD UNIQUE KEY `UNQ_INTEGRACAO_ANYMARKET_EMPRESA` (`EMPRESA_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_anymarket' AND COLUMN_NAME = 'CREDENCIAIS_WEB');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_anymarket` ADD COLUMN `CREDENCIAIS_WEB` TEXT COMMENT ''SAX Web: token da AnyMarket cifrado pela API (AES-256-GCM, chave fora do banco). A web nunca grava em TOKEN''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_anymarket' AND COLUMN_NAME = 'PROCESSADO_POR');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_anymarket` ADD COLUMN `PROCESSADO_POR` ENUM(''DESKTOP'',''WEB'') DEFAULT NULL COMMENT ''SAX Web: WEB = a API le o feed de pedidos e processa a fila desta empresa (o desktop deve pular). NULL = desktop''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_anymarket' AND COLUMN_NAME = 'VENDEDOR_PADRAO_ID');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_anymarket` ADD COLUMN `VENDEDOR_PADRAO_ID` INT(10) DEFAULT NULL COMMENT ''SAX Web: vendedor dos pedidos sem vendedor ligado ao marketplace (cad_vend.CODIGO), o pedido entra com aviso''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_anymarket' AND COLUMN_NAME = 'TRANSPORTADORA_PADRAO_ID');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_anymarket` ADD COLUMN `TRANSPORTADORA_PADRAO_ID` INT(10) DEFAULT NULL COMMENT ''SAX Web: transportadora quando a do pedido nao tem cadastro em transportadora_anymarket nem pelo estado (cad_forn.CODIGO)''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_anymarket' AND COLUMN_NAME = 'DATA_ALTERACAO_WEB');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_anymarket` ADD COLUMN `DATA_ALTERACAO_WEB` DATETIME DEFAULT NULL COMMENT ''SAX Web: ultima gravacao da configuracao pela web''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 2. Setores de estoque e vendedores ----------------------------------------------------------------------------
SELECT 'integracao_anymarket_setor_est: repetidos removidos (fica o de menor ID)' AS aviso, COUNT(*) AS qtd FROM `${DB_PREFIX}_principal`.`integracao_anymarket_setor_est` a JOIN `${DB_PREFIX}_principal`.`integracao_anymarket_setor_est` b ON b.`INTEGRACAO_ANYMARKET_ID` <=> a.`INTEGRACAO_ANYMARKET_ID` AND b.`SETOR_ESTOQUE_ID` <=> a.`SETOR_ESTOQUE_ID` AND b.`ID` < a.`ID`;
DELETE a FROM `${DB_PREFIX}_principal`.`integracao_anymarket_setor_est` a JOIN `${DB_PREFIX}_principal`.`integracao_anymarket_setor_est` b ON b.`INTEGRACAO_ANYMARKET_ID` <=> a.`INTEGRACAO_ANYMARKET_ID` AND b.`SETOR_ESTOQUE_ID` <=> a.`SETOR_ESTOQUE_ID` AND b.`ID` < a.`ID`;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_anymarket_setor_est' AND INDEX_NAME = 'UNQ_ANYMARKET_SETOR_EST');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_anymarket_setor_est` ADD UNIQUE KEY `UNQ_ANYMARKET_SETOR_EST` (`INTEGRACAO_ANYMARKET_ID`, `SETOR_ESTOQUE_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'vendedores_sax_anymarket' AND COLUMN_NAME = 'PREENCHER_FRETE');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`vendedores_sax_anymarket` ADD COLUMN `PREENCHER_FRETE` ENUM(''S'',''N'') NOT NULL DEFAULT ''S'' COMMENT ''N = o frete do pedido vai so para as observacoes e sai do total (como no desktop)''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @orfaos := (SELECT COUNT(*) FROM `${DB_PREFIX}_principal`.`vendedores_sax_anymarket` WHERE `INTEGRACAO_ANYMARKET_ID` <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`integracao_anymarket` o WHERE o.`ID` = `vendedores_sax_anymarket`.`INTEGRACAO_ANYMARKET_ID`));
SELECT 'vendedores_sax_anymarket.INTEGRACAO_ANYMARKET_ID: orfaos (viram NULL)' AS aviso, @orfaos AS qtd;
SET @sql := IF(@orfaos > 0, 'UPDATE `${DB_PREFIX}_principal`.`vendedores_sax_anymarket` SET `INTEGRACAO_ANYMARKET_ID` = NULL WHERE `INTEGRACAO_ANYMARKET_ID` <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`integracao_anymarket` o WHERE o.`ID` = `vendedores_sax_anymarket`.`INTEGRACAO_ANYMARKET_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @orfaos := (SELECT COUNT(*) FROM `${DB_PREFIX}_principal`.`vendedores_sax_anymarket` WHERE `USUARIO_ID` <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_vend` o WHERE o.`CODIGO` = `vendedores_sax_anymarket`.`USUARIO_ID`));
SELECT 'vendedores_sax_anymarket.USUARIO_ID: orfaos (viram NULL)' AS aviso, @orfaos AS qtd;
SET @sql := IF(@orfaos > 0 AND (SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'vendedores_sax_anymarket' AND COLUMN_NAME = 'USUARIO_ID') = 'NO', 'ALTER TABLE `${DB_PREFIX}_principal`.`vendedores_sax_anymarket` MODIFY `USUARIO_ID` INT(10) NULL DEFAULT NULL', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@orfaos > 0, 'UPDATE `${DB_PREFIX}_principal`.`vendedores_sax_anymarket` SET `USUARIO_ID` = NULL WHERE `USUARIO_ID` <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_vend` o WHERE o.`CODIGO` = `vendedores_sax_anymarket`.`USUARIO_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'vendedores_sax_anymarket' AND INDEX_NAME = 'IDX_VENDEDORES_ANYMARKET_MARKETPLACE');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`vendedores_sax_anymarket` ADD INDEX `IDX_VENDEDORES_ANYMARKET_MARKETPLACE` (`INTEGRACAO_ANYMARKET_ID`, `ANYMARKET_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 4. Pedidos lidos da AnyMarket ---------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`pedido_anymarket` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL,
  `ANYMARKET_ID` bigint(20) NOT NULL COMMENT 'id do pedido na AnyMarket (orders/{id})',
  `FEED_TOKEN` varchar(100) DEFAULT NULL COMMENT 'token do feed ainda nao confirmado (PUT orders/feeds/{id})',
  `FEED_CONFIRMADO` datetime DEFAULT NULL COMMENT 'ultima confirmacao do feed (so depois de gravar)',
  `STATUS_ANYMARKET` varchar(30) DEFAULT NULL COMMENT 'status na ultima leitura (PENDING, PAID_WAITING_SHIP, INVOICED, CANCELED...)',
  `MARKETPLACE` varchar(50) DEFAULT NULL COMMENT 'marketPlace (MERCADO_LIVRE, SHOPEE, MAGAZINE_LUIZA...)',
  `MARKETPLACE_NUMERO` varchar(60) DEFAULT NULL COMMENT 'marketPlaceNumber (numero do pedido no marketplace)',
  `CONTA` varchar(100) DEFAULT NULL COMMENT 'accountName (conta do marketplace na AnyMarket)',
  `FULFILLMENT` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'S = enviado pelo marketplace (Full)',
  `PEDIDO_ID` int(10) DEFAULT NULL COMMENT 'cad_orca.CODIGO do pedido/orcamento gravado no SAX',
  `CLIENTE_NOME` varchar(100) DEFAULT NULL,
  `CLIENTE_DOCUMENTO` varchar(20) DEFAULT NULL,
  `VALOR_TOTAL` decimal(14,2) DEFAULT NULL,
  `DATA_PEDIDO_ANYMARKET` datetime DEFAULT NULL COMMENT 'createdAt (horario de Brasilia)',
  `DATA_ATUALIZACAO_ANYMARKET` datetime DEFAULT NULL COMMENT 'ultima leitura do pedido na AnyMarket',
  `RESUMO` mediumtext COMMENT 'JSON resumido do pedido (itens, totais, pagamento, entrega), sem e-mail nem telefone',
  `SITUACAO` enum('AGUARDANDO','IMPORTADO','COM_ERRO','DESCARTADO','CANCELADO') NOT NULL DEFAULT 'AGUARDANDO',
  `PENDENCIA` varchar(200) DEFAULT NULL COMMENT 'Pendencia para o usuario (ex.: Intermediador sem cadastro)',
  `AVISOS` varchar(500) DEFAULT NULL COMMENT 'Avisos da importacao (vendedor padrao, Full a faturar manualmente...)',
  `TENTATIVAS` tinyint(3) NOT NULL DEFAULT '0',
  `PROXIMA_TENTATIVA` datetime DEFAULT NULL,
  `MENSAGEM` text COMMENT 'Ultimo erro',
  `VERSAO_PEDIDO` varchar(40) DEFAULT NULL COMMENT 'Versao do cad_orca ao importar (pedido_versao): diferente = alterado no SAX',
  `USUARIO_ID` int(10) DEFAULT NULL COMMENT 'Ultimo usuario que reimportou ou descartou',
  `RETORNO_NOTA_ID` int(10) DEFAULT NULL COMMENT 'cad_nf.CODIGO da ultima nota informada (INVOICED)',
  `RETORNO_XML_NOTA_ID` int(10) DEFAULT NULL COMMENT 'cad_nf.CODIGO do ultimo XML enviado (orders/{id}/nfe)',
  `RETORNO_RASTREIO_ID` int(10) DEFAULT NULL COMMENT 'codigo_rastreamento.CODIGO do ultimo rastreio enviado',
  `RETORNO_RASTREIO` varchar(60) DEFAULT NULL COMMENT 'Ultimo codigo de rastreio enviado',
  `RETORNO_STATUS` varchar(30) DEFAULT NULL COMMENT 'Ultimo status enviado pelo SAX (INVOICED, PAID_WAITING_DELIVERY, CONCLUDED, CANCELED)',
  `RETORNO_DATA` datetime DEFAULT NULL COMMENT 'Ultimo retorno enviado',
  `DATA_CADASTRO` datetime NOT NULL,
  `DATA_ATUALIZACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PEDIDO_ANYMARKET_ID` (`EMPRESA_ID`, `ANYMARKET_ID`),
  KEY `IDX_PEDIDO_ANYMARKET_PEDIDO` (`PEDIDO_ID`),
  KEY `IDX_PEDIDO_ANYMARKET_SITUACAO` (`SITUACAO`, `PROXIMA_TENTATIVA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='AnyMarket: pedidos lidos do feed e vinculo com o cad_orca (SAX Web)';

-- 3. Vínculos de produto, grade, kit e transportadora (publico) -------------------------------------------------
USE `${DB_PREFIX}_publico`;

SELECT 'produto_anymarket_filial: repetidos removidos (fica o de menor ID)' AS aviso, COUNT(*) AS qtd FROM `${DB_PREFIX}_publico`.`produto_anymarket_filial` a JOIN `${DB_PREFIX}_publico`.`produto_anymarket_filial` b ON b.`PRODUTO_ID` <=> a.`PRODUTO_ID` AND b.`EMPRESA_ID` <=> a.`EMPRESA_ID` AND b.`ID` < a.`ID`;
DELETE a FROM `${DB_PREFIX}_publico`.`produto_anymarket_filial` a JOIN `${DB_PREFIX}_publico`.`produto_anymarket_filial` b ON b.`PRODUTO_ID` <=> a.`PRODUTO_ID` AND b.`EMPRESA_ID` <=> a.`EMPRESA_ID` AND b.`ID` < a.`ID`;
SET @orfaos := (SELECT COUNT(*) FROM `${DB_PREFIX}_publico`.`produto_anymarket_filial` WHERE `PRODUTO_ID` <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_prod` o WHERE o.`CODIGO` = `produto_anymarket_filial`.`PRODUTO_ID`));
SELECT 'produto_anymarket_filial.PRODUTO_ID: orfaos (viram NULL)' AS aviso, @orfaos AS qtd;
SET @sql := IF(@orfaos > 0 AND (SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'produto_anymarket_filial' AND COLUMN_NAME = 'PRODUTO_ID') = 'NO', 'ALTER TABLE `${DB_PREFIX}_publico`.`produto_anymarket_filial` MODIFY `PRODUTO_ID` INT(10) NULL DEFAULT NULL', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@orfaos > 0, 'UPDATE `${DB_PREFIX}_publico`.`produto_anymarket_filial` SET `PRODUTO_ID` = NULL WHERE `PRODUTO_ID` <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_prod` o WHERE o.`CODIGO` = `produto_anymarket_filial`.`PRODUTO_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @orfaos := (SELECT COUNT(*) FROM `${DB_PREFIX}_publico`.`produto_anymarket_filial` WHERE `EMPRESA_ID` <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`empresas` o WHERE o.`FILIAL` = `produto_anymarket_filial`.`EMPRESA_ID`));
SELECT 'produto_anymarket_filial.EMPRESA_ID: orfaos (viram NULL)' AS aviso, @orfaos AS qtd;
SET @sql := IF(@orfaos > 0 AND (SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'produto_anymarket_filial' AND COLUMN_NAME = 'EMPRESA_ID') = 'NO', 'ALTER TABLE `${DB_PREFIX}_publico`.`produto_anymarket_filial` MODIFY `EMPRESA_ID` INT(10) NULL DEFAULT NULL', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@orfaos > 0, 'UPDATE `${DB_PREFIX}_publico`.`produto_anymarket_filial` SET `EMPRESA_ID` = NULL WHERE `EMPRESA_ID` <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`empresas` o WHERE o.`FILIAL` = `produto_anymarket_filial`.`EMPRESA_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'produto_anymarket_filial' AND INDEX_NAME = 'UNQ_PRODUTO_ANYMARKET_FILIAL');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`produto_anymarket_filial` ADD UNIQUE KEY `UNQ_PRODUTO_ANYMARKET_FILIAL` (`PRODUTO_ID`, `EMPRESA_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SELECT 'grade_anymarket_filial: repetidos removidos (fica o de menor ID)' AS aviso, COUNT(*) AS qtd FROM `${DB_PREFIX}_publico`.`grade_anymarket_filial` a JOIN `${DB_PREFIX}_publico`.`grade_anymarket_filial` b ON b.`GRADE_ID` <=> a.`GRADE_ID` AND b.`EMPRESA_ID` <=> a.`EMPRESA_ID` AND b.`ID` < a.`ID`;
DELETE a FROM `${DB_PREFIX}_publico`.`grade_anymarket_filial` a JOIN `${DB_PREFIX}_publico`.`grade_anymarket_filial` b ON b.`GRADE_ID` <=> a.`GRADE_ID` AND b.`EMPRESA_ID` <=> a.`EMPRESA_ID` AND b.`ID` < a.`ID`;
SET @orfaos := (SELECT COUNT(*) FROM `${DB_PREFIX}_publico`.`grade_anymarket_filial` WHERE `GRADE_ID` <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`grades` o WHERE o.`CODIGO` = `grade_anymarket_filial`.`GRADE_ID`));
SELECT 'grade_anymarket_filial.GRADE_ID: orfaos (viram NULL)' AS aviso, @orfaos AS qtd;
SET @sql := IF(@orfaos > 0 AND (SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'grade_anymarket_filial' AND COLUMN_NAME = 'GRADE_ID') = 'NO', 'ALTER TABLE `${DB_PREFIX}_publico`.`grade_anymarket_filial` MODIFY `GRADE_ID` INT(10) NULL DEFAULT NULL', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@orfaos > 0, 'UPDATE `${DB_PREFIX}_publico`.`grade_anymarket_filial` SET `GRADE_ID` = NULL WHERE `GRADE_ID` <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`grades` o WHERE o.`CODIGO` = `grade_anymarket_filial`.`GRADE_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @orfaos := (SELECT COUNT(*) FROM `${DB_PREFIX}_publico`.`grade_anymarket_filial` WHERE `EMPRESA_ID` <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`empresas` o WHERE o.`FILIAL` = `grade_anymarket_filial`.`EMPRESA_ID`));
SELECT 'grade_anymarket_filial.EMPRESA_ID: orfaos (viram NULL)' AS aviso, @orfaos AS qtd;
SET @sql := IF(@orfaos > 0 AND (SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'grade_anymarket_filial' AND COLUMN_NAME = 'EMPRESA_ID') = 'NO', 'ALTER TABLE `${DB_PREFIX}_publico`.`grade_anymarket_filial` MODIFY `EMPRESA_ID` INT(10) NULL DEFAULT NULL', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@orfaos > 0, 'UPDATE `${DB_PREFIX}_publico`.`grade_anymarket_filial` SET `EMPRESA_ID` = NULL WHERE `EMPRESA_ID` <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`empresas` o WHERE o.`FILIAL` = `grade_anymarket_filial`.`EMPRESA_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'grade_anymarket_filial' AND INDEX_NAME = 'UNQ_GRADE_ANYMARKET_FILIAL');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`grade_anymarket_filial` ADD UNIQUE KEY `UNQ_GRADE_ANYMARKET_FILIAL` (`GRADE_ID`, `EMPRESA_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @orfaos := (SELECT COUNT(*) FROM `${DB_PREFIX}_publico`.`produto_anymarket_ids` WHERE `PRODUTO_ID` <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_prod` o WHERE o.`CODIGO` = `produto_anymarket_ids`.`PRODUTO_ID`));
SELECT 'produto_anymarket_ids.PRODUTO_ID: orfaos (viram NULL)' AS aviso, @orfaos AS qtd;
SET @sql := IF(@orfaos > 0 AND (SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'produto_anymarket_ids' AND COLUMN_NAME = 'PRODUTO_ID') = 'NO', 'ALTER TABLE `${DB_PREFIX}_publico`.`produto_anymarket_ids` MODIFY `PRODUTO_ID` INT(10) NULL DEFAULT NULL', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@orfaos > 0, 'UPDATE `${DB_PREFIX}_publico`.`produto_anymarket_ids` SET `PRODUTO_ID` = NULL WHERE `PRODUTO_ID` <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_prod` o WHERE o.`CODIGO` = `produto_anymarket_ids`.`PRODUTO_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'produto_anymarket_ids' AND INDEX_NAME = 'IDX_PRODUTO_ANYMARKET_CODIGO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`produto_anymarket_ids` ADD INDEX `IDX_PRODUTO_ANYMARKET_CODIGO` (`EMPRESA_ID`, `ANYMARKET_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SELECT 'grade_anymarket_ids: repetidos removidos (fica o de menor ID)' AS aviso, COUNT(*) AS qtd FROM `${DB_PREFIX}_publico`.`grade_anymarket_ids` a JOIN `${DB_PREFIX}_publico`.`grade_anymarket_ids` b ON b.`GRADE_ID` <=> a.`GRADE_ID` AND b.`ANYMARKET_ID` <=> a.`ANYMARKET_ID` AND b.`EMPRESA_ID` <=> a.`EMPRESA_ID` AND b.`ID` < a.`ID`;
DELETE a FROM `${DB_PREFIX}_publico`.`grade_anymarket_ids` a JOIN `${DB_PREFIX}_publico`.`grade_anymarket_ids` b ON b.`GRADE_ID` <=> a.`GRADE_ID` AND b.`ANYMARKET_ID` <=> a.`ANYMARKET_ID` AND b.`EMPRESA_ID` <=> a.`EMPRESA_ID` AND b.`ID` < a.`ID`;
SET @orfaos := (SELECT COUNT(*) FROM `${DB_PREFIX}_publico`.`grade_anymarket_ids` WHERE `GRADE_ID` <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`grades` o WHERE o.`CODIGO` = `grade_anymarket_ids`.`GRADE_ID`));
SELECT 'grade_anymarket_ids.GRADE_ID: orfaos (viram NULL)' AS aviso, @orfaos AS qtd;
SET @sql := IF(@orfaos > 0 AND (SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'grade_anymarket_ids' AND COLUMN_NAME = 'GRADE_ID') = 'NO', 'ALTER TABLE `${DB_PREFIX}_publico`.`grade_anymarket_ids` MODIFY `GRADE_ID` INT(10) NULL DEFAULT NULL', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@orfaos > 0, 'UPDATE `${DB_PREFIX}_publico`.`grade_anymarket_ids` SET `GRADE_ID` = NULL WHERE `GRADE_ID` <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`grades` o WHERE o.`CODIGO` = `grade_anymarket_ids`.`GRADE_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'grade_anymarket_ids' AND INDEX_NAME = 'UNQ_GRADE_ANYMARKET_IDS');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`grade_anymarket_ids` ADD UNIQUE KEY `UNQ_GRADE_ANYMARKET_IDS` (`GRADE_ID`, `ANYMARKET_ID`, `EMPRESA_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'grade_anymarket_ids' AND INDEX_NAME = 'IDX_GRADE_ANYMARKET_CODIGO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`grade_anymarket_ids` ADD INDEX `IDX_GRADE_ANYMARKET_CODIGO` (`EMPRESA_ID`, `ANYMARKET_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_publico`.`padronizado_anymarket_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PADRONIZADO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'cad_padr.CODIGO (kit)',
  `ANYMARKET_ID` varchar(20) NOT NULL DEFAULT '' COMMENT 'Codigo do SKU do kit na AnyMarket',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  `TIPO_CODIGO` enum('SKU','ID') DEFAULT 'SKU' COMMENT 'SKU = partnerId, ID = id do SKU na AnyMarket',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PADRONIZADO_ANYMARKET_ID` (`PADRONIZADO_ID`, `ANYMARKET_ID`, `EMPRESA_ID`),
  KEY `IDX_PADRONIZADO_ANYMARKET_CODIGO` (`EMPRESA_ID`, `ANYMARKET_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='AnyMarket: codigo do kit (padronizado) na AnyMarket por empresa (SAX Web)';
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'transportadora_anymarket' AND INDEX_NAME = 'IDX_TRANSPORTADORA_ANYMARKET_CODIGO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`transportadora_anymarket` ADD INDEX `IDX_TRANSPORTADORA_ANYMARKET_CODIGO` (`ANYMARKET_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SELECT 'fornecedor_anymarket_estados: repetidos removidos (fica o de menor ID)' AS aviso, COUNT(*) AS qtd FROM `${DB_PREFIX}_publico`.`fornecedor_anymarket_estados` a JOIN `${DB_PREFIX}_publico`.`fornecedor_anymarket_estados` b ON b.`FORNECEDOR_ID` <=> a.`FORNECEDOR_ID` AND b.`ESTADO` <=> a.`ESTADO` AND b.`ID` < a.`ID`;
DELETE a FROM `${DB_PREFIX}_publico`.`fornecedor_anymarket_estados` a JOIN `${DB_PREFIX}_publico`.`fornecedor_anymarket_estados` b ON b.`FORNECEDOR_ID` <=> a.`FORNECEDOR_ID` AND b.`ESTADO` <=> a.`ESTADO` AND b.`ID` < a.`ID`;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'fornecedor_anymarket_estados' AND INDEX_NAME = 'UNQ_FORNECEDOR_ANYMARKET_ESTADO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`fornecedor_anymarket_estados` ADD UNIQUE KEY `UNQ_FORNECEDOR_ANYMARKET_ESTADO` (`FORNECEDOR_ID`, `ESTADO`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 5. Log das chamadas (xlog) -----------------------------------------------------------------------------------
USE `${DB_PREFIX}_xlog`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_xlog`.`log_anymarket` (
  `ID` bigint(20) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `DATA` datetime NOT NULL,
  `METODO` varchar(7) NOT NULL DEFAULT '',
  `ROTA` varchar(255) NOT NULL DEFAULT '' COMMENT 'Caminho chamado (sem a URL base e sem o token)',
  `STATUS` smallint(5) NOT NULL DEFAULT '0' COMMENT 'Status HTTP (0 = sem resposta)',
  `DURACAO_MS` int(10) NOT NULL DEFAULT '0',
  `TENTATIVA` tinyint(3) NOT NULL DEFAULT '1',
  `ORIGEM` varchar(30) DEFAULT NULL COMMENT 'testar, pedidos, fila, estoque, preco...',
  `RESUMO` varchar(500) DEFAULT NULL COMMENT 'Mensagem de erro resumida (dados pessoais mascarados)',
  PRIMARY KEY (`ID`),
  KEY `IDX_LOG_ANYMARKET_EMPRESA` (`EMPRESA_ID`, `DATA`),
  KEY `IDX_LOG_ANYMARKET_DATA` (`DATA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='AnyMarket: log das chamadas a AnyMarket (SAX Web)';

-- 6. Catálogo (etapa 2) -----------------------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_anymarket' AND COLUMN_NAME = 'ESTOQUE_POR_LOCAL');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_anymarket` ADD COLUMN `ESTOQUE_POR_LOCAL` ENUM(''N'',''S'') DEFAULT ''N'' COMMENT ''SAX Web: S = estoque de cada setor enviado ao seu local de estoque da AnyMarket (stockLocalId), N = a soma dos setores, como o desktop''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SELECT 'integracao_anymarket: caracteristicas de medida orfas (viram NULL)' AS aviso, COUNT(*) AS qtd FROM `${DB_PREFIX}_principal`.`integracao_anymarket` i
 WHERE (IFNULL(i.`CARACTERISTICA_LARGURA_ID`, 0) <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`caracteristicas` c WHERE c.`CODIGO` = i.`CARACTERISTICA_LARGURA_ID`))
    OR (IFNULL(i.`CARACTERISTICA_ALTURA_ID`, 0) <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`caracteristicas` c WHERE c.`CODIGO` = i.`CARACTERISTICA_ALTURA_ID`))
    OR (IFNULL(i.`CARACTERISTICA_COMPRIMENTO_ID`, 0) <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`caracteristicas` c WHERE c.`CODIGO` = i.`CARACTERISTICA_COMPRIMENTO_ID`));
UPDATE `${DB_PREFIX}_principal`.`integracao_anymarket` i SET i.`CARACTERISTICA_LARGURA_ID` = NULL WHERE IFNULL(i.`CARACTERISTICA_LARGURA_ID`, 0) <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`caracteristicas` c WHERE c.`CODIGO` = i.`CARACTERISTICA_LARGURA_ID`);
UPDATE `${DB_PREFIX}_principal`.`integracao_anymarket` i SET i.`CARACTERISTICA_ALTURA_ID` = NULL WHERE IFNULL(i.`CARACTERISTICA_ALTURA_ID`, 0) <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`caracteristicas` c WHERE c.`CODIGO` = i.`CARACTERISTICA_ALTURA_ID`);
UPDATE `${DB_PREFIX}_principal`.`integracao_anymarket` i SET i.`CARACTERISTICA_COMPRIMENTO_ID` = NULL WHERE IFNULL(i.`CARACTERISTICA_COMPRIMENTO_ID`, 0) <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`caracteristicas` c WHERE c.`CODIGO` = i.`CARACTERISTICA_COMPRIMENTO_ID`);

USE `${DB_PREFIX}_publico`;

SELECT 'cad_pgru.CATEGORIA_PRODUTO_ID: orfaos (viram NULL)' AS aviso, COUNT(*) AS qtd FROM `${DB_PREFIX}_publico`.`cad_pgru` g
 WHERE IFNULL(g.`CATEGORIA_PRODUTO_ID`, 0) <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_categ` c WHERE c.`CODIGO` = g.`CATEGORIA_PRODUTO_ID`);
UPDATE `${DB_PREFIX}_publico`.`cad_pgru` g SET g.`CATEGORIA_PRODUTO_ID` = NULL WHERE IFNULL(g.`CATEGORIA_PRODUTO_ID`, 0) <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_categ` c WHERE c.`CODIGO` = g.`CATEGORIA_PRODUTO_ID`);
