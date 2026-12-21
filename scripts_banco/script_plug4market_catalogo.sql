-- ==============================================================================
-- Integração Xkey Marketplace (hub Plug4Market) no SAX Web — etapa 6a (19/12/2026): catálogo (anúncios, canais,
-- categorias e características) — revisão do banco
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Levantamento e decisões: api/docs/xkey_marketplace/README.md (etapa 6)
--
-- Todo comando confere antes, no information_schema, se a tabela, a coluna e o índice existem (a estrutura varia).
--
--   1. publico.grade_plug4market_anuncio e padronizado_plug4market_anuncio: PLUG4MARKET_ID (SKU) passa de 20 para 100
--      caracteres, como no produto.
--   2. Chave estrangeira errada: grade_plug4market_anuncio.GRADE_ID e padronizado_plug4market_anuncio.PADRONIZADO_ID
--      apontavam para cad_prod (produtos), não para grades e cad_padr — a gravação de uma grade ou padronizado cujo código
--      não existe como produto falhava, e a de um que coincide ficava ligada ao produto. A chave sai (sem chave nova: a
--      API confere o código ao gravar); grade/padronizado que não existe vira NULL (a coluna passa a aceitar nulo).
--   3. publico.produto|grade|padronizado_plug4market_canais: canal repetido no mesmo anúncio é apagado (fica o de menor
--      ID) e entra a chave única (ANUNCIO_ID, CANAL_VENDA_ID).
--   4. publico.grupo_plug4market_filial e subgrupo_plug4market_filial: repetidos (grupo/subgrupo + empresa) apagados
--      (fica o de menor ID) e chave única.
--   5. publico.item_caracte_grade_plug4market: valor da característica que não existe mais (ITEM fora de itens_carac)
--      vira NULL (a coluna passa a aceitar nulo); repetidos (característica + valor + empresa) apagados (fica o de menor
--      ID) e chave única.
--   6. principal.categoria_personalizada_p4m (cache da árvore da loja): linhas repetidas pela atualização do desktop
--      (empresa + id da categoria) apagadas (fica a de menor ID) e índice por empresa.
--   7. publico.categoria_grupo_p4m_ids e categoria_subgrupo_p4m_ids: categoria repetida no mesmo grupo/subgrupo e
--      empresa apagada (fica a de menor ID).
--
-- Órfãos: nenhum registro órfão é apagado; o campo do vínculo recebe NULL. Só repetidos são removidos.
-- Impacto no SAX desktop: nenhum no funcionamento — ele lê e grava as mesmas colunas; o SKU maior só aceita códigos
-- maiores; as chaves únicas só recusam o repetido, que o desktop não grava de propósito (a tela de categorias do desktop
-- repetia o cache: a nova chave é só índice comum por empresa, para não quebrar essa tela). NULL é lido como 0.
-- Reexecutável.
-- ==============================================================================

SET NAMES utf8;

-- 1 e 2. Anúncios de grade e padronizado ----------------------------------------------------------------------------
USE `${DB_PREFIX}_publico`;


