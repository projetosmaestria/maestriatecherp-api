-- ==============================================================================
-- Integração Mercos no SAX Web (19/12/2026), etapa 1: parâmetros e vínculos por empresa
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Levantamento e decisões: api/docs/integracao_mercos/levantamento.md e decisoes.md
--
--   1. integracao_mercos (principal)       colunas novas da web (aceitam nulo; o desktop não as lê): PROCESSADO_POR
--                                          (WEB = a API processa a empresa), CREDENCIAIS_WEB (ApplicationToken e
--                                          CompanyToken cifrados pela API), TIPO_RECEBIMENTO_PADRAO_ID e
--                                          FORMA_PAGAMENTO_PADRAO_ID (pedido da Mercos sem de-para), DATA_ALTERACAO_WEB;
--                                          chave única em EMPRESA_ID só quando não há empresa repetida (repetidas são
--                                          listadas e nada é apagado).
--      mercos_tipo_pedido                  chave única (INTEGRACAO_MERCOS_ID, TIPO_PEDIDO_ID) só sem repetidos.
--   2. <entidade>_mercos_ids (publico)     cliente, fornecedor, forma_pagamento, tipo_recebimento, status, tipo_pedido
--                                          e produto: o código do registro passa a aceitar nulo e o órfão (código que
--                                          não existe mais no cadastro) recebe NULL; vínculo com o código da Mercos
--                                          vazio ou 0 é removido (não liga nada); índice (EMPRESA_ID, MERCOS_ID) para
--                                          achar o registro do SAX pelo código da Mercos ao importar o pedido.
--   3. <entidade>_mercos_filial (publico)  o código do registro aceita nulo e o órfão recebe NULL; repetidos (mesmo
--                                          registro e empresa) são unidos: fica o mais recente, com Integrar = S se
--                                          algum dos repetidos tinha (e o segmento do cliente, se só outro tinha);
--                                          chave única (<entidade>_ID, EMPRESA_ID).
--
-- Fica sem correção automática: o mesmo código da Mercos ligado a dois registros na mesma empresa (listado no fim;
-- a tela de vínculos do SAX Web não deixa gravar um novo).
-- Impacto no SAX desktop: nenhum no funcionamento — ele lê e grava do mesmo jeito (as colunas de código continuam com
-- padrão 0; a chave única só recusa vínculo repetido, que o desktop não grava: ele consulta antes de inserir).
-- Reexecutável (colunas e índices conferidos antes).
-- ==============================================================================

SET NAMES utf8;

