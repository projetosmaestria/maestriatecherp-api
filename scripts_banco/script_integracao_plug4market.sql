-- ==============================================================================
-- Integração Xkey Marketplace (hub Plug4Market) no SAX Web — etapa 0 (28/11/2026): revisão do banco
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Levantamento e decisões: api/docs/xkey_marketplace/README.md
--
-- A estrutura das tabelas do Plug4Market varia entre as bases (o desktop criou cada uma em versões diferentes): todo
-- comando confere antes, no information_schema, se a tabela, a coluna e o índice existem.
--
--   1. principal.integracao_plug4market     (uma linha por empresa)
--        - repetidas por empresa: listadas; chave única UNQ_INTEGRACAO_PLUG4MARKET_EMPRESA só sem repetidas (com
--          repetidas, só o índice IDX_INTEGRACAO_PLUG4MARKET_EMPRESA); nada é apagado;
--        - EMPRESA_ID passa a aceitar nulo e a empresa que não existe em principal.empresas vira NULL (a linha fica);
--        - colunas novas da web (o desktop não as lê; a gravação do desktop lista as colunas dele e não as apaga):
--            PROCESSADO_POR     DESKTOP (padrão) | WEB — quem processa a integração desta empresa (nunca os dois)
--            CREDENCIAIS_WEB    usuário e senha da Xkey Marketplace cifrados pela API (AES-256-GCM, chave fora do banco)
--            TOKEN_WEB          token e refresh token da loja obtidos pela web, cifrados pela API
--            VALIDADE_TOKEN_WEB validade do TOKEN_WEB (agora + 23 h, como o desktop)
--            FOTOS_ORIGEM       URL (fotos servidas pela API, etapa 6) | FTP (servidor FTP do desktop); NULL = FTP
--            DATA_ALTERACAO_WEB última gravação da configuração pela web
--   2. principal.integracao_plug4market_setor_est: o índice "UNQ_PLUG4MARKET_SETOR__ESTOQUE" do desktop NÃO é único:
--        cria UNQ_PLUG4MARKET_SETOR_EST (integração + setor) só sem repetidos e só então tira o índice antigo.
--   3. principal.vendedores_sax_plug4market (de-para canal de venda → vendedor): índices (integração + canal) e
--        (vendedor); USUARIO_ID passa a aceitar nulo; vendedor, integração, tipo de recebimento e forma de pagamento que
--        não existem viram NULL (o 0 do desktop, "sem vínculo", fica).
--   4. principal.cad_orca: índice IDX_CAD_ORCA_PLUG4MARKET_ID (PLUG4MARKET_ID), para achar o pedido do marketplace.
--   5. publico.produto|padronizado|grade_plug4market_filial (item marcado para a empresa):
--        - item (cad_prod / cad_padr / grades) e empresa que não existem viram NULL (colunas passam a aceitar nulo);
--        - chave única (item + empresa) só sem repetidos; com repetidos, índice comum e o relatório.
--   6. publico.produto|padronizado|grade_plug4market_anuncio: índice (EMPRESA_ID, PLUG4MARKET_ID) para achar o item
--        pelo SKU do pedido. O SKU NÃO recebe chave única (o desktop grava o mesmo SKU em itens diferentes; a API vai
--        recusar SKU repetido ao gravar, com 422).
--   7. xlog.log_plug4market (NOVA, só da web): chamadas à Xkey Marketplace, sem token, senha nem dados pessoais.
--   8. Relatórios (só SELECT): SKU repetido na mesma empresa e pedido do marketplace gravado mais de uma vez.
--
-- Órfãos: nenhum registro é apagado; o campo do vínculo com o que não existe mais recebe NULL. Sem chave estrangeira
-- nova (o desktop grava 0 para "sem vínculo").
-- Impacto no SAX desktop: nenhum no funcionamento — colunas novas com padrão/aceitando nulo e não lidas pelo desktop;
-- NULL é lido como 0 (AsInteger) nos campos que passam a aceitar nulo; as chaves únicas só recusam vínculo repetido,
-- que o desktop não grava de propósito. O índice em cad_orca acelera também o desktop.
-- Reexecutável (CREATE TABLE IF NOT EXISTS; tabelas, colunas e índices conferidos antes).
-- ==============================================================================

SET NAMES utf8;

-- 1. integracao_plug4market ---------------------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;

SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_plug4market');