-- grade_plug4market_anuncio ---------------------------------------------------------------------------
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'grade_plug4market_anuncio');
SET @curto := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'grade_plug4market_anuncio' AND COLUMN_NAME = 'PLUG4MARKET_ID' AND CHARACTER_MAXIMUM_LENGTH < 100);
SET @sql := IF(@curto > 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`grade_plug4market_anuncio` MODIFY `PLUG4MARKET_ID` VARCHAR(100) NULL DEFAULT NULL',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @fk := (SELECT CONSTRAINT_NAME FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'grade_plug4market_anuncio' AND COLUMN_NAME = 'GRADE_ID' AND REFERENCED_TABLE_NAME = 'cad_prod' LIMIT 1);
SET @sql := IF(@fk IS NOT NULL, CONCAT('ALTER TABLE `${DB_PREFIX}_publico`.`grade_plug4market_anuncio` DROP FOREIGN KEY `', @fk, '`'), 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @naonulo := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'grade_plug4market_anuncio' AND COLUMN_NAME = 'GRADE_ID' AND IS_NULLABLE = 'NO');
SET @sql := IF(@naonulo > 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`grade_plug4market_anuncio` MODIFY `GRADE_ID` INT(10) NULL DEFAULT ''0''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@tabela > 0,
  'SELECT ''grade_plug4market_anuncio: GRADE_ID que nao existe em grades (vira NULL)'' AS aviso, a.ID, a.GRADE_ID, a.EMPRESA_ID, a.PLUG4MARKET_ID FROM `${DB_PREFIX}_publico`.`grade_plug4market_anuncio` a WHERE IFNULL(a.GRADE_ID, 0) <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`grades` o WHERE o.CODIGO = a.GRADE_ID)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@tabela > 0,
  'UPDATE `${DB_PREFIX}_publico`.`grade_plug4market_anuncio` a SET a.GRADE_ID = NULL WHERE IFNULL(a.GRADE_ID, 0) <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`grades` o WHERE o.CODIGO = a.GRADE_ID)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- padronizado_plug4market_anuncio ---------------------------------------------------------------------
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'padronizado_plug4market_anuncio');
SET @curto := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'padronizado_plug4market_anuncio' AND COLUMN_NAME = 'PLUG4MARKET_ID' AND CHARACTER_MAXIMUM_LENGTH < 100);
SET @sql := IF(@curto > 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`padronizado_plug4market_anuncio` MODIFY `PLUG4MARKET_ID` VARCHAR(100) NULL DEFAULT NULL',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @fk := (SELECT CONSTRAINT_NAME FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'padronizado_plug4market_anuncio' AND COLUMN_NAME = 'PADRONIZADO_ID' AND REFERENCED_TABLE_NAME = 'cad_prod' LIMIT 1);
SET @sql := IF(@fk IS NOT NULL, CONCAT('ALTER TABLE `${DB_PREFIX}_publico`.`padronizado_plug4market_anuncio` DROP FOREIGN KEY `', @fk, '`'), 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @naonulo := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'padronizado_plug4market_anuncio' AND COLUMN_NAME = 'PADRONIZADO_ID' AND IS_NULLABLE = 'NO');
SET @sql := IF(@naonulo > 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`padronizado_plug4market_anuncio` MODIFY `PADRONIZADO_ID` INT(10) NULL DEFAULT ''0''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@tabela > 0,
  'SELECT ''padronizado_plug4market_anuncio: PADRONIZADO_ID que nao existe em cad_padr (vira NULL)'' AS aviso, a.ID, a.PADRONIZADO_ID, a.EMPRESA_ID, a.PLUG4MARKET_ID FROM `${DB_PREFIX}_publico`.`padronizado_plug4market_anuncio` a WHERE IFNULL(a.PADRONIZADO_ID, 0) <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_padr` o WHERE o.CODIGO = a.PADRONIZADO_ID)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@tabela > 0,
  'UPDATE `${DB_PREFIX}_publico`.`padronizado_plug4market_anuncio` a SET a.PADRONIZADO_ID = NULL WHERE IFNULL(a.PADRONIZADO_ID, 0) <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_padr` o WHERE o.CODIGO = a.PADRONIZADO_ID)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 3. Canais dos anúncios ----------------------------------------------------------------------------------------

-- produto_plug4market_canais
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'produto_plug4market_canais');
SET @sql := IF(@tabela > 0,
  'SELECT ''produto_plug4market_canais: repetidos (fica o de menor ID, os demais sao apagados)'' AS aviso, ANUNCIO_ID, CANAL_VENDA_ID, COUNT(*) AS qtd, GROUP_CONCAT(ID) AS ids FROM `${DB_PREFIX}_publico`.`produto_plug4market_canais` GROUP BY ANUNCIO_ID, CANAL_VENDA_ID HAVING COUNT(*) > 1',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@tabela > 0,
  'DELETE a FROM `${DB_PREFIX}_publico`.`produto_plug4market_canais` a JOIN `${DB_PREFIX}_publico`.`produto_plug4market_canais` b ON a.ANUNCIO_ID <=> b.ANUNCIO_ID AND a.CANAL_VENDA_ID <=> b.CANAL_VENDA_ID AND b.ID < a.ID',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'produto_plug4market_canais' AND INDEX_NAME = 'UNQ_PRODUTO_P4M_CANAIS');
SET @sql := IF(@tabela > 0 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`produto_plug4market_canais` ADD UNIQUE KEY `UNQ_PRODUTO_P4M_CANAIS` (`ANUNCIO_ID`, `CANAL_VENDA_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- grade_plug4market_canais
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'grade_plug4market_canais');
SET @sql := IF(@tabela > 0,
  'SELECT ''grade_plug4market_canais: repetidos (fica o de menor ID, os demais sao apagados)'' AS aviso, ANUNCIO_ID, CANAL_VENDA_ID, COUNT(*) AS qtd, GROUP_CONCAT(ID) AS ids FROM `${DB_PREFIX}_publico`.`grade_plug4market_canais` GROUP BY ANUNCIO_ID, CANAL_VENDA_ID HAVING COUNT(*) > 1',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@tabela > 0,
  'DELETE a FROM `${DB_PREFIX}_publico`.`grade_plug4market_canais` a JOIN `${DB_PREFIX}_publico`.`grade_plug4market_canais` b ON a.ANUNCIO_ID <=> b.ANUNCIO_ID AND a.CANAL_VENDA_ID <=> b.CANAL_VENDA_ID AND b.ID < a.ID',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'grade_plug4market_canais' AND INDEX_NAME = 'UNQ_GRADE_P4M_CANAIS');
SET @sql := IF(@tabela > 0 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`grade_plug4market_canais` ADD UNIQUE KEY `UNQ_GRADE_P4M_CANAIS` (`ANUNCIO_ID`, `CANAL_VENDA_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- padronizado_plug4market_canais
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'padronizado_plug4market_canais');
SET @sql := IF(@tabela > 0,
  'SELECT ''padronizado_plug4market_canais: repetidos (fica o de menor ID, os demais sao apagados)'' AS aviso, ANUNCIO_ID, CANAL_VENDA_ID, COUNT(*) AS qtd, GROUP_CONCAT(ID) AS ids FROM `${DB_PREFIX}_publico`.`padronizado_plug4market_canais` GROUP BY ANUNCIO_ID, CANAL_VENDA_ID HAVING COUNT(*) > 1',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@tabela > 0,
  'DELETE a FROM `${DB_PREFIX}_publico`.`padronizado_plug4market_canais` a JOIN `${DB_PREFIX}_publico`.`padronizado_plug4market_canais` b ON a.ANUNCIO_ID <=> b.ANUNCIO_ID AND a.CANAL_VENDA_ID <=> b.CANAL_VENDA_ID AND b.ID < a.ID',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'padronizado_plug4market_canais' AND INDEX_NAME = 'UNQ_PADRONIZADO_P4M_CANAIS');
SET @sql := IF(@tabela > 0 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`padronizado_plug4market_canais` ADD UNIQUE KEY `UNQ_PADRONIZADO_P4M_CANAIS` (`ANUNCIO_ID`, `CANAL_VENDA_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 4. Grupo e subgrupo por empresa ---------------------------------------------------------------------------------

-- grupo_plug4market_filial
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'grupo_plug4market_filial');
SET @sql := IF(@tabela > 0,
  'SELECT ''grupo_plug4market_filial: repetidos (fica o de menor ID, os demais sao apagados)'' AS aviso, GRUPO_ID, EMPRESA_ID, COUNT(*) AS qtd, GROUP_CONCAT(ID) AS ids FROM `${DB_PREFIX}_publico`.`grupo_plug4market_filial` GROUP BY GRUPO_ID, EMPRESA_ID HAVING COUNT(*) > 1',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@tabela > 0,
  'DELETE a FROM `${DB_PREFIX}_publico`.`grupo_plug4market_filial` a JOIN `${DB_PREFIX}_publico`.`grupo_plug4market_filial` b ON a.GRUPO_ID <=> b.GRUPO_ID AND a.EMPRESA_ID <=> b.EMPRESA_ID AND b.ID < a.ID',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'grupo_plug4market_filial' AND INDEX_NAME = 'UNQ_GRUPO_P4M_FILIAL');
SET @sql := IF(@tabela > 0 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`grupo_plug4market_filial` ADD UNIQUE KEY `UNQ_GRUPO_P4M_FILIAL` (`GRUPO_ID`, `EMPRESA_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- subgrupo_plug4market_filial
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'subgrupo_plug4market_filial');
SET @sql := IF(@tabela > 0,
  'SELECT ''subgrupo_plug4market_filial: repetidos (fica o de menor ID, os demais sao apagados)'' AS aviso, SUBGRUPO_ID, EMPRESA_ID, COUNT(*) AS qtd, GROUP_CONCAT(ID) AS ids FROM `${DB_PREFIX}_publico`.`subgrupo_plug4market_filial` GROUP BY SUBGRUPO_ID, EMPRESA_ID HAVING COUNT(*) > 1',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@tabela > 0,
  'DELETE a FROM `${DB_PREFIX}_publico`.`subgrupo_plug4market_filial` a JOIN `${DB_PREFIX}_publico`.`subgrupo_plug4market_filial` b ON a.SUBGRUPO_ID <=> b.SUBGRUPO_ID AND a.EMPRESA_ID <=> b.EMPRESA_ID AND b.ID < a.ID',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'subgrupo_plug4market_filial' AND INDEX_NAME = 'UNQ_SUBGRUPO_P4M_FILIAL');
SET @sql := IF(@tabela > 0 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`subgrupo_plug4market_filial` ADD UNIQUE KEY `UNQ_SUBGRUPO_P4M_FILIAL` (`SUBGRUPO_ID`, `EMPRESA_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 5. Códigos dos valores das características ------------------------------------------------------------------
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'item_caracte_grade_plug4market');
SET @naonulo := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'item_caracte_grade_plug4market' AND COLUMN_NAME = 'ITEM' AND IS_NULLABLE = 'NO');
SET @sql := IF(@naonulo > 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`item_caracte_grade_plug4market` MODIFY `ITEM` INT(5) NULL DEFAULT ''0''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@tabela > 0,
  'SELECT ''item_caracte_grade_plug4market: valor que nao existe em itens_carac (ITEM vira NULL)'' AS aviso, c.ID, c.CARACTERISTICA_ID, c.ITEM, c.EMPRESA_ID, c.PLUG4MARKET_ID FROM `${DB_PREFIX}_publico`.`item_caracte_grade_plug4market` c WHERE c.ITEM IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`itens_carac` i WHERE i.CARAC = c.CARACTERISTICA_ID AND i.ITEM = c.ITEM)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@tabela > 0,
  'UPDATE `${DB_PREFIX}_publico`.`item_caracte_grade_plug4market` c SET c.ITEM = NULL WHERE c.ITEM IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`itens_carac` i WHERE i.CARAC = c.CARACTERISTICA_ID AND i.ITEM = c.ITEM)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@tabela > 0,
  'SELECT ''item_caracte_grade_plug4market: repetidos (fica o de menor ID, os demais sao apagados)'' AS aviso, CARACTERISTICA_ID, ITEM, EMPRESA_ID, COUNT(*) AS qtd, GROUP_CONCAT(ID) AS ids FROM `${DB_PREFIX}_publico`.`item_caracte_grade_plug4market` GROUP BY CARACTERISTICA_ID, ITEM, EMPRESA_ID HAVING COUNT(*) > 1',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@tabela > 0,
  'DELETE a FROM `${DB_PREFIX}_publico`.`item_caracte_grade_plug4market` a JOIN `${DB_PREFIX}_publico`.`item_caracte_grade_plug4market` b ON a.CARACTERISTICA_ID <=> b.CARACTERISTICA_ID AND a.ITEM <=> b.ITEM AND a.EMPRESA_ID <=> b.EMPRESA_ID AND b.ID < a.ID',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'item_caracte_grade_plug4market' AND INDEX_NAME = 'UNQ_ITEM_CARACTE_GRADE_P4M');
SET @sql := IF(@tabela > 0 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`item_caracte_grade_plug4market` ADD UNIQUE KEY `UNQ_ITEM_CARACTE_GRADE_P4M` (`CARACTERISTICA_ID`, `ITEM`, `EMPRESA_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 7. Categorias personalizadas do grupo e do subgrupo ----------------------------------------------------------

-- categoria_grupo_p4m_ids
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'categoria_grupo_p4m_ids');
SET @sql := IF(@tabela > 0,
  'SELECT ''categoria_grupo_p4m_ids: categoria repetida (fica a de menor ID)'' AS aviso, GRUPO_ID, EMPRESA_ID, PLUG4MARKET_ALTERNATIVE_ID, COUNT(*) AS qtd FROM `${DB_PREFIX}_publico`.`categoria_grupo_p4m_ids` GROUP BY GRUPO_ID, EMPRESA_ID, PLUG4MARKET_ALTERNATIVE_ID HAVING COUNT(*) > 1',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@tabela > 0,
  'DELETE a FROM `${DB_PREFIX}_publico`.`categoria_grupo_p4m_ids` a JOIN `${DB_PREFIX}_publico`.`categoria_grupo_p4m_ids` b ON a.GRUPO_ID = b.GRUPO_ID AND a.EMPRESA_ID = b.EMPRESA_ID AND a.PLUG4MARKET_ALTERNATIVE_ID = b.PLUG4MARKET_ALTERNATIVE_ID AND b.ID < a.ID',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- categoria_subgrupo_p4m_ids
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'categoria_subgrupo_p4m_ids');
SET @sql := IF(@tabela > 0,
  'SELECT ''categoria_subgrupo_p4m_ids: categoria repetida (fica a de menor ID)'' AS aviso, SUBGRUPO_ID, EMPRESA_ID, PLUG4MARKET_ALTERNATIVE_ID, COUNT(*) AS qtd FROM `${DB_PREFIX}_publico`.`categoria_subgrupo_p4m_ids` GROUP BY SUBGRUPO_ID, EMPRESA_ID, PLUG4MARKET_ALTERNATIVE_ID HAVING COUNT(*) > 1',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF(@tabela > 0,
  'DELETE a FROM `${DB_PREFIX}_publico`.`categoria_subgrupo_p4m_ids` a JOIN `${DB_PREFIX}_publico`.`categoria_subgrupo_p4m_ids` b ON a.SUBGRUPO_ID = b.SUBGRUPO_ID AND a.EMPRESA_ID = b.EMPRESA_ID AND a.PLUG4MARKET_ALTERNATIVE_ID = b.PLUG4MARKET_ALTERNATIVE_ID AND b.ID < a.ID',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 6. Cache da árvore de categorias da loja ----------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'categoria_personalizada_p4m');
SET @sql := IF(@tabela > 0,
  'DELETE a FROM `${DB_PREFIX}_principal`.`categoria_personalizada_p4m` a JOIN `${DB_PREFIX}_principal`.`categoria_personalizada_p4m` b ON a.EMPRESA_ID = b.EMPRESA_ID AND a.P4M_id = b.P4M_id AND b.ID < a.ID',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'categoria_personalizada_p4m' AND INDEX_NAME = 'IDX_CATEGORIA_P4M_EMPRESA');
SET @sql := IF(@tabela > 0 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`categoria_personalizada_p4m` ADD INDEX `IDX_CATEGORIA_P4M_EMPRESA` (`EMPRESA_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