-- 1. integracao_mercos e mercos_tipo_pedido ----------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_mercos' AND COLUMN_NAME = 'PROCESSADO_POR');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_mercos` ADD COLUMN `PROCESSADO_POR` VARCHAR(10) DEFAULT NULL COMMENT ''SAX Web: WEB = a API importa os pedidos e processa a fila desta empresa (o desktop deve pular). NULL = desktop''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_mercos' AND COLUMN_NAME = 'CREDENCIAIS_WEB');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_mercos` ADD COLUMN `CREDENCIAIS_WEB` TEXT DEFAULT NULL COMMENT ''SAX Web: ApplicationToken e CompanyToken cifrados pela API (AES-256-GCM)''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_mercos' AND COLUMN_NAME = 'TIPO_RECEBIMENTO_PADRAO_ID');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_mercos` ADD COLUMN `TIPO_RECEBIMENTO_PADRAO_ID` INT(10) DEFAULT NULL COMMENT ''SAX Web: tipo de recebimento do pedido da Mercos cuja forma de pagamento não tem de-para''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_mercos' AND COLUMN_NAME = 'FORMA_PAGAMENTO_PADRAO_ID');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_mercos` ADD COLUMN `FORMA_PAGAMENTO_PADRAO_ID` INT(10) DEFAULT NULL COMMENT ''SAX Web: forma de pagamento do pedido da Mercos cuja condição de pagamento não tem de-para''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_mercos' AND COLUMN_NAME = 'DATA_ALTERACAO_WEB');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_mercos` ADD COLUMN `DATA_ALTERACAO_WEB` DATETIME DEFAULT NULL COMMENT ''SAX Web: última gravação dos parâmetros pela web''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SELECT 'integracao_mercos: empresa repetida (chave unica NAO criada)' AS aviso, EMPRESA_ID, COUNT(*) AS qtd, GROUP_CONCAT(ID) AS ids
  FROM `${DB_PREFIX}_principal`.`integracao_mercos` GROUP BY EMPRESA_ID HAVING COUNT(*) > 1;
SET @repetidas := (SELECT COUNT(*) FROM (SELECT EMPRESA_ID FROM `${DB_PREFIX}_principal`.`integracao_mercos` GROUP BY EMPRESA_ID HAVING COUNT(*) > 1) r);
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_mercos' AND INDEX_NAME = 'UNQ_INTEGRACAO_MERCOS_EMPRESA');
SET @sql := IF(@existe = 0 AND @repetidas = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_mercos` ADD UNIQUE KEY `UNQ_INTEGRACAO_MERCOS_EMPRESA` (`EMPRESA_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SELECT 'mercos_tipo_pedido: tipo de pedido repetido (chave unica NAO criada)' AS aviso, INTEGRACAO_MERCOS_ID, TIPO_PEDIDO_ID, COUNT(*) AS qtd
  FROM `${DB_PREFIX}_principal`.`mercos_tipo_pedido` GROUP BY INTEGRACAO_MERCOS_ID, TIPO_PEDIDO_ID HAVING COUNT(*) > 1;
SET @repetidas := (SELECT COUNT(*) FROM (SELECT 1 FROM `${DB_PREFIX}_principal`.`mercos_tipo_pedido` GROUP BY INTEGRACAO_MERCOS_ID, TIPO_PEDIDO_ID HAVING COUNT(*) > 1) r);
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'mercos_tipo_pedido' AND INDEX_NAME = 'UNQ_MERCOS_TIPO_PEDIDO');
SET @sql := IF(@existe = 0 AND @repetidas = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`mercos_tipo_pedido` ADD UNIQUE KEY `UNQ_MERCOS_TIPO_PEDIDO` (`INTEGRACAO_MERCOS_ID`, `TIPO_PEDIDO_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 2. cliente: cliente_mercos_ids e cliente_mercos_filial --------------------------------------------------------------
USE `${DB_PREFIX}_publico`;
ALTER TABLE `${DB_PREFIX}_publico`.`cliente_mercos_ids` MODIFY `CLIENTE_ID` INT(10) NULL DEFAULT '0';
UPDATE `${DB_PREFIX}_publico`.`cliente_mercos_ids` x SET x.`CLIENTE_ID` = NULL WHERE x.`CLIENTE_ID` IS NOT NULL AND x.`CLIENTE_ID` <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_clie` o WHERE o.CODIGO = x.`CLIENTE_ID`);
ALTER TABLE `${DB_PREFIX}_publico`.`cliente_mercos_filial` MODIFY `CLIENTE_ID` INT(10) NULL DEFAULT '0';
UPDATE `${DB_PREFIX}_publico`.`cliente_mercos_filial` x SET x.`CLIENTE_ID` = NULL WHERE x.`CLIENTE_ID` IS NOT NULL AND x.`CLIENTE_ID` <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_clie` o WHERE o.CODIGO = x.`CLIENTE_ID`);
DELETE FROM `${DB_PREFIX}_publico`.`cliente_mercos_ids` WHERE TRIM(IFNULL(MERCOS_ID, '')) IN ('', '0');
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cliente_mercos_ids' AND INDEX_NAME = 'IDX_CLIENTE_MERCOS_IDS_EMPRESA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`cliente_mercos_ids` ADD KEY `IDX_CLIENTE_MERCOS_IDS_EMPRESA` (`EMPRESA_ID`, `MERCOS_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
UPDATE `${DB_PREFIX}_publico`.`cliente_mercos_filial` k
  JOIN (SELECT `CLIENTE_ID` AS ent, EMPRESA_ID AS emp, MAX(ID) AS fica, MAX(INTEGRAR_MERCOS = 'S') AS algum_s
          FROM `${DB_PREFIX}_publico`.`cliente_mercos_filial` WHERE `CLIENTE_ID` IS NOT NULL GROUP BY `CLIENTE_ID`, EMPRESA_ID HAVING COUNT(*) > 1) r ON k.ID = r.fica
   SET k.INTEGRAR_MERCOS = IF(r.algum_s = 1, 'S', k.INTEGRAR_MERCOS), k.SEGMENTO_MERCOS_ID = IFNULL(k.SEGMENTO_MERCOS_ID, (SELECT MAX(d.SEGMENTO_MERCOS_ID) FROM (SELECT * FROM `${DB_PREFIX}_publico`.`cliente_mercos_filial`) d WHERE d.`CLIENTE_ID` = k.`CLIENTE_ID` AND d.EMPRESA_ID = k.EMPRESA_ID));
DELETE x FROM `${DB_PREFIX}_publico`.`cliente_mercos_filial` x
  JOIN (SELECT `CLIENTE_ID` AS ent, EMPRESA_ID AS emp, MAX(ID) AS fica FROM `${DB_PREFIX}_publico`.`cliente_mercos_filial` WHERE `CLIENTE_ID` IS NOT NULL
         GROUP BY `CLIENTE_ID`, EMPRESA_ID HAVING COUNT(*) > 1) r ON x.`CLIENTE_ID` = r.ent AND x.EMPRESA_ID = r.emp AND x.ID <> r.fica;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cliente_mercos_filial' AND INDEX_NAME = 'UNQ_CLIENTE_MERCOS_FILIAL');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`cliente_mercos_filial` ADD UNIQUE KEY `UNQ_CLIENTE_MERCOS_FILIAL` (`CLIENTE_ID`, `EMPRESA_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 3. fornecedor: fornecedor_mercos_ids e fornecedor_mercos_filial --------------------------------------------------------------
USE `${DB_PREFIX}_publico`;
ALTER TABLE `${DB_PREFIX}_publico`.`fornecedor_mercos_ids` MODIFY `FORNECEDOR_ID` INT(10) NULL DEFAULT '0';
UPDATE `${DB_PREFIX}_publico`.`fornecedor_mercos_ids` x SET x.`FORNECEDOR_ID` = NULL WHERE x.`FORNECEDOR_ID` IS NOT NULL AND x.`FORNECEDOR_ID` <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_forn` o WHERE o.CODIGO = x.`FORNECEDOR_ID`);
ALTER TABLE `${DB_PREFIX}_publico`.`fornecedor_mercos_filial` MODIFY `FORNECEDOR_ID` INT(10) NULL DEFAULT '0';
UPDATE `${DB_PREFIX}_publico`.`fornecedor_mercos_filial` x SET x.`FORNECEDOR_ID` = NULL WHERE x.`FORNECEDOR_ID` IS NOT NULL AND x.`FORNECEDOR_ID` <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_forn` o WHERE o.CODIGO = x.`FORNECEDOR_ID`);
DELETE FROM `${DB_PREFIX}_publico`.`fornecedor_mercos_ids` WHERE TRIM(IFNULL(MERCOS_ID, '')) IN ('', '0');
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'fornecedor_mercos_ids' AND INDEX_NAME = 'IDX_FORNECEDOR_MERCOS_IDS_EMPRESA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`fornecedor_mercos_ids` ADD KEY `IDX_FORNECEDOR_MERCOS_IDS_EMPRESA` (`EMPRESA_ID`, `MERCOS_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
UPDATE `${DB_PREFIX}_publico`.`fornecedor_mercos_filial` k
  JOIN (SELECT `FORNECEDOR_ID` AS ent, EMPRESA_ID AS emp, MAX(ID) AS fica, MAX(INTEGRAR_MERCOS = 'S') AS algum_s
          FROM `${DB_PREFIX}_publico`.`fornecedor_mercos_filial` WHERE `FORNECEDOR_ID` IS NOT NULL GROUP BY `FORNECEDOR_ID`, EMPRESA_ID HAVING COUNT(*) > 1) r ON k.ID = r.fica
   SET k.INTEGRAR_MERCOS = IF(r.algum_s = 1, 'S', k.INTEGRAR_MERCOS);
