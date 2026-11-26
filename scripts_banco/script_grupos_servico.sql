-- ==============================================================================
-- Grupos de serviços (Vendas > Cadastros > Serviços > Grupos) — revisão do banco de 19/11/2026
-- Tabelas: cad_serv (${DB_PREFIX}_publico) e transacoes_grupos_servico (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- O que faz:
--   1. transacoes_grupos_servico (grupos de serviço de cada transação) não tinha índice além da chave primária:
--      cria IX_TGS_GRUPO_SERVICO (conferência de uso ao excluir um grupo) e IX_TGS_TRANSACAO (FILIAL, TRANSACAO),
--      só o que falta.
--   2. Grupo que não existe mais (o desktop excluía o grupo sem conferir o uso): o campo de vínculo passa a NULL,
--      nada é excluído. cad_serv.GRUPO e transacoes_grupos_servico.GRUPO_SERVICO passam antes a aceitar nulo
--      (continuam com o padrão 0, o "sem grupo" do desktop).
--   Não cria chave estrangeira (o desktop grava 0 para "sem grupo") nem unicidade no nome do grupo (o desktop não
--   confere repetidos e a gravação dele falharia); a API recusa nome repetido e confere o uso antes de excluir.
--
-- Reexecutável: a segunda execução não muda nada. Sem gatilhos nessas tabelas (conferido em 19/11/2026 na engepad
-- e no demo). Faça backup de cad_serv e transacoes_grupos_servico antes de aplicar.
-- Impacto no desktop: nenhum na tela; o desktop lê GRUPO nulo como 0 (sem grupo).
-- ==============================================================================

SET NAMES utf8;

-- 1. Índices de transacoes_grupos_servico ----------------------------------------------------------------------

USE `${DB_PREFIX}_principal`;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'transacoes_grupos_servico' AND COLUMN_NAME = 'GRUPO_SERVICO' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`transacoes_grupos_servico` ADD INDEX `IX_TGS_GRUPO_SERVICO` (`GRUPO_SERVICO`)', 'SELECT ''transacoes_grupos_servico: índice do grupo já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'transacoes_grupos_servico' AND COLUMN_NAME = 'FILIAL' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`transacoes_grupos_servico` ADD INDEX `IX_TGS_TRANSACAO` (`FILIAL`, `TRANSACAO`)', 'SELECT ''transacoes_grupos_servico: índice da transação já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. Grupos que não existem mais: vínculo passa a NULL ---------------------------------------------------------

ALTER TABLE `${DB_PREFIX}_principal`.`transacoes_grupos_servico`
  MODIFY `GRUPO_SERVICO` int(10) NULL DEFAULT '0' COMMENT 'Código do grupo de serviço';

UPDATE `${DB_PREFIX}_principal`.`transacoes_grupos_servico` t
   SET t.`GRUPO_SERVICO` = NULL
 WHERE t.`GRUPO_SERVICO` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_sgru` g WHERE g.`CODIGO` = t.`GRUPO_SERVICO`);

USE `${DB_PREFIX}_publico`;

ALTER TABLE `${DB_PREFIX}_publico`.`cad_serv`
  MODIFY `GRUPO` int(10) NULL DEFAULT '0';

UPDATE `${DB_PREFIX}_publico`.`cad_serv` s
   SET s.`GRUPO` = NULL
 WHERE s.`GRUPO` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_sgru` g WHERE g.`CODIGO` = s.`GRUPO`);
