-- ==============================================================================
-- Espelho fiscal no SAX Web (etapa 1 da migração do Gerar SPED Fiscal) — 12/12/2026
-- Tabelas (${DB_PREFIX}_principal): cad_nf_espelho, mvto_produtos_espelho, mvto_tributos_espelho,
-- mvto_servicos_espelho, cad_cte_espelho, cte_composicao_servico_espelho e permissoes_funcoes.
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- O que faz:
--   1. Chave primária e índice nas tabelas espelho (o desktop as cria sem chave nenhuma). A sincronização do desktop
--      reinseria os itens de todas as notas do período a cada execução, e o mesmo item ficava gravado duas vezes
--      (engepad, 12/12/2026: 11 itens e 13 tributos repetidos em 8 notas de agosto). Antes da chave, as linhas
--      repetidas com o mesmo código são removidas (fica a primeira gravada; as repetidas são cópias da mesma linha
--      do faturamento). Nota do espelho que não existe mais no faturamento NÃO é removida: aparece em
--      "Diferenças" na tela Espelho fiscal.
--      Chaves: CODIGO (notas e itens), ID_CTE (CT-e) e ID (composição do CT-e), as mesmas das tabelas de origem.
--      Índices: notas e CT-e por empresa e data; itens por nota (CHAVE_MVTO); composição por CT-e.
--   2. Funções novas da permissão 382 (Auditar notas, que passa a ser a tela Espelho fiscal do SAX Web):
--      382.03 Excluir nota, 382.04 Recalcular, 382.05 Atualizar do faturamento.
--
-- Reexecutável: só remove repetidos e cria a chave na tabela que ainda não tem chave primária; índices e
-- permissões só se faltarem. Faça backup das tabelas espelho antes de aplicar.
-- Impacto no desktop: a sincronização do desktop precisa gravar os itens com INSERT IGNORE (newsax, mesma versão),
-- senão a segunda sincronização do mês falha por chave repetida. A rotina 715 (Atualizar espelho) passa a só
-- acrescentar as colunas que faltam, em vez de apagar e recriar as tabelas (que perderiam as chaves e os dados).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- 1.1. cad_nf_espelho ------------------------------------------------------------------------------
SET @sem_pk := (SELECT COUNT(*) = 0 FROM information_schema.TABLE_CONSTRAINTS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_nf_espelho' AND CONSTRAINT_TYPE = 'PRIMARY KEY');
SET @sql := IF(@sem_pk, 'ALTER TABLE `${DB_PREFIX}_principal`.`cad_nf_espelho` ADD COLUMN `ID_TMP_DUP` BIGINT NOT NULL AUTO_INCREMENT, ADD UNIQUE KEY `UQ_ID_TMP_DUP` (`ID_TMP_DUP`)', 'SELECT ''cad_nf_espelho: já tem chave primária'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @sql := IF(@sem_pk, 'DELETE a FROM `${DB_PREFIX}_principal`.`cad_nf_espelho` a JOIN `${DB_PREFIX}_principal`.`cad_nf_espelho` b ON b.`CODIGO` = a.`CODIGO` AND b.`ID_TMP_DUP` < a.`ID_TMP_DUP`', 'SELECT 1');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @sql := IF(@sem_pk, 'ALTER TABLE `${DB_PREFIX}_principal`.`cad_nf_espelho` DROP COLUMN `ID_TMP_DUP`, ADD PRIMARY KEY (`CODIGO`)', 'SELECT 1');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_nf_espelho' AND INDEX_NAME = 'IX_CAD_NF_ESPELHO_PERIODO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`cad_nf_espelho` ADD INDEX `IX_CAD_NF_ESPELHO_PERIODO` (`FILIAL`, `DATA_SAIDA_ENTRADA`)', 'SELECT ''cad_nf_espelho: índice já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 1.2. mvto_produtos_espelho ------------------------------------------------------------------------------
SET @sem_pk := (SELECT COUNT(*) = 0 FROM information_schema.TABLE_CONSTRAINTS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'mvto_produtos_espelho' AND CONSTRAINT_TYPE = 'PRIMARY KEY');
SET @sql := IF(@sem_pk, 'ALTER TABLE `${DB_PREFIX}_principal`.`mvto_produtos_espelho` ADD COLUMN `ID_TMP_DUP` BIGINT NOT NULL AUTO_INCREMENT, ADD UNIQUE KEY `UQ_ID_TMP_DUP` (`ID_TMP_DUP`)', 'SELECT ''mvto_produtos_espelho: já tem chave primária'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @sql := IF(@sem_pk, 'DELETE a FROM `${DB_PREFIX}_principal`.`mvto_produtos_espelho` a JOIN `${DB_PREFIX}_principal`.`mvto_produtos_espelho` b ON b.`CODIGO` = a.`CODIGO` AND b.`ID_TMP_DUP` < a.`ID_TMP_DUP`', 'SELECT 1');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @sql := IF(@sem_pk, 'ALTER TABLE `${DB_PREFIX}_principal`.`mvto_produtos_espelho` DROP COLUMN `ID_TMP_DUP`, ADD PRIMARY KEY (`CODIGO`)', 'SELECT 1');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'mvto_produtos_espelho' AND INDEX_NAME = 'IX_MVTO_PRODUTOS_ESPELHO_NOTA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`mvto_produtos_espelho` ADD INDEX `IX_MVTO_PRODUTOS_ESPELHO_NOTA` (`CHAVE_MVTO`)', 'SELECT ''mvto_produtos_espelho: índice já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 1.3. mvto_tributos_espelho ------------------------------------------------------------------------------
SET @sem_pk := (SELECT COUNT(*) = 0 FROM information_schema.TABLE_CONSTRAINTS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'mvto_tributos_espelho' AND CONSTRAINT_TYPE = 'PRIMARY KEY');
SET @sql := IF(@sem_pk, 'ALTER TABLE `${DB_PREFIX}_principal`.`mvto_tributos_espelho` ADD COLUMN `ID_TMP_DUP` BIGINT NOT NULL AUTO_INCREMENT, ADD UNIQUE KEY `UQ_ID_TMP_DUP` (`ID_TMP_DUP`)', 'SELECT ''mvto_tributos_espelho: já tem chave primária'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @sql := IF(@sem_pk, 'DELETE a FROM `${DB_PREFIX}_principal`.`mvto_tributos_espelho` a JOIN `${DB_PREFIX}_principal`.`mvto_tributos_espelho` b ON b.`CODIGO` = a.`CODIGO` AND b.`ID_TMP_DUP` < a.`ID_TMP_DUP`', 'SELECT 1');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @sql := IF(@sem_pk, 'ALTER TABLE `${DB_PREFIX}_principal`.`mvto_tributos_espelho` DROP COLUMN `ID_TMP_DUP`, ADD PRIMARY KEY (`CODIGO`)', 'SELECT 1');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'mvto_tributos_espelho' AND INDEX_NAME = 'IX_MVTO_TRIBUTOS_ESPELHO_NOTA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`mvto_tributos_espelho` ADD INDEX `IX_MVTO_TRIBUTOS_ESPELHO_NOTA` (`CHAVE_MVTO`)', 'SELECT ''mvto_tributos_espelho: índice já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 1.4. mvto_servicos_espelho ------------------------------------------------------------------------------
SET @sem_pk := (SELECT COUNT(*) = 0 FROM information_schema.TABLE_CONSTRAINTS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'mvto_servicos_espelho' AND CONSTRAINT_TYPE = 'PRIMARY KEY');
SET @sql := IF(@sem_pk, 'ALTER TABLE `${DB_PREFIX}_principal`.`mvto_servicos_espelho` ADD COLUMN `ID_TMP_DUP` BIGINT NOT NULL AUTO_INCREMENT, ADD UNIQUE KEY `UQ_ID_TMP_DUP` (`ID_TMP_DUP`)', 'SELECT ''mvto_servicos_espelho: já tem chave primária'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @sql := IF(@sem_pk, 'DELETE a FROM `${DB_PREFIX}_principal`.`mvto_servicos_espelho` a JOIN `${DB_PREFIX}_principal`.`mvto_servicos_espelho` b ON b.`CODIGO` = a.`CODIGO` AND b.`ID_TMP_DUP` < a.`ID_TMP_DUP`', 'SELECT 1');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @sql := IF(@sem_pk, 'ALTER TABLE `${DB_PREFIX}_principal`.`mvto_servicos_espelho` DROP COLUMN `ID_TMP_DUP`, ADD PRIMARY KEY (`CODIGO`)', 'SELECT 1');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'mvto_servicos_espelho' AND INDEX_NAME = 'IX_MVTO_SERVICOS_ESPELHO_NOTA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`mvto_servicos_espelho` ADD INDEX `IX_MVTO_SERVICOS_ESPELHO_NOTA` (`CHAVE_MVTO`)', 'SELECT ''mvto_servicos_espelho: índice já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 1.5. cad_cte_espelho ------------------------------------------------------------------------------
SET @sem_pk := (SELECT COUNT(*) = 0 FROM information_schema.TABLE_CONSTRAINTS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_cte_espelho' AND CONSTRAINT_TYPE = 'PRIMARY KEY');
SET @sql := IF(@sem_pk, 'ALTER TABLE `${DB_PREFIX}_principal`.`cad_cte_espelho` ADD COLUMN `ID_TMP_DUP` BIGINT NOT NULL AUTO_INCREMENT, ADD UNIQUE KEY `UQ_ID_TMP_DUP` (`ID_TMP_DUP`)', 'SELECT ''cad_cte_espelho: já tem chave primária'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @sql := IF(@sem_pk, 'DELETE a FROM `${DB_PREFIX}_principal`.`cad_cte_espelho` a JOIN `${DB_PREFIX}_principal`.`cad_cte_espelho` b ON b.`ID_CTE` = a.`ID_CTE` AND b.`ID_TMP_DUP` < a.`ID_TMP_DUP`', 'SELECT 1');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @sql := IF(@sem_pk, 'ALTER TABLE `${DB_PREFIX}_principal`.`cad_cte_espelho` DROP COLUMN `ID_TMP_DUP`, ADD PRIMARY KEY (`ID_CTE`)', 'SELECT 1');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_cte_espelho' AND INDEX_NAME = 'IX_CAD_CTE_ESPELHO_PERIODO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`cad_cte_espelho` ADD INDEX `IX_CAD_CTE_ESPELHO_PERIODO` (`LIG_ID_FILIAL`, `DATA_SAIDA_ENTRADA`)', 'SELECT ''cad_cte_espelho: índice já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 1.6. cte_composicao_servico_espelho ------------------------------------------------------------------------------
SET @sem_pk := (SELECT COUNT(*) = 0 FROM information_schema.TABLE_CONSTRAINTS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cte_composicao_servico_espelho' AND CONSTRAINT_TYPE = 'PRIMARY KEY');
SET @sql := IF(@sem_pk, 'ALTER TABLE `${DB_PREFIX}_principal`.`cte_composicao_servico_espelho` ADD COLUMN `ID_TMP_DUP` BIGINT NOT NULL AUTO_INCREMENT, ADD UNIQUE KEY `UQ_ID_TMP_DUP` (`ID_TMP_DUP`)', 'SELECT ''cte_composicao_servico_espelho: já tem chave primária'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @sql := IF(@sem_pk, 'DELETE a FROM `${DB_PREFIX}_principal`.`cte_composicao_servico_espelho` a JOIN `${DB_PREFIX}_principal`.`cte_composicao_servico_espelho` b ON b.`ID` = a.`ID` AND b.`ID_TMP_DUP` < a.`ID_TMP_DUP`', 'SELECT 1');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @sql := IF(@sem_pk, 'ALTER TABLE `${DB_PREFIX}_principal`.`cte_composicao_servico_espelho` DROP COLUMN `ID_TMP_DUP`, ADD PRIMARY KEY (`ID`)', 'SELECT 1');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cte_composicao_servico_espelho' AND INDEX_NAME = 'IX_CTE_COMP_SERV_ESPELHO_CTE');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`cte_composicao_servico_espelho` ADD INDEX `IX_CTE_COMP_SERV_ESPELHO_CTE` (`LIG_ID_CTE`)', 'SELECT ''cte_composicao_servico_espelho: índice já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. Permissões 382.03 a 382.05 -----------------------------------------------------------------------------------

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT COALESCE((SELECT f.PERMISSOES_ITEM_ID FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` f WHERE CONVERT(f.ITEM_IDX USING utf8mb4) = '382.01' LIMIT 1), 0),
       '382', COALESCE((SELECT f.ITEM_NOME FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` f WHERE CONVERT(f.ITEM_IDX USING utf8mb4) = '382.01' LIMIT 1), 'Auditar notas'),
       'Excluir nota', '03', '382.03', NULL
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE CONVERT(x.ITEM_IDX USING utf8mb4) = '382.03');

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT COALESCE((SELECT f.PERMISSOES_ITEM_ID FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` f WHERE CONVERT(f.ITEM_IDX USING utf8mb4) = '382.01' LIMIT 1), 0),
       '382', COALESCE((SELECT f.ITEM_NOME FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` f WHERE CONVERT(f.ITEM_IDX USING utf8mb4) = '382.01' LIMIT 1), 'Auditar notas'),
       'Recalcular', '04', '382.04', NULL
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE CONVERT(x.ITEM_IDX USING utf8mb4) = '382.04');

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT COALESCE((SELECT f.PERMISSOES_ITEM_ID FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` f WHERE CONVERT(f.ITEM_IDX USING utf8mb4) = '382.01' LIMIT 1), 0),
       '382', COALESCE((SELECT f.ITEM_NOME FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` f WHERE CONVERT(f.ITEM_IDX USING utf8mb4) = '382.01' LIMIT 1), 'Auditar notas'),
       'Atualizar do faturamento', '05', '382.05', NULL
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE CONVERT(x.ITEM_IDX USING utf8mb4) = '382.05');