-- EMPRESA_ID aceita nulo (a empresa que não existe vira NULL)
SET @naonulo := (SELECT COUNT(*) FROM information_schema.COLUMNS
                  WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_plug4market' AND COLUMN_NAME = 'EMPRESA_ID' AND IS_NULLABLE = 'NO');
SET @sql := IF(@naonulo > 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_plug4market` MODIFY `EMPRESA_ID` INT(10) NULL DEFAULT ''0''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @sql := IF(@tabela > 0,
  'SELECT ''integracao_plug4market: empresa que nao existe (vira NULL)'' AS aviso, i.ID, i.EMPRESA_ID FROM `${DB_PREFIX}_principal`.`integracao_plug4market` i
    WHERE i.EMPRESA_ID IS NOT NULL AND i.EMPRESA_ID <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`empresas` e WHERE e.FILIAL = i.EMPRESA_ID)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@tabela > 0,
  'UPDATE `${DB_PREFIX}_principal`.`integracao_plug4market` i SET i.EMPRESA_ID = NULL
    WHERE i.EMPRESA_ID IS NOT NULL AND i.EMPRESA_ID <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`empresas` e WHERE e.FILIAL = i.EMPRESA_ID)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- Repetidas por empresa (listadas; a chave única só é criada sem elas)
SET @sql := IF(@tabela > 0,
  'SELECT ''integracao_plug4market: empresa repetida (chave unica NAO criada)'' AS aviso, EMPRESA_ID, COUNT(*) AS qtd, GROUP_CONCAT(ID) AS ids
     FROM `${DB_PREFIX}_principal`.`integracao_plug4market` WHERE EMPRESA_ID IS NOT NULL GROUP BY EMPRESA_ID HAVING COUNT(*) > 1',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @repetidas := 0;
SET @sql := IF(@tabela > 0,
  'SELECT COUNT(*) INTO @repetidas FROM (SELECT EMPRESA_ID FROM `${DB_PREFIX}_principal`.`integracao_plug4market` WHERE EMPRESA_ID IS NOT NULL GROUP BY EMPRESA_ID HAVING COUNT(*) > 1) r',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_plug4market' AND INDEX_NAME IN ('UNQ_INTEGRACAO_PLUG4MARKET_EMPRESA', 'IDX_INTEGRACAO_PLUG4MARKET_EMPRESA'));
SET @sql := IF(@tabela > 0 AND @existe = 0,
  IF(@repetidas = 0,
    'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_plug4market` ADD UNIQUE KEY `UNQ_INTEGRACAO_PLUG4MARKET_EMPRESA` (`EMPRESA_ID`)',
    'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_plug4market` ADD INDEX `IDX_INTEGRACAO_PLUG4MARKET_EMPRESA` (`EMPRESA_ID`)'),
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- Colunas da web
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_plug4market' AND COLUMN_NAME = 'PROCESSADO_POR');
SET @sql := IF(@tabela > 0 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_plug4market` ADD COLUMN `PROCESSADO_POR` VARCHAR(10) DEFAULT ''DESKTOP'' COMMENT ''SAX Web: DESKTOP (padrao) ou WEB = a API processa a integracao desta empresa e o desktop pula. Nunca os dois''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_plug4market' AND COLUMN_NAME = 'CREDENCIAIS_WEB');
SET @sql := IF(@tabela > 0 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_plug4market` ADD COLUMN `CREDENCIAIS_WEB` TEXT COMMENT ''SAX Web: usuario e senha da Xkey Marketplace cifrados pela API (AES-256-GCM, chave fora do banco)''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_plug4market' AND COLUMN_NAME = 'TOKEN_WEB');
SET @sql := IF(@tabela > 0 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_plug4market` ADD COLUMN `TOKEN_WEB` TEXT COMMENT ''SAX Web: token e refresh token da loja obtidos pela web, cifrados pela API''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_plug4market' AND COLUMN_NAME = 'VALIDADE_TOKEN_WEB');
SET @sql := IF(@tabela > 0 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_plug4market` ADD COLUMN `VALIDADE_TOKEN_WEB` DATETIME DEFAULT NULL COMMENT ''SAX Web: validade do TOKEN_WEB (agora + 23 h)''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_plug4market' AND COLUMN_NAME = 'FOTOS_ORIGEM');
SET @sql := IF(@tabela > 0 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_plug4market` ADD COLUMN `FOTOS_ORIGEM` VARCHAR(10) DEFAULT NULL COMMENT ''SAX Web: URL (fotos por endereco publico servido pela API) ou FTP (servidor FTP do desktop). NULL = FTP''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_plug4market' AND COLUMN_NAME = 'DATA_ALTERACAO_WEB');
SET @sql := IF(@tabela > 0 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_plug4market` ADD COLUMN `DATA_ALTERACAO_WEB` DATETIME DEFAULT NULL COMMENT ''SAX Web: ultima gravacao da configuracao pela web''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 2. integracao_plug4market_setor_est: unicidade (integração + setor) ------------------------------------------------
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_plug4market_setor_est');
SET @sql := IF(@tabela > 0,
  'SELECT ''integracao_plug4market_setor_est: setor repetido na integracao (chave unica NAO criada)'' AS aviso, INTEGRACAO_PLUG4MARKET_ID, SETOR_ESTOQUE_ID, COUNT(*) AS qtd
     FROM `${DB_PREFIX}_principal`.`integracao_plug4market_setor_est` GROUP BY INTEGRACAO_PLUG4MARKET_ID, SETOR_ESTOQUE_ID HAVING COUNT(*) > 1',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @repetidas := 0;
SET @sql := IF(@tabela > 0,
  'SELECT COUNT(*) INTO @repetidas FROM (SELECT 1 FROM `${DB_PREFIX}_principal`.`integracao_plug4market_setor_est` GROUP BY INTEGRACAO_PLUG4MARKET_ID, SETOR_ESTOQUE_ID HAVING COUNT(*) > 1) r',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_plug4market_setor_est' AND INDEX_NAME = 'UNQ_PLUG4MARKET_SETOR_EST');
SET @sql := IF(@tabela > 0 AND @existe = 0 AND @repetidas = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_plug4market_setor_est` ADD UNIQUE KEY `UNQ_PLUG4MARKET_SETOR_EST` (`INTEGRACAO_PLUG4MARKET_ID`, `SETOR_ESTOQUE_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
-- O índice antigo (não único) só sai depois que a chave única existe (ela atende a chave estrangeira da integração)
SET @unica := (SELECT COUNT(*) FROM information_schema.STATISTICS
                WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_plug4market_setor_est' AND INDEX_NAME = 'UNQ_PLUG4MARKET_SETOR_EST');
SET @antigo := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_plug4market_setor_est' AND INDEX_NAME = 'UNQ_PLUG4MARKET_SETOR__ESTOQUE' AND NON_UNIQUE = 1);
SET @sql := IF(@unica > 0 AND @antigo > 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_plug4market_setor_est` DROP INDEX `UNQ_PLUG4MARKET_SETOR__ESTOQUE`',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 3. vendedores_sax_plug4market (canal de venda → vendedor, tipo de recebimento e forma de pagamento) ------------------
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'vendedores_sax_plug4market');
SET @naonulo := (SELECT COUNT(*) FROM information_schema.COLUMNS
                  WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'vendedores_sax_plug4market' AND COLUMN_NAME = 'USUARIO_ID' AND IS_NULLABLE = 'NO');
SET @sql := IF(@naonulo > 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`vendedores_sax_plug4market` MODIFY `USUARIO_ID` INT(10) NULL DEFAULT ''0''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@tabela > 0,
  'SELECT ''vendedores_sax_plug4market: vinculo com registro que nao existe (vira NULL)'' AS aviso, v.ID, v.INTEGRACAO_PLUG4MARKET_ID, v.USUARIO_ID, v.TIPO_RECEBIMENTO_ID, v.FORMA_PAGAMENTO_ID
     FROM `${DB_PREFIX}_principal`.`vendedores_sax_plug4market` v
    WHERE (IFNULL(v.INTEGRACAO_PLUG4MARKET_ID, 0) <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`integracao_plug4market` i WHERE i.ID = v.INTEGRACAO_PLUG4MARKET_ID))
       OR (IFNULL(v.USUARIO_ID, 0) <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_vend` c WHERE c.CODIGO = v.USUARIO_ID))
       OR (IFNULL(v.TIPO_RECEBIMENTO_ID, 0) <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`tip_rece` t WHERE t.CODIGO = v.TIPO_RECEBIMENTO_ID))
       OR (IFNULL(v.FORMA_PAGAMENTO_ID, 0) <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_fpgt` f WHERE f.CODIGO = v.FORMA_PAGAMENTO_ID))',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@tabela > 0,
  'UPDATE `${DB_PREFIX}_principal`.`vendedores_sax_plug4market` v SET v.INTEGRACAO_PLUG4MARKET_ID = NULL
    WHERE IFNULL(v.INTEGRACAO_PLUG4MARKET_ID, 0) <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`integracao_plug4market` i WHERE i.ID = v.INTEGRACAO_PLUG4MARKET_ID)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@tabela > 0,
  'UPDATE `${DB_PREFIX}_principal`.`vendedores_sax_plug4market` v SET v.USUARIO_ID = NULL
    WHERE IFNULL(v.USUARIO_ID, 0) <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_vend` c WHERE c.CODIGO = v.USUARIO_ID)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@tabela > 0,
  'UPDATE `${DB_PREFIX}_principal`.`vendedores_sax_plug4market` v SET v.TIPO_RECEBIMENTO_ID = NULL
    WHERE IFNULL(v.TIPO_RECEBIMENTO_ID, 0) <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`tip_rece` t WHERE t.CODIGO = v.TIPO_RECEBIMENTO_ID)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@tabela > 0,
  'UPDATE `${DB_PREFIX}_principal`.`vendedores_sax_plug4market` v SET v.FORMA_PAGAMENTO_ID = NULL
    WHERE IFNULL(v.FORMA_PAGAMENTO_ID, 0) <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_fpgt` f WHERE f.CODIGO = v.FORMA_PAGAMENTO_ID)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@tabela > 0,
  'SELECT ''vendedores_sax_plug4market: canal com mais de um vendedor na mesma integracao (vale o primeiro)'' AS aviso, INTEGRACAO_PLUG4MARKET_ID, PLUG4MARKET_ID, COUNT(*) AS qtd, GROUP_CONCAT(ID) AS ids
     FROM `${DB_PREFIX}_principal`.`vendedores_sax_plug4market` GROUP BY INTEGRACAO_PLUG4MARKET_ID, PLUG4MARKET_ID HAVING COUNT(*) > 1',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'vendedores_sax_plug4market' AND INDEX_NAME = 'IDX_VENDEDORES_PLUG4MARKET_CANAL');
SET @sql := IF(@tabela > 0 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`vendedores_sax_plug4market` ADD INDEX `IDX_VENDEDORES_PLUG4MARKET_CANAL` (`INTEGRACAO_PLUG4MARKET_ID`, `PLUG4MARKET_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'vendedores_sax_plug4market' AND INDEX_NAME = 'IDX_VENDEDORES_PLUG4MARKET_USUARIO');
SET @sql := IF(@tabela > 0 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`vendedores_sax_plug4market` ADD INDEX `IDX_VENDEDORES_PLUG4MARKET_USUARIO` (`USUARIO_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 4. cad_orca: pedido do marketplace ----------------------------------------------------------------------------------
SET @coluna := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_orca' AND COLUMN_NAME = 'PLUG4MARKET_ID');
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_orca' AND COLUMN_NAME = 'PLUG4MARKET_ID' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@coluna > 0 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`cad_orca` ADD INDEX `IDX_CAD_ORCA_PLUG4MARKET_ID` (`PLUG4MARKET_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 7. Log das chamadas (xlog) -------------------------------------------------------------------------------------------
USE `${DB_PREFIX}_xlog`;
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_xlog`.`log_plug4market` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `DATA` datetime NOT NULL,
  `METODO` varchar(7) NOT NULL DEFAULT '',
  `ROTA` varchar(250) NOT NULL DEFAULT '' COMMENT 'Caminho sem a URL base e sem a query',
  `STATUS` smallint(5) NOT NULL DEFAULT '0' COMMENT '0 = sem resposta',
  `DURACAO_MS` int(10) NOT NULL DEFAULT '0',
  `TENTATIVA` tinyint(3) unsigned NOT NULL DEFAULT '1',
  `ORIGEM` varchar(30) DEFAULT NULL COMMENT 'testar, token, pedidos, fila...',
  `RESUMO` varchar(500) DEFAULT NULL COMMENT 'Erro resumido, sem token, senha nem dados pessoais',
  PRIMARY KEY (`ID`),
  KEY `IDX_LOG_PLUG4MARKET_EMPRESA_DATA` (`EMPRESA_ID`, `DATA`),
  KEY `IDX_LOG_PLUG4MARKET_DATA` (`DATA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Xkey Marketplace (Plug4Market): chamadas feitas pelo SAX Web';

-- 5 e 6. Itens marcados para a empresa e anúncios (publico) -----------------------------------------------------------
USE `${DB_PREFIX}_publico`;

-- produto_plug4market_filial ----------------------------------------------------------------------------------------
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'produto_plug4market_filial');
SET @naonulo := (SELECT COUNT(*) FROM information_schema.COLUMNS
                  WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'produto_plug4market_filial' AND COLUMN_NAME = 'PRODUTO_ID' AND IS_NULLABLE = 'NO');
SET @sql := IF(@naonulo > 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`produto_plug4market_filial` MODIFY `PRODUTO_ID` INT(10) NULL DEFAULT ''0''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @naonulo := (SELECT COUNT(*) FROM information_schema.COLUMNS
                  WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'produto_plug4market_filial' AND COLUMN_NAME = 'EMPRESA_ID' AND IS_NULLABLE = 'NO');
SET @sql := IF(@naonulo > 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`produto_plug4market_filial` MODIFY `EMPRESA_ID` INT(10) NULL DEFAULT ''0''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@tabela > 0,
  'SELECT ''produto_plug4market_filial: produto ou empresa que nao existe (vira NULL)'' AS aviso, f.ID, f.PRODUTO_ID, f.EMPRESA_ID FROM `${DB_PREFIX}_publico`.`produto_plug4market_filial` f
    WHERE (IFNULL(f.PRODUTO_ID, 0) <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_prod` p WHERE p.CODIGO = f.PRODUTO_ID))
       OR (IFNULL(f.EMPRESA_ID, 0) <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`empresas` e WHERE e.FILIAL = f.EMPRESA_ID))',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@tabela > 0,
  'UPDATE `${DB_PREFIX}_publico`.`produto_plug4market_filial` f SET f.PRODUTO_ID = NULL
    WHERE IFNULL(f.PRODUTO_ID, 0) <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_prod` p WHERE p.CODIGO = f.PRODUTO_ID)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@tabela > 0,
  'UPDATE `${DB_PREFIX}_publico`.`produto_plug4market_filial` f SET f.EMPRESA_ID = NULL
    WHERE IFNULL(f.EMPRESA_ID, 0) <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`empresas` e WHERE e.FILIAL = f.EMPRESA_ID)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@tabela > 0,
  'SELECT ''produto_plug4market_filial: produto repetido na empresa (chave unica NAO criada)'' AS aviso, PRODUTO_ID, EMPRESA_ID, COUNT(*) AS qtd, GROUP_CONCAT(ID) AS ids
     FROM `${DB_PREFIX}_publico`.`produto_plug4market_filial` WHERE PRODUTO_ID IS NOT NULL AND EMPRESA_ID IS NOT NULL GROUP BY PRODUTO_ID, EMPRESA_ID HAVING COUNT(*) > 1',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @repetidas := 0;
SET @sql := IF(@tabela > 0,
  'SELECT COUNT(*) INTO @repetidas FROM (SELECT 1 FROM `${DB_PREFIX}_publico`.`produto_plug4market_filial` WHERE PRODUTO_ID IS NOT NULL AND EMPRESA_ID IS NOT NULL GROUP BY PRODUTO_ID, EMPRESA_ID HAVING COUNT(*) > 1) r',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'produto_plug4market_filial' AND INDEX_NAME IN ('UNQ_PRODUTO_PLUG4MARKET_FILIAL', 'IDX_PRODUTO_PLUG4MARKET_FILIAL'));
SET @sql := IF(@tabela > 0 AND @existe = 0,
  IF(@repetidas = 0,
    'ALTER TABLE `${DB_PREFIX}_publico`.`produto_plug4market_filial` ADD UNIQUE KEY `UNQ_PRODUTO_PLUG4MARKET_FILIAL` (`PRODUTO_ID`, `EMPRESA_ID`)',
    'ALTER TABLE `${DB_PREFIX}_publico`.`produto_plug4market_filial` ADD INDEX `IDX_PRODUTO_PLUG4MARKET_FILIAL` (`PRODUTO_ID`, `EMPRESA_ID`)'),
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- padronizado_plug4market_filial ------------------------------------------------------------------------------------
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'padronizado_plug4market_filial');
SET @naonulo := (SELECT COUNT(*) FROM information_schema.COLUMNS
                  WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'padronizado_plug4market_filial' AND COLUMN_NAME = 'PADRONIZADO_ID' AND IS_NULLABLE = 'NO');
SET @sql := IF(@naonulo > 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`padronizado_plug4market_filial` MODIFY `PADRONIZADO_ID` INT(10) NULL DEFAULT ''0''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @naonulo := (SELECT COUNT(*) FROM information_schema.COLUMNS
                  WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'padronizado_plug4market_filial' AND COLUMN_NAME = 'EMPRESA_ID' AND IS_NULLABLE = 'NO');
SET @sql := IF(@naonulo > 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`padronizado_plug4market_filial` MODIFY `EMPRESA_ID` INT(10) NULL DEFAULT ''0''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@tabela > 0,
  'SELECT ''padronizado_plug4market_filial: padronizado ou empresa que nao existe (vira NULL)'' AS aviso, f.ID, f.PADRONIZADO_ID, f.EMPRESA_ID FROM `${DB_PREFIX}_publico`.`padronizado_plug4market_filial` f
    WHERE (IFNULL(f.PADRONIZADO_ID, 0) <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_padr` p WHERE p.CODIGO = f.PADRONIZADO_ID))
       OR (IFNULL(f.EMPRESA_ID, 0) <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`empresas` e WHERE e.FILIAL = f.EMPRESA_ID))',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@tabela > 0,
  'UPDATE `${DB_PREFIX}_publico`.`padronizado_plug4market_filial` f SET f.PADRONIZADO_ID = NULL
    WHERE IFNULL(f.PADRONIZADO_ID, 0) <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_padr` p WHERE p.CODIGO = f.PADRONIZADO_ID)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@tabela > 0,
  'UPDATE `${DB_PREFIX}_publico`.`padronizado_plug4market_filial` f SET f.EMPRESA_ID = NULL
    WHERE IFNULL(f.EMPRESA_ID, 0) <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`empresas` e WHERE e.FILIAL = f.EMPRESA_ID)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@tabela > 0,
  'SELECT ''padronizado_plug4market_filial: padronizado repetido na empresa (chave unica NAO criada)'' AS aviso, PADRONIZADO_ID, EMPRESA_ID, COUNT(*) AS qtd, GROUP_CONCAT(ID) AS ids
     FROM `${DB_PREFIX}_publico`.`padronizado_plug4market_filial` WHERE PADRONIZADO_ID IS NOT NULL AND EMPRESA_ID IS NOT NULL GROUP BY PADRONIZADO_ID, EMPRESA_ID HAVING COUNT(*) > 1',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @repetidas := 0;
SET @sql := IF(@tabela > 0,
  'SELECT COUNT(*) INTO @repetidas FROM (SELECT 1 FROM `${DB_PREFIX}_publico`.`padronizado_plug4market_filial` WHERE PADRONIZADO_ID IS NOT NULL AND EMPRESA_ID IS NOT NULL GROUP BY PADRONIZADO_ID, EMPRESA_ID HAVING COUNT(*) > 1) r',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'padronizado_plug4market_filial' AND INDEX_NAME IN ('UNQ_PADRONIZADO_PLUG4MARKET_FILIAL', 'IDX_PADRONIZADO_PLUG4MARKET_FILIAL'));
SET @sql := IF(@tabela > 0 AND @existe = 0,
  IF(@repetidas = 0,
    'ALTER TABLE `${DB_PREFIX}_publico`.`padronizado_plug4market_filial` ADD UNIQUE KEY `UNQ_PADRONIZADO_PLUG4MARKET_FILIAL` (`PADRONIZADO_ID`, `EMPRESA_ID`)',
    'ALTER TABLE `${DB_PREFIX}_publico`.`padronizado_plug4market_filial` ADD INDEX `IDX_PADRONIZADO_PLUG4MARKET_FILIAL` (`PADRONIZADO_ID`, `EMPRESA_ID`)'),
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- grade_plug4market_filial ------------------------------------------------------------------------------------------
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'grade_plug4market_filial');
SET @naonulo := (SELECT COUNT(*) FROM information_schema.COLUMNS
                  WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'grade_plug4market_filial' AND COLUMN_NAME = 'GRADE_ID' AND IS_NULLABLE = 'NO');
SET @sql := IF(@naonulo > 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`grade_plug4market_filial` MODIFY `GRADE_ID` INT(10) NULL DEFAULT ''0''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @naonulo := (SELECT COUNT(*) FROM information_schema.COLUMNS
                  WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'grade_plug4market_filial' AND COLUMN_NAME = 'EMPRESA_ID' AND IS_NULLABLE = 'NO');
SET @sql := IF(@naonulo > 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`grade_plug4market_filial` MODIFY `EMPRESA_ID` INT(10) NULL DEFAULT ''0''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@tabela > 0,
  'SELECT ''grade_plug4market_filial: grade ou empresa que nao existe (vira NULL)'' AS aviso, f.ID, f.GRADE_ID, f.EMPRESA_ID FROM `${DB_PREFIX}_publico`.`grade_plug4market_filial` f
    WHERE (IFNULL(f.GRADE_ID, 0) <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`grades` g WHERE g.CODIGO = f.GRADE_ID))
       OR (IFNULL(f.EMPRESA_ID, 0) <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`empresas` e WHERE e.FILIAL = f.EMPRESA_ID))',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@tabela > 0,
  'UPDATE `${DB_PREFIX}_publico`.`grade_plug4market_filial` f SET f.GRADE_ID = NULL
    WHERE IFNULL(f.GRADE_ID, 0) <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`grades` g WHERE g.CODIGO = f.GRADE_ID)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@tabela > 0,
  'UPDATE `${DB_PREFIX}_publico`.`grade_plug4market_filial` f SET f.EMPRESA_ID = NULL
    WHERE IFNULL(f.EMPRESA_ID, 0) <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`empresas` e WHERE e.FILIAL = f.EMPRESA_ID)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@tabela > 0,
  'SELECT ''grade_plug4market_filial: grade repetida na empresa (chave unica NAO criada)'' AS aviso, GRADE_ID, EMPRESA_ID, COUNT(*) AS qtd, GROUP_CONCAT(ID) AS ids
     FROM `${DB_PREFIX}_publico`.`grade_plug4market_filial` WHERE GRADE_ID IS NOT NULL AND EMPRESA_ID IS NOT NULL GROUP BY GRADE_ID, EMPRESA_ID HAVING COUNT(*) > 1',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @repetidas := 0;
SET @sql := IF(@tabela > 0,
  'SELECT COUNT(*) INTO @repetidas FROM (SELECT 1 FROM `${DB_PREFIX}_publico`.`grade_plug4market_filial` WHERE GRADE_ID IS NOT NULL AND EMPRESA_ID IS NOT NULL GROUP BY GRADE_ID, EMPRESA_ID HAVING COUNT(*) > 1) r',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'grade_plug4market_filial' AND INDEX_NAME IN ('UNQ_GRADE_PLUG4MARKET_FILIAL', 'IDX_GRADE_PLUG4MARKET_FILIAL'));
SET @sql := IF(@tabela > 0 AND @existe = 0,
  IF(@repetidas = 0,
    'ALTER TABLE `${DB_PREFIX}_publico`.`grade_plug4market_filial` ADD UNIQUE KEY `UNQ_GRADE_PLUG4MARKET_FILIAL` (`GRADE_ID`, `EMPRESA_ID`)',
    'ALTER TABLE `${DB_PREFIX}_publico`.`grade_plug4market_filial` ADD INDEX `IDX_GRADE_PLUG4MARKET_FILIAL` (`GRADE_ID`, `EMPRESA_ID`)'),
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- Anúncios: índice empresa + SKU (achar o item pelo SKU do pedido) ---------------------------------------------------
SET @tabela := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'produto_plug4market_anuncio' AND COLUMN_NAME = 'PLUG4MARKET_ID');
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'produto_plug4market_anuncio' AND INDEX_NAME = 'IDX_PRODUTO_PLUG4MARKET_SKU');
SET @sql := IF(@tabela > 0 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`produto_plug4market_anuncio` ADD INDEX `IDX_PRODUTO_PLUG4MARKET_SKU` (`EMPRESA_ID`, `PLUG4MARKET_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @tabela := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'grade_plug4market_anuncio' AND COLUMN_NAME = 'PLUG4MARKET_ID');
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'grade_plug4market_anuncio' AND INDEX_NAME = 'IDX_GRADE_PLUG4MARKET_SKU');
SET @sql := IF(@tabela > 0 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`grade_plug4market_anuncio` ADD INDEX `IDX_GRADE_PLUG4MARKET_SKU` (`EMPRESA_ID`, `PLUG4MARKET_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @tabela := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'padronizado_plug4market_anuncio' AND COLUMN_NAME = 'PLUG4MARKET_ID');
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'padronizado_plug4market_anuncio' AND INDEX_NAME = 'IDX_PADRONIZADO_PLUG4MARKET_SKU');
SET @sql := IF(@tabela > 0 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`padronizado_plug4market_anuncio` ADD INDEX `IDX_PADRONIZADO_PLUG4MARKET_SKU` (`EMPRESA_ID`, `PLUG4MARKET_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 8. Relatórios (só leitura) -----------------------------------------------------------------------------------------
-- SKU repetido na mesma empresa (o pedido com esse SKU não acha um item só; a API vai recusar SKU repetido com 422)
SET @tabela := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'produto_plug4market_anuncio' AND COLUMN_NAME = 'PLUG4MARKET_ID');
SET @sql := IF(@tabela > 0,
  'SELECT ''produto_plug4market_anuncio: SKU repetido na empresa'' AS aviso, a.EMPRESA_ID, a.PLUG4MARKET_ID AS sku, COUNT(*) AS qtd, GROUP_CONCAT(DISTINCT a.PRODUTO_ID) AS produtos
     FROM `${DB_PREFIX}_publico`.`produto_plug4market_anuncio` a WHERE IFNULL(a.PLUG4MARKET_ID, '''') <> ''''
    GROUP BY a.EMPRESA_ID, a.PLUG4MARKET_ID HAVING COUNT(DISTINCT a.PRODUTO_ID) > 1',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @tabela := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'grade_plug4market_anuncio' AND COLUMN_NAME = 'PLUG4MARKET_ID');
SET @sql := IF(@tabela > 0,
  'SELECT ''grade_plug4market_anuncio: SKU repetido na empresa'' AS aviso, a.EMPRESA_ID, a.PLUG4MARKET_ID AS sku, COUNT(*) AS qtd, GROUP_CONCAT(DISTINCT a.GRADE_ID) AS grades
     FROM `${DB_PREFIX}_publico`.`grade_plug4market_anuncio` a WHERE IFNULL(a.PLUG4MARKET_ID, '''') <> ''''
    GROUP BY a.EMPRESA_ID, a.PLUG4MARKET_ID HAVING COUNT(DISTINCT a.GRADE_ID) > 1',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @tabela := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'padronizado_plug4market_anuncio' AND COLUMN_NAME = 'PLUG4MARKET_ID');
SET @sql := IF(@tabela > 0,
  'SELECT ''padronizado_plug4market_anuncio: SKU repetido na empresa'' AS aviso, a.EMPRESA_ID, a.PLUG4MARKET_ID AS sku, COUNT(*) AS qtd, GROUP_CONCAT(DISTINCT a.PADRONIZADO_ID) AS padronizados
     FROM `${DB_PREFIX}_publico`.`padronizado_plug4market_anuncio` a WHERE IFNULL(a.PLUG4MARKET_ID, '''') <> ''''
    GROUP BY a.EMPRESA_ID, a.PLUG4MARKET_ID HAVING COUNT(DISTINCT a.PADRONIZADO_ID) > 1',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- Pedido do marketplace gravado mais de uma vez no SAX (cad_orca.PLUG4MARKET_ID repetido): só listado, nada é alterado
USE `${DB_PREFIX}_principal`;
SET @coluna := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_orca' AND COLUMN_NAME = 'PLUG4MARKET_ID');
SET @sql := IF(@coluna > 0,
  'SELECT ''cad_orca: pedido do marketplace gravado mais de uma vez'' AS aviso, o.PLUG4MARKET_ID, COUNT(*) AS qtd, GROUP_CONCAT(o.CODIGO ORDER BY o.CODIGO) AS pedidos_sax
     FROM `${DB_PREFIX}_principal`.`cad_orca` o WHERE IFNULL(o.PLUG4MARKET_ID, '''') <> ''''
    GROUP BY o.PLUG4MARKET_ID HAVING COUNT(*) > 1 ORDER BY qtd DESC',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- ==============================================================================
-- Etapas 3 e 4 (29/11/2026): pedidos lidos da Xkey Marketplace pelo SAX Web
-- ==============================================================================
-- 9. principal.pedido_plug4market (NOVA, só da web): cada pedido lido do marketplace (único por empresa + id do pedido
--    na Plug4Market), ligado ao cad_orca por PEDIDO_ID; situação da importação (P aguardando, I importado, E com erro,
--    G descartado, C cancelado), pendência para o usuário, tentativas e o que já foi avisado ao marketplace (nota,
--    rastreio, entregue, confirmação). O desktop não lê nem grava esta tabela.
--    Órfão: PEDIDO_ID de pedido que não existe mais no cad_orca vira NULL (a linha fica).
USE `${DB_PREFIX}_principal`;
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`pedido_plug4market` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL,
  `PLUG4MARKET_ID` varchar(100) NOT NULL COMMENT 'id do pedido na Plug4Market (usado nas chamadas e em cad_orca.PLUG4MARKET_ID)',
  `NUMERO_PEDIDO` varchar(50) NOT NULL DEFAULT '' COMMENT 'orderId: numero do pedido na Plug4Market (cad_orca.ID_INTERNA)',
  `PEDIDO_CANAL` varchar(60) DEFAULT NULL COMMENT 'saleChannelOrderId: numero do pedido no canal de venda',
  `CANAL_VENDA_ID` int(10) DEFAULT NULL COMMENT 'saleChannel: codigo do canal na Plug4Market (canais_vendas_plug4market.CANAL_VENDA_ID)',
  `CANAL_NOME` varchar(60) DEFAULT NULL,
  `STATUS_PLUG4MARKET` varchar(20) DEFAULT NULL COMMENT 'CREATED, APPROVED, INVOICED, SHIPPED, COMPLETED, CANCELED',
  `PEDIDO_ID` int(10) DEFAULT NULL COMMENT 'cad_orca.CODIGO do pedido/orcamento gravado no SAX',
  `UPDATED_AT_PLUG4MARKET` datetime DEFAULT NULL COMMENT 'updatedAt do pedido na ultima leitura (UTC)',
  `DATA_PEDIDO_PLUG4MARKET` datetime DEFAULT NULL COMMENT 'createdAt do pedido (UTC)',
  `CLIENTE_NOME` varchar(100) DEFAULT NULL,
  `CLIENTE_DOCUMENTO` varchar(20) DEFAULT NULL,
  `VALOR_TOTAL` decimal(15,2) DEFAULT NULL,
  `RESUMO` mediumtext COMMENT 'Resumo do pedido (itens, totais, entrega) para a tela, sem o JSON inteiro',
  `SITUACAO` char(1) NOT NULL DEFAULT 'P' COMMENT 'P aguardando, I importado, E erro, G descartado, C cancelado',
  `PENDENCIA` varchar(200) DEFAULT NULL COMMENT 'Pendencia para o usuario (ex.: SKU nao encontrado)',
  `TENTATIVAS` tinyint(3) NOT NULL DEFAULT '0',
  `PROXIMA_TENTATIVA` datetime DEFAULT NULL,
  `MENSAGEM` text COMMENT 'Ultimo erro ou aviso completo',
  `RETORNO_CONFIRMADO` datetime DEFAULT NULL COMMENT 'Quando o SAX confirmou a importacao no marketplace (confirm)',
  `RETORNO_NOTA_ID` int(10) DEFAULT NULL COMMENT 'Ultima cad_nf.CODIGO avisada ao marketplace',
  `RETORNO_RASTREIO_ID` int(10) DEFAULT NULL COMMENT 'Ultimo codigo_rastreamento.CODIGO avisado',
  `RETORNO_RASTREIO` varchar(60) DEFAULT NULL,
  `RETORNO_ENTREGUE` datetime DEFAULT NULL,
  `USUARIO_ID` int(10) DEFAULT NULL COMMENT 'Ultimo usuario que reprocessou ou descartou',
  `DATA_CADASTRO` datetime NOT NULL,
  `DATA_ATUALIZACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PEDIDO_PLUG4MARKET` (`EMPRESA_ID`, `PLUG4MARKET_ID`),
  KEY `IDX_PEDIDO_PLUG4MARKET_PEDIDO` (`PEDIDO_ID`),
  KEY `IDX_PEDIDO_PLUG4MARKET_NUMERO` (`EMPRESA_ID`, `NUMERO_PEDIDO`),
  KEY `IDX_PEDIDO_PLUG4MARKET_SITUACAO` (`SITUACAO`, `PROXIMA_TENTATIVA`),
  KEY `IDX_PEDIDO_PLUG4MARKET_DATA` (`DATA_PEDIDO_PLUG4MARKET`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Xkey Marketplace (Plug4Market): pedidos lidos pelo SAX Web e vinculo com o cad_orca';

-- Órfão: pedido do SAX que não existe mais vira NULL (nunca DELETE)
UPDATE `${DB_PREFIX}_principal`.`pedido_plug4market` p
  LEFT JOIN `${DB_PREFIX}_principal`.`cad_orca` o ON o.CODIGO = p.PEDIDO_ID
   SET p.PEDIDO_ID = NULL
 WHERE p.PEDIDO_ID IS NOT NULL AND o.CODIGO IS NULL;

-- ==============================================================================
-- Etapa 5 (19/12/2026): faturamento automático e pedidos fulfillment pelo SAX Web
-- ==============================================================================
-- 10. principal.faturamento_pedido_plug4market.BUSCAR_CNPJ_EMPRESA (S/N, padrão N): "Buscar a empresa pelo CNPJ do
--     emitente" — a linha do "Faturamento por canal" só vale quando a empresa dela é a do CNPJ emitente da nota que o
--     marketplace mandou. A coluna é do desktop (TFaturamentoPedidoPlug4Market, criada pela atualização dele); esta seção
--     só a cria nas bases que ainda não a têm (ex.: o demo). Mesma definição do desktop. A API funciona sem a coluna
--     (a opção fica desligada).
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'faturamento_pedido_plug4market' AND COLUMN_NAME = 'BUSCAR_CNPJ_EMPRESA');
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'faturamento_pedido_plug4market');
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`faturamento_pedido_plug4market` ADD COLUMN `BUSCAR_CNPJ_EMPRESA` ENUM(''S'',''N'') DEFAULT ''N''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