DELETE x FROM `${DB_PREFIX}_publico`.`fornecedor_mercos_filial` x
  JOIN (SELECT `FORNECEDOR_ID` AS ent, EMPRESA_ID AS emp, MAX(ID) AS fica FROM `${DB_PREFIX}_publico`.`fornecedor_mercos_filial` WHERE `FORNECEDOR_ID` IS NOT NULL
         GROUP BY `FORNECEDOR_ID`, EMPRESA_ID HAVING COUNT(*) > 1) r ON x.`FORNECEDOR_ID` = r.ent AND x.EMPRESA_ID = r.emp AND x.ID <> r.fica;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'fornecedor_mercos_filial' AND INDEX_NAME = 'UNQ_FORNECEDOR_MERCOS_FILIAL');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`fornecedor_mercos_filial` ADD UNIQUE KEY `UNQ_FORNECEDOR_MERCOS_FILIAL` (`FORNECEDOR_ID`, `EMPRESA_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 4. forma_pagamento: forma_pagamento_mercos_ids e forma_pagamento_mercos_filial --------------------------------------------------------------
USE `${DB_PREFIX}_publico`;
ALTER TABLE `${DB_PREFIX}_publico`.`forma_pagamento_mercos_ids` MODIFY `FORMA_PAGAMENTO_ID` INT(10) NULL DEFAULT '0';
UPDATE `${DB_PREFIX}_publico`.`forma_pagamento_mercos_ids` x SET x.`FORMA_PAGAMENTO_ID` = NULL WHERE x.`FORMA_PAGAMENTO_ID` IS NOT NULL AND x.`FORMA_PAGAMENTO_ID` <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_fpgt` o WHERE o.CODIGO = x.`FORMA_PAGAMENTO_ID`);
ALTER TABLE `${DB_PREFIX}_publico`.`forma_pagamento_mercos_filial` MODIFY `FORMA_PAGAMENTO_ID` INT(10) NULL DEFAULT '0';
UPDATE `${DB_PREFIX}_publico`.`forma_pagamento_mercos_filial` x SET x.`FORMA_PAGAMENTO_ID` = NULL WHERE x.`FORMA_PAGAMENTO_ID` IS NOT NULL AND x.`FORMA_PAGAMENTO_ID` <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_fpgt` o WHERE o.CODIGO = x.`FORMA_PAGAMENTO_ID`);
DELETE FROM `${DB_PREFIX}_publico`.`forma_pagamento_mercos_ids` WHERE TRIM(IFNULL(MERCOS_ID, '')) IN ('', '0');
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'forma_pagamento_mercos_ids' AND INDEX_NAME = 'IDX_FORMA_PAGAMENTO_MERCOS_IDS_EMPRESA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`forma_pagamento_mercos_ids` ADD KEY `IDX_FORMA_PAGAMENTO_MERCOS_IDS_EMPRESA` (`EMPRESA_ID`, `MERCOS_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
UPDATE `${DB_PREFIX}_publico`.`forma_pagamento_mercos_filial` k
  JOIN (SELECT `FORMA_PAGAMENTO_ID` AS ent, EMPRESA_ID AS emp, MAX(ID) AS fica, MAX(INTEGRAR_MERCOS = 'S') AS algum_s
          FROM `${DB_PREFIX}_publico`.`forma_pagamento_mercos_filial` WHERE `FORMA_PAGAMENTO_ID` IS NOT NULL GROUP BY `FORMA_PAGAMENTO_ID`, EMPRESA_ID HAVING COUNT(*) > 1) r ON k.ID = r.fica
   SET k.INTEGRAR_MERCOS = IF(r.algum_s = 1, 'S', k.INTEGRAR_MERCOS);
