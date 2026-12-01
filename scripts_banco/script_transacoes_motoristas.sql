-- ==============================================================================
-- Transações e Motoristas (Cadastros > Transações e Cadastros > Veículos > Motoristas) — revisão do banco de 19/11/2026
-- Tabelas (${DB_PREFIX}_principal): relacao_cfop_transacao, transacoes_vendedor, transacoes_grupos_servico, cad_orca,
-- cad_nf_espelho e cad_pesagem. A tabela transacoes não muda.
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- O que faz:
--   1. Índices que faltam para conferir o uso (exclusão bloqueada e colunas de uso da listagem), só se faltarem:
--      relacao_cfop_transacao (FILIAL, CODIGO_TRANSACAO) — só tinha índice em FILIAL; cad_orca (TRANSACAO);
--      cad_nf_espelho (TRANSACAO); cad_pesagem (MOTORISTA_ID).
--   2. Vínculos com uma transação que não existe mais (o desktop exclui a transação sem apagar as relações de CFOP
--      nem as liberações por colaborador): o código da transação passa a NULL, nada é excluído. Sem isso, a próxima
--      transação criada com o mesmo código na empresa "herdaria" essas linhas. As colunas passam antes a aceitar nulo
--      (mantendo o padrão): relacao_cfop_transacao.CODIGO_TRANSACAO, transacoes_vendedor.COD_TRANSACAO e
--      transacoes_grupos_servico.TRANSACAO.
--   3. Pesagem com motorista que não existe mais: cad_pesagem.MOTORISTA_ID passa a aceitar nulo e o órfão vira NULL.
--      (O motorista do CT-e e o do lote de pedidos são colaboradores — cad_vend —, não este cadastro: não mudam.)
--   Não cria chave estrangeira (o desktop grava 0 para "sem vínculo") e não mexe nas colunas de transacoes (CFOP,
--   séries, plano de contas...): a medição de 19/11/2026 não achou órfãos nelas na base de teste, e são campos fiscais.
--
-- Reexecutável: a segunda execução não muda nada. Sem gatilhos nessas tabelas (conferido em 19/11/2026 na engepad e
-- no demo). Faça backup das tabelas antes de aplicar. O índice em cad_orca é criado sem bloquear gravações
-- (InnoDB, MySQL 5.6), mas leva tempo em bases grandes: rode fora do horário de uso.
-- Impacto no desktop: nenhum na tela; o desktop lê os códigos nulos como 0 e continua gravando os códigos.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- 1. Índices ---------------------------------------------------------------------------------------------------

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'relacao_cfop_transacao' AND COLUMN_NAME = 'CODIGO_TRANSACAO' AND SEQ_IN_INDEX = 2);
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`relacao_cfop_transacao` ADD INDEX `IX_RCT_TRANSACAO` (`FILIAL`, `CODIGO_TRANSACAO`)', 'SELECT ''relacao_cfop_transacao: índice da transação já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_orca' AND COLUMN_NAME = 'TRANSACAO' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`cad_orca` ADD INDEX `IX_CAD_ORCA_TRANSACAO` (`TRANSACAO`)', 'SELECT ''cad_orca: índice da transação já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_nf_espelho' AND COLUMN_NAME = 'TRANSACAO' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`cad_nf_espelho` ADD INDEX `IX_CAD_NF_ESPELHO_TRANSACAO` (`TRANSACAO`)', 'SELECT ''cad_nf_espelho: índice da transação já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_pesagem' AND COLUMN_NAME = 'MOTORISTA_ID' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`cad_pesagem` ADD INDEX `IX_CAD_PESAGEM_MOTORISTA` (`MOTORISTA_ID`)', 'SELECT ''cad_pesagem: índice do motorista já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. Transação que não existe mais: vínculo passa a NULL -----------------------------------------------------------

ALTER TABLE `${DB_PREFIX}_principal`.`relacao_cfop_transacao`
  MODIFY `CODIGO_TRANSACAO` int(10) NULL;

UPDATE `${DB_PREFIX}_principal`.`relacao_cfop_transacao` r
   SET r.`CODIGO_TRANSACAO` = NULL
 WHERE r.`CODIGO_TRANSACAO` IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`transacoes` t WHERE t.`FILIAL` = r.`FILIAL` AND t.`CODIGO` = r.`CODIGO_TRANSACAO`);

ALTER TABLE `${DB_PREFIX}_principal`.`transacoes_vendedor`
  MODIFY `COD_TRANSACAO` int(10) NULL DEFAULT '0' COMMENT 'Codigo da transação';

UPDATE `${DB_PREFIX}_principal`.`transacoes_vendedor` v
   SET v.`COD_TRANSACAO` = NULL
 WHERE v.`COD_TRANSACAO` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`transacoes` t WHERE t.`FILIAL` = v.`EMPRESA` AND t.`CODIGO` = v.`COD_TRANSACAO`)
   -- Linhas cuja empresa ou colaborador não existe (gravadas com as chaves estrangeiras desligadas) não podem ser
   -- alteradas sem desligá-las de novo: ficam como estão (não aparecem em tela nenhuma)
   AND EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`empresas` e WHERE e.`FILIAL` = v.`EMPRESA`)
   AND EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_vend` c WHERE c.`CODIGO` = v.`VENDEDOR`);

ALTER TABLE `${DB_PREFIX}_principal`.`transacoes_grupos_servico`
  MODIFY `TRANSACAO` int(10) NULL DEFAULT '0' COMMENT 'Código da transação';

UPDATE `${DB_PREFIX}_principal`.`transacoes_grupos_servico` g
   SET g.`TRANSACAO` = NULL
 WHERE g.`TRANSACAO` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`transacoes` t WHERE t.`FILIAL` = g.`FILIAL` AND t.`CODIGO` = g.`TRANSACAO`);

-- 3. Pesagem com motorista que não existe mais: vínculo passa a NULL ----------------------------------------------

ALTER TABLE `${DB_PREFIX}_principal`.`cad_pesagem`
  MODIFY `MOTORISTA_ID` int(10) NULL DEFAULT '0';

UPDATE `${DB_PREFIX}_principal`.`cad_pesagem` p
   SET p.`MOTORISTA_ID` = NULL
 WHERE p.`MOTORISTA_ID` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_motorista` m WHERE m.`ID` = p.`MOTORISTA_ID`);
