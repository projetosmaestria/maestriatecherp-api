-- ==============================================================================
-- Composição de outras despesas acessórias (SAX Web, 02/12/2026)
-- Tabelas (${DB_PREFIX}_principal): comp_outras_desp (despesas que compõem "Outras despesas" da nota) e
--          desp_fatur (despesas e valores escolhidos em cada faturamento, FATUR = cad_nf.CODIGO)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Reexecutável: coluna e índices conferidos em information_schema; o MODIFY e o UPDATE podem rodar de novo.
--
-- 1. comp_outras_desp.SITUACAO (A = ativa, I = inativa, padrão A): despesa já usada em faturamento não é excluída,
--    é inativada; a inativa deixa de ser oferecida ao compor as outras despesas de um faturamento novo.
-- 2. A descrição não se repete: o índice DESCRICAO passa a único (a coluna é latin1 sem diferenciar maiúsculas de
--    minúsculas). Na revisão de 01/12/2026 não havia descrição repetida em nenhuma base do servidor de testes.
-- 3. desp_fatur.FATUR de faturamento que não existe mais passa a NULL (o registro não é excluído); a coluna passa a
--    aceitar nulo. Sem chave estrangeira: o desktop grava as tabelas sem transação.
-- Impacto no desktop: nenhum até a versão que filtra as inativas (EditOutrasDesp.pas); antes dela, a inativa
-- continua aparecendo na janela da composição do faturamento. Descrição repetida, que o desktop já recusava, agora
-- também é barrada pelo banco.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- 1. Situação -------------------------------------------------------------------

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'comp_outras_desp' AND COLUMN_NAME = 'SITUACAO') = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`comp_outras_desp` ADD COLUMN `SITUACAO` ENUM(''A'',''I'') NOT NULL DEFAULT ''A'' COMMENT ''A = Ativa, I = Inativa (nao oferecida em faturamentos novos)''', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- 2. Descrição única --------------------------------------------------------------

SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'comp_outras_desp' AND INDEX_NAME = 'UNQ_COMP_OUTRAS_DESP_DESCRICAO') = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`comp_outras_desp` ADD UNIQUE INDEX `UNQ_COMP_OUTRAS_DESP_DESCRICAO` (`DESCRICAO`)', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;
-- O índice simples DESCRICAO, do desktop, é mantido.

-- 3. Faturamentos que não existem mais ---------------------------------------------

ALTER TABLE `${DB_PREFIX}_principal`.`desp_fatur`
  MODIFY `FATUR` INT(10) NULL DEFAULT '0';

UPDATE `${DB_PREFIX}_principal`.`desp_fatur` d SET d.`FATUR` = NULL
 WHERE d.`FATUR` IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`cad_nf` n WHERE n.`CODIGO` = d.`FATUR`);
