-- ==============================================================================
-- Guia GNRE do faturamento no SAX Web (gerar, alterar dados e padrões por UF)
-- Tabelas: gnre, parametro_gnre_padrao_estado (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Decisões em docs/gnre/01_levantamento.md (24/12/2026). Faça backup das duas tabelas antes.
--
--   1. gnre: NOTA_FISCAL_ID e CONTA_PAGAR_ID passam a aceitar nulo, para o vínculo quebrado virar NULL.
--   2. gnre: colunas MES_REFERENCIA, ANO_REFERENCIA e DATA_DESPACHO_ADUANEIRO (só o SAX Web grava; o desktop lista as
--      colunas no INSERT e no UPDATE e não é afetado).
--   3. gnre: vínculos com registro que não existe, ou gravados com 0, recebem NULL. Nenhuma guia é excluída.
--   4. parametro_gnre_padrao_estado.TIPO_IMPOSTO: 'ICMS +FCP' vira 'ICMS_FCP', o valor que a tela do desktop grava
--      (com o enum antigo o MySQL recusava ou gravava em branco).
-- Os índices dos cadastros GNRE estão em script_receitas_gnre_indices.sql, script_produtos_gnre_indices.sql,
-- script_documentos_gnre_indices.sql e script_detalhamentos_gnre.sql. Reexecutável.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- 1. Vínculos aceitam nulo (as chaves estrangeiras continuam)
SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'gnre' AND COLUMN_NAME = 'NOTA_FISCAL_ID' AND IS_NULLABLE = 'NO'),
    'ALTER TABLE `${DB_PREFIX}_principal`.`gnre` MODIFY COLUMN `NOTA_FISCAL_ID` int(10) NULL DEFAULT NULL, MODIFY COLUMN `CONTA_PAGAR_ID` int(10) NULL DEFAULT NULL',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. Referência da apuração e data do despacho aduaneiro
SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'gnre')
    AND NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'gnre' AND COLUMN_NAME = 'MES_REFERENCIA'),
    'ALTER TABLE `${DB_PREFIX}_principal`.`gnre`
       ADD COLUMN `MES_REFERENCIA` tinyint(2) DEFAULT NULL COMMENT ''SAX Web: mês de referência da apuração (1 a 12)'',
       ADD COLUMN `ANO_REFERENCIA` smallint(4) DEFAULT NULL COMMENT ''SAX Web: ano de referência da apuração'',
       ADD COLUMN `DATA_DESPACHO_ADUANEIRO` date DEFAULT NULL COMMENT ''SAX Web: data do despacho aduaneiro, quando o campo extra do documento exige''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 3. Vínculos que não existem mais, ou zerados, ficam nulos
UPDATE `${DB_PREFIX}_principal`.`gnre` g LEFT JOIN `${DB_PREFIX}_principal`.`cad_nf` n ON n.CODIGO = g.NOTA_FISCAL_ID
   SET g.NOTA_FISCAL_ID = NULL WHERE g.NOTA_FISCAL_ID IS NOT NULL AND n.CODIGO IS NULL;
UPDATE `${DB_PREFIX}_principal`.`gnre` g LEFT JOIN `${DB_PREFIX}_financeiro`.`ct_pagar` p ON p.CODIGO = g.CONTA_PAGAR_ID
   SET g.CONTA_PAGAR_ID = NULL WHERE g.CONTA_PAGAR_ID IS NOT NULL AND p.CODIGO IS NULL;
UPDATE `${DB_PREFIX}_principal`.`gnre` g LEFT JOIN `${DB_PREFIX}_principal`.`receitas_gnre` x ON x.ID = g.RECEITA_GNRE_ID
   SET g.RECEITA_GNRE_ID = NULL WHERE g.RECEITA_GNRE_ID IS NOT NULL AND x.ID IS NULL;
UPDATE `${DB_PREFIX}_principal`.`gnre` g LEFT JOIN `${DB_PREFIX}_principal`.`documentos_gnre` x ON x.ID = g.DOCUMENTO_GNRE_ID
   SET g.DOCUMENTO_GNRE_ID = NULL WHERE g.DOCUMENTO_GNRE_ID IS NOT NULL AND x.ID IS NULL;
UPDATE `${DB_PREFIX}_principal`.`gnre` g LEFT JOIN `${DB_PREFIX}_principal`.`produtos_gnre` x ON x.ID = g.PRODUTO_GNRE_ID
   SET g.PRODUTO_GNRE_ID = NULL WHERE g.PRODUTO_GNRE_ID IS NOT NULL AND x.ID IS NULL;
UPDATE `${DB_PREFIX}_principal`.`gnre` g LEFT JOIN `${DB_PREFIX}_principal`.`detalhamentos_gnre` x ON x.ID = g.DETALHAMENTO_GNRE_ID
   SET g.DETALHAMENTO_GNRE_ID = NULL WHERE g.DETALHAMENTO_GNRE_ID IS NOT NULL AND x.ID IS NULL;

-- 4. Imposto dos padrões por UF com o mesmo valor da guia
SET @antigo = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'parametro_gnre_padrao_estado'
    AND COLUMN_NAME = 'TIPO_IMPOSTO' AND COLUMN_TYPE LIKE '%ICMS +FCP%');
SET @sql = IF(@antigo > 0,
    'ALTER TABLE `${DB_PREFIX}_principal`.`parametro_gnre_padrao_estado` MODIFY COLUMN `TIPO_IMPOSTO` enum(''ICMS'',''DIFAL'',''NENHUM'',''ICMS +FCP'',''ICMS_FCP'') NOT NULL DEFAULT ''ICMS''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @sql = IF(@antigo > 0,
    'UPDATE `${DB_PREFIX}_principal`.`parametro_gnre_padrao_estado` SET `TIPO_IMPOSTO` = ''ICMS_FCP'' WHERE `TIPO_IMPOSTO` = ''ICMS +FCP''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @sql = IF(@antigo > 0,
    'ALTER TABLE `${DB_PREFIX}_principal`.`parametro_gnre_padrao_estado` MODIFY COLUMN `TIPO_IMPOSTO` enum(''ICMS'',''DIFAL'',''NENHUM'',''ICMS_FCP'') NOT NULL DEFAULT ''ICMS''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
