-- ==============================================================================
-- PPCP > Retrabalhos: vínculo do retrabalho em compras e contas a pagar (docs/retrabalhos/vinculos.md)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Coluna RETRABALHO_ID (principal.retrabalho.CODIGO; NULL = sem retrabalho) com índice em:
--   principal.cad_comp      orçamentos e pedidos de compra
--   principal.solic_compra  solicitações de compra de produtos
--   principal.solic_servico e principal.solic_compra_sem_cadastro
--                           solicitações de serviço e de produto sem cadastro (tabelas só do SAX Web; puladas se não existirem)
--   financeiro.ct_pagar     contas a pagar (os títulos vinculados somam no custo do retrabalho como
--                           "Outros gastos vinculados", fora os títulos gerados pelas despesas do próprio retrabalho)
-- Sem chave estrangeira (tabelas do desktop): a API confere o código ao gravar (422) e não exclui retrabalho vinculado (409).
-- Órfãos (retrabalho que não existe mais) viram NULL.
--
-- Impacto no SAX desktop: nenhum na tela (coluna nova que aceita nulo; o desktop não a lê nem grava).
-- Reexecutável. Rodar depois do script_retrabalho_despesas.sql e ANTES de subir a API: sem as colunas, Pagamentos,
-- Orçamentos/Pedidos de compra, Solicitações de compra e Retrabalhos respondem erro.
-- ==============================================================================

SET NAMES utf8mb4;

-- Orçamento/pedido de compra (principal.cad_comp) ---------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_comp' AND COLUMN_NAME = 'RETRABALHO_ID');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`cad_comp` ADD COLUMN `RETRABALHO_ID` INT(10) NULL DEFAULT NULL COMMENT ''SAX Web: principal.retrabalho.CODIGO; NULL = sem retrabalho'', ADD KEY `IX_CAD_COMP_RETRABALHO` (`RETRABALHO_ID`)',
  'SELECT ''cad_comp.RETRABALHO_ID já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

UPDATE `${DB_PREFIX}_principal`.`cad_comp` x
   SET x.RETRABALHO_ID = NULL
 WHERE x.RETRABALHO_ID IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`retrabalho` r WHERE r.CODIGO = x.RETRABALHO_ID);

-- Solicitação de compra (principal.solic_compra) ---------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'solic_compra' AND COLUMN_NAME = 'RETRABALHO_ID');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`solic_compra` ADD COLUMN `RETRABALHO_ID` INT(10) NULL DEFAULT NULL COMMENT ''SAX Web: principal.retrabalho.CODIGO; NULL = sem retrabalho'', ADD KEY `IX_SOLIC_COMPRA_RETRABALHO` (`RETRABALHO_ID`)',
  'SELECT ''solic_compra.RETRABALHO_ID já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

UPDATE `${DB_PREFIX}_principal`.`solic_compra` x
   SET x.RETRABALHO_ID = NULL
 WHERE x.RETRABALHO_ID IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`retrabalho` r WHERE r.CODIGO = x.RETRABALHO_ID);

-- Conta a pagar (financeiro.ct_pagar) ---------------------------------------------------------------------------
USE `${DB_PREFIX}_financeiro`;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'ct_pagar' AND COLUMN_NAME = 'RETRABALHO_ID');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`ct_pagar` ADD COLUMN `RETRABALHO_ID` INT(10) NULL DEFAULT NULL COMMENT ''SAX Web: principal.retrabalho.CODIGO; NULL = sem retrabalho'', ADD KEY `IX_CT_PAGAR_RETRABALHO` (`RETRABALHO_ID`)',
  'SELECT ''ct_pagar.RETRABALHO_ID já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

UPDATE `${DB_PREFIX}_financeiro`.`ct_pagar` x
   SET x.RETRABALHO_ID = NULL
 WHERE x.RETRABALHO_ID IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`retrabalho` r WHERE r.CODIGO = x.RETRABALHO_ID);

-- Solicitação de serviço (principal.solic_servico) ---------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'solic_servico');
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'solic_servico' AND COLUMN_NAME = 'RETRABALHO_ID');
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`solic_servico` ADD COLUMN `RETRABALHO_ID` INT(10) NULL DEFAULT NULL COMMENT ''principal.retrabalho.CODIGO; NULL = sem retrabalho'', ADD KEY `IX_SOLIC_SERVICO_RETRABALHO` (`RETRABALHO_ID`)',
  'SELECT ''solic_servico: RETRABALHO_ID já existe ou a tabela não existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @sql := IF(@tabela = 1,
  'UPDATE `${DB_PREFIX}_principal`.`solic_servico` SET RETRABALHO_ID = NULL WHERE RETRABALHO_ID IS NOT NULL AND RETRABALHO_ID NOT IN (SELECT r.CODIGO FROM `${DB_PREFIX}_principal`.`retrabalho` r)',
  'SELECT ''solic_servico: tabela não existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Solicitação de produto sem cadastro (principal.solic_compra_sem_cadastro) ---------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'solic_compra_sem_cadastro');
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'solic_compra_sem_cadastro' AND COLUMN_NAME = 'RETRABALHO_ID');
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`solic_compra_sem_cadastro` ADD COLUMN `RETRABALHO_ID` INT(10) NULL DEFAULT NULL COMMENT ''principal.retrabalho.CODIGO; NULL = sem retrabalho'', ADD KEY `IX_SOLIC_SEM_CADASTRO_RETRABALHO` (`RETRABALHO_ID`)',
  'SELECT ''solic_compra_sem_cadastro: RETRABALHO_ID já existe ou a tabela não existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @sql := IF(@tabela = 1,
  'UPDATE `${DB_PREFIX}_principal`.`solic_compra_sem_cadastro` SET RETRABALHO_ID = NULL WHERE RETRABALHO_ID IS NOT NULL AND RETRABALHO_ID NOT IN (SELECT r.CODIGO FROM `${DB_PREFIX}_principal`.`retrabalho` r)',
  'SELECT ''solic_compra_sem_cadastro: tabela não existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