DELETE x FROM `${DB_PREFIX}_publico`.`forma_pagamento_mercos_filial` x
  JOIN (SELECT `FORMA_PAGAMENTO_ID` AS ent, EMPRESA_ID AS emp, MAX(ID) AS fica FROM `${DB_PREFIX}_publico`.`forma_pagamento_mercos_filial` WHERE `FORMA_PAGAMENTO_ID` IS NOT NULL
         GROUP BY `FORMA_PAGAMENTO_ID`, EMPRESA_ID HAVING COUNT(*) > 1) r ON x.`FORMA_PAGAMENTO_ID` = r.ent AND x.EMPRESA_ID = r.emp AND x.ID <> r.fica;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'forma_pagamento_mercos_filial' AND INDEX_NAME = 'UNQ_FORMA_PAGAMENTO_MERCOS_FILIAL');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`forma_pagamento_mercos_filial` ADD UNIQUE KEY `UNQ_FORMA_PAGAMENTO_MERCOS_FILIAL` (`FORMA_PAGAMENTO_ID`, `EMPRESA_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 5. tipo_recebimento: tipo_recebimento_mercos_ids e tipo_recebimento_mercos_filial --------------------------------------------------------------
USE `${DB_PREFIX}_publico`;
ALTER TABLE `${DB_PREFIX}_publico`.`tipo_recebimento_mercos_ids` MODIFY `TIPO_RECEBIMENTO_ID` INT(10) NULL DEFAULT '0';
UPDATE `${DB_PREFIX}_publico`.`tipo_recebimento_mercos_ids` x SET x.`TIPO_RECEBIMENTO_ID` = NULL WHERE x.`TIPO_RECEBIMENTO_ID` IS NOT NULL AND x.`TIPO_RECEBIMENTO_ID` <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`tip_rece` o WHERE o.CODIGO = x.`TIPO_RECEBIMENTO_ID`);
ALTER TABLE `${DB_PREFIX}_publico`.`tipo_recebimento_mercos_filial` MODIFY `TIPO_RECEBIMENTO_ID` INT(10) NULL DEFAULT '0';
UPDATE `${DB_PREFIX}_publico`.`tipo_recebimento_mercos_filial` x SET x.`TIPO_RECEBIMENTO_ID` = NULL WHERE x.`TIPO_RECEBIMENTO_ID` IS NOT NULL AND x.`TIPO_RECEBIMENTO_ID` <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`tip_rece` o WHERE o.CODIGO = x.`TIPO_RECEBIMENTO_ID`);
DELETE FROM `${DB_PREFIX}_publico`.`tipo_recebimento_mercos_ids` WHERE TRIM(IFNULL(MERCOS_ID, '')) IN ('', '0');
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'tipo_recebimento_mercos_ids' AND INDEX_NAME = 'IDX_TIPO_RECEBIMENTO_MERCOS_IDS_EMPRESA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`tipo_recebimento_mercos_ids` ADD KEY `IDX_TIPO_RECEBIMENTO_MERCOS_IDS_EMPRESA` (`EMPRESA_ID`, `MERCOS_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
UPDATE `${DB_PREFIX}_publico`.`tipo_recebimento_mercos_filial` k
  JOIN (SELECT `TIPO_RECEBIMENTO_ID` AS ent, EMPRESA_ID AS emp, MAX(ID) AS fica, MAX(INTEGRAR_MERCOS = 'S') AS algum_s
          FROM `${DB_PREFIX}_publico`.`tipo_recebimento_mercos_filial` WHERE `TIPO_RECEBIMENTO_ID` IS NOT NULL GROUP BY `TIPO_RECEBIMENTO_ID`, EMPRESA_ID HAVING COUNT(*) > 1) r ON k.ID = r.fica
   SET k.INTEGRAR_MERCOS = IF(r.algum_s = 1, 'S', k.INTEGRAR_MERCOS);
DELETE x FROM `${DB_PREFIX}_publico`.`tipo_recebimento_mercos_filial` x
  JOIN (SELECT `TIPO_RECEBIMENTO_ID` AS ent, EMPRESA_ID AS emp, MAX(ID) AS fica FROM `${DB_PREFIX}_publico`.`tipo_recebimento_mercos_filial` WHERE `TIPO_RECEBIMENTO_ID` IS NOT NULL
         GROUP BY `TIPO_RECEBIMENTO_ID`, EMPRESA_ID HAVING COUNT(*) > 1) r ON x.`TIPO_RECEBIMENTO_ID` = r.ent AND x.EMPRESA_ID = r.emp AND x.ID <> r.fica;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'tipo_recebimento_mercos_filial' AND INDEX_NAME = 'UNQ_TIPO_RECEBIMENTO_MERCOS_FILIAL');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`tipo_recebimento_mercos_filial` ADD UNIQUE KEY `UNQ_TIPO_RECEBIMENTO_MERCOS_FILIAL` (`TIPO_RECEBIMENTO_ID`, `EMPRESA_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 6. status: status_mercos_ids e status_mercos_filial --------------------------------------------------------------
USE `${DB_PREFIX}_publico`;
ALTER TABLE `${DB_PREFIX}_publico`.`status_mercos_ids` MODIFY `STATUS_ID` INT(10) NULL DEFAULT '0';
UPDATE `${DB_PREFIX}_publico`.`status_mercos_ids` x SET x.`STATUS_ID` = NULL WHERE x.`STATUS_ID` IS NOT NULL AND x.`STATUS_ID` <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_status` o WHERE o.CODIGO = x.`STATUS_ID`);
ALTER TABLE `${DB_PREFIX}_publico`.`status_mercos_filial` MODIFY `STATUS_ID` INT(10) NULL DEFAULT '0';
UPDATE `${DB_PREFIX}_publico`.`status_mercos_filial` x SET x.`STATUS_ID` = NULL WHERE x.`STATUS_ID` IS NOT NULL AND x.`STATUS_ID` <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_status` o WHERE o.CODIGO = x.`STATUS_ID`);
DELETE FROM `${DB_PREFIX}_publico`.`status_mercos_ids` WHERE TRIM(IFNULL(MERCOS_ID, '')) IN ('', '0');
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'status_mercos_ids' AND INDEX_NAME = 'IDX_STATUS_MERCOS_IDS_EMPRESA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`status_mercos_ids` ADD KEY `IDX_STATUS_MERCOS_IDS_EMPRESA` (`EMPRESA_ID`, `MERCOS_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
UPDATE `${DB_PREFIX}_publico`.`status_mercos_filial` k
  JOIN (SELECT `STATUS_ID` AS ent, EMPRESA_ID AS emp, MAX(ID) AS fica, MAX(INTEGRAR_MERCOS = 'S') AS algum_s
          FROM `${DB_PREFIX}_publico`.`status_mercos_filial` WHERE `STATUS_ID` IS NOT NULL GROUP BY `STATUS_ID`, EMPRESA_ID HAVING COUNT(*) > 1) r ON k.ID = r.fica
   SET k.INTEGRAR_MERCOS = IF(r.algum_s = 1, 'S', k.INTEGRAR_MERCOS);
DELETE x FROM `${DB_PREFIX}_publico`.`status_mercos_filial` x
  JOIN (SELECT `STATUS_ID` AS ent, EMPRESA_ID AS emp, MAX(ID) AS fica FROM `${DB_PREFIX}_publico`.`status_mercos_filial` WHERE `STATUS_ID` IS NOT NULL
         GROUP BY `STATUS_ID`, EMPRESA_ID HAVING COUNT(*) > 1) r ON x.`STATUS_ID` = r.ent AND x.EMPRESA_ID = r.emp AND x.ID <> r.fica;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'status_mercos_filial' AND INDEX_NAME = 'UNQ_STATUS_MERCOS_FILIAL');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`status_mercos_filial` ADD UNIQUE KEY `UNQ_STATUS_MERCOS_FILIAL` (`STATUS_ID`, `EMPRESA_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 7. tipo_pedido: tipo_pedido_mercos_ids e tipo_pedido_mercos_filial --------------------------------------------------------------
USE `${DB_PREFIX}_publico`;
ALTER TABLE `${DB_PREFIX}_publico`.`tipo_pedido_mercos_ids` MODIFY `TIPO_PEDIDO_ID` INT(10) NULL DEFAULT '0';
UPDATE `${DB_PREFIX}_publico`.`tipo_pedido_mercos_ids` x SET x.`TIPO_PEDIDO_ID` = NULL WHERE x.`TIPO_PEDIDO_ID` IS NOT NULL AND x.`TIPO_PEDIDO_ID` <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`tipos_pedidos` o WHERE o.CODIGO = x.`TIPO_PEDIDO_ID`);
ALTER TABLE `${DB_PREFIX}_publico`.`tipo_pedido_mercos_filial` MODIFY `TIPO_PEDIDO_ID` INT(10) NULL DEFAULT '0';
UPDATE `${DB_PREFIX}_publico`.`tipo_pedido_mercos_filial` x SET x.`TIPO_PEDIDO_ID` = NULL WHERE x.`TIPO_PEDIDO_ID` IS NOT NULL AND x.`TIPO_PEDIDO_ID` <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`tipos_pedidos` o WHERE o.CODIGO = x.`TIPO_PEDIDO_ID`);
DELETE FROM `${DB_PREFIX}_publico`.`tipo_pedido_mercos_ids` WHERE TRIM(IFNULL(MERCOS_ID, '')) IN ('', '0');
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'tipo_pedido_mercos_ids' AND INDEX_NAME = 'IDX_TIPO_PEDIDO_MERCOS_IDS_EMPRESA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`tipo_pedido_mercos_ids` ADD KEY `IDX_TIPO_PEDIDO_MERCOS_IDS_EMPRESA` (`EMPRESA_ID`, `MERCOS_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
UPDATE `${DB_PREFIX}_publico`.`tipo_pedido_mercos_filial` k
  JOIN (SELECT `TIPO_PEDIDO_ID` AS ent, EMPRESA_ID AS emp, MAX(ID) AS fica, MAX(INTEGRAR_MERCOS = 'S') AS algum_s
          FROM `${DB_PREFIX}_publico`.`tipo_pedido_mercos_filial` WHERE `TIPO_PEDIDO_ID` IS NOT NULL GROUP BY `TIPO_PEDIDO_ID`, EMPRESA_ID HAVING COUNT(*) > 1) r ON k.ID = r.fica
   SET k.INTEGRAR_MERCOS = IF(r.algum_s = 1, 'S', k.INTEGRAR_MERCOS);
DELETE x FROM `${DB_PREFIX}_publico`.`tipo_pedido_mercos_filial` x
  JOIN (SELECT `TIPO_PEDIDO_ID` AS ent, EMPRESA_ID AS emp, MAX(ID) AS fica FROM `${DB_PREFIX}_publico`.`tipo_pedido_mercos_filial` WHERE `TIPO_PEDIDO_ID` IS NOT NULL
         GROUP BY `TIPO_PEDIDO_ID`, EMPRESA_ID HAVING COUNT(*) > 1) r ON x.`TIPO_PEDIDO_ID` = r.ent AND x.EMPRESA_ID = r.emp AND x.ID <> r.fica;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'tipo_pedido_mercos_filial' AND INDEX_NAME = 'UNQ_TIPO_PEDIDO_MERCOS_FILIAL');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`tipo_pedido_mercos_filial` ADD UNIQUE KEY `UNQ_TIPO_PEDIDO_MERCOS_FILIAL` (`TIPO_PEDIDO_ID`, `EMPRESA_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 8. produto: produto_mercos_ids e produto_mercos_filial --------------------------------------------------------------
USE `${DB_PREFIX}_publico`;
ALTER TABLE `${DB_PREFIX}_publico`.`produto_mercos_ids` MODIFY `PRODUTO_ID` INT(10) NULL DEFAULT '0';
UPDATE `${DB_PREFIX}_publico`.`produto_mercos_ids` x SET x.`PRODUTO_ID` = NULL WHERE x.`PRODUTO_ID` IS NOT NULL AND x.`PRODUTO_ID` <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_prod` o WHERE o.CODIGO = x.`PRODUTO_ID`);
ALTER TABLE `${DB_PREFIX}_publico`.`produto_mercos_filial` MODIFY `PRODUTO_ID` INT(10) NULL DEFAULT '0';
UPDATE `${DB_PREFIX}_publico`.`produto_mercos_filial` x SET x.`PRODUTO_ID` = NULL WHERE x.`PRODUTO_ID` IS NOT NULL AND x.`PRODUTO_ID` <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_prod` o WHERE o.CODIGO = x.`PRODUTO_ID`);
DELETE FROM `${DB_PREFIX}_publico`.`produto_mercos_ids` WHERE TRIM(IFNULL(MERCOS_ID, '')) IN ('', '0');
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'produto_mercos_ids' AND INDEX_NAME = 'IDX_PRODUTO_MERCOS_IDS_EMPRESA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`produto_mercos_ids` ADD KEY `IDX_PRODUTO_MERCOS_IDS_EMPRESA` (`EMPRESA_ID`, `MERCOS_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
UPDATE `${DB_PREFIX}_publico`.`produto_mercos_filial` k
  JOIN (SELECT `PRODUTO_ID` AS ent, EMPRESA_ID AS emp, MAX(ID) AS fica, MAX(INTEGRAR_MERCOS = 'S') AS algum_s
          FROM `${DB_PREFIX}_publico`.`produto_mercos_filial` WHERE `PRODUTO_ID` IS NOT NULL GROUP BY `PRODUTO_ID`, EMPRESA_ID HAVING COUNT(*) > 1) r ON k.ID = r.fica
   SET k.INTEGRAR_MERCOS = IF(r.algum_s = 1, 'S', k.INTEGRAR_MERCOS);
DELETE x FROM `${DB_PREFIX}_publico`.`produto_mercos_filial` x
  JOIN (SELECT `PRODUTO_ID` AS ent, EMPRESA_ID AS emp, MAX(ID) AS fica FROM `${DB_PREFIX}_publico`.`produto_mercos_filial` WHERE `PRODUTO_ID` IS NOT NULL
         GROUP BY `PRODUTO_ID`, EMPRESA_ID HAVING COUNT(*) > 1) r ON x.`PRODUTO_ID` = r.ent AND x.EMPRESA_ID = r.emp AND x.ID <> r.fica;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'produto_mercos_filial' AND INDEX_NAME = 'UNQ_PRODUTO_MERCOS_FILIAL');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`produto_mercos_filial` ADD UNIQUE KEY `UNQ_PRODUTO_MERCOS_FILIAL` (`PRODUTO_ID`, `EMPRESA_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- Conferência: o mesmo código da Mercos ligado a mais de um registro na mesma empresa (não corrigido) -------------
SELECT 'cliente_mercos_ids: codigo da Mercos em mais de um registro' AS aviso, EMPRESA_ID, MERCOS_ID, GROUP_CONCAT(DISTINCT `CLIENTE_ID`) AS registros
  FROM `${DB_PREFIX}_publico`.`cliente_mercos_ids` WHERE `CLIENTE_ID` IS NOT NULL GROUP BY EMPRESA_ID, MERCOS_ID HAVING COUNT(DISTINCT `CLIENTE_ID`) > 1;
SELECT 'fornecedor_mercos_ids: codigo da Mercos em mais de um registro' AS aviso, EMPRESA_ID, MERCOS_ID, GROUP_CONCAT(DISTINCT `FORNECEDOR_ID`) AS registros
  FROM `${DB_PREFIX}_publico`.`fornecedor_mercos_ids` WHERE `FORNECEDOR_ID` IS NOT NULL GROUP BY EMPRESA_ID, MERCOS_ID HAVING COUNT(DISTINCT `FORNECEDOR_ID`) > 1;
SELECT 'forma_pagamento_mercos_ids: codigo da Mercos em mais de um registro' AS aviso, EMPRESA_ID, MERCOS_ID, GROUP_CONCAT(DISTINCT `FORMA_PAGAMENTO_ID`) AS registros
  FROM `${DB_PREFIX}_publico`.`forma_pagamento_mercos_ids` WHERE `FORMA_PAGAMENTO_ID` IS NOT NULL GROUP BY EMPRESA_ID, MERCOS_ID HAVING COUNT(DISTINCT `FORMA_PAGAMENTO_ID`) > 1;
SELECT 'tipo_recebimento_mercos_ids: codigo da Mercos em mais de um registro' AS aviso, EMPRESA_ID, MERCOS_ID, GROUP_CONCAT(DISTINCT `TIPO_RECEBIMENTO_ID`) AS registros
  FROM `${DB_PREFIX}_publico`.`tipo_recebimento_mercos_ids` WHERE `TIPO_RECEBIMENTO_ID` IS NOT NULL GROUP BY EMPRESA_ID, MERCOS_ID HAVING COUNT(DISTINCT `TIPO_RECEBIMENTO_ID`) > 1;
SELECT 'status_mercos_ids: codigo da Mercos em mais de um registro' AS aviso, EMPRESA_ID, MERCOS_ID, GROUP_CONCAT(DISTINCT `STATUS_ID`) AS registros
  FROM `${DB_PREFIX}_publico`.`status_mercos_ids` WHERE `STATUS_ID` IS NOT NULL GROUP BY EMPRESA_ID, MERCOS_ID HAVING COUNT(DISTINCT `STATUS_ID`) > 1;
SELECT 'tipo_pedido_mercos_ids: codigo da Mercos em mais de um registro' AS aviso, EMPRESA_ID, MERCOS_ID, GROUP_CONCAT(DISTINCT `TIPO_PEDIDO_ID`) AS registros
  FROM `${DB_PREFIX}_publico`.`tipo_pedido_mercos_ids` WHERE `TIPO_PEDIDO_ID` IS NOT NULL GROUP BY EMPRESA_ID, MERCOS_ID HAVING COUNT(DISTINCT `TIPO_PEDIDO_ID`) > 1;
SELECT 'produto_mercos_ids: codigo da Mercos em mais de um registro' AS aviso, EMPRESA_ID, MERCOS_ID, GROUP_CONCAT(DISTINCT `PRODUTO_ID`) AS registros
  FROM `${DB_PREFIX}_publico`.`produto_mercos_ids` WHERE `PRODUTO_ID` IS NOT NULL GROUP BY EMPRESA_ID, MERCOS_ID HAVING COUNT(DISTINCT `PRODUTO_ID`) > 1;
