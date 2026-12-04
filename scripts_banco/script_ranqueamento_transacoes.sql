-- ==============================================================================
-- Parâmetros de Ranque de Vendas: transações sem repetição (03/12/2026)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Os Parâmetros de Ranque de Vendas passaram a ser alterados também pelo SAX Web (Parâmetros > Parâmetros do sistema,
-- assunto "Vendas: ranqueamento de vendas"; utils/parametros_ranque.js). Revisão do banco de 03/12/2026: a tabela das
-- transações (principal.parametros_ranquevendas_transacao) não tem chave única e a dp tinha a mesma transação duas
-- vezes (empresa 4, transação 45). A repetição não muda os valores (a consulta usa EXISTS), mas o desktop e a web
-- mostrariam a transação duas vezes.
--
--   1. cópia da tabela em parametros_ranquevendas_transacao_bkp_20261203 (uma vez só)
--   2. remove as linhas repetidas (mesmo ranque, empresa e transação), ficando a de menor ID
--   3. chave única UNQ_RANQUE_TRANSACAO (LIG_ID_RANQUE, FILIAL_TRANSACAO, LIG_ID_TRANSACAO)
--
-- Sem órfãos nas 116 bases do servidor de testes (nenhuma transação inexistente na lista): nada a passar para NULL.
-- Impacto no SAX desktop: nenhum no uso; a tela de parâmetros do desktop já recusa a transação repetida.
-- Reexecutável.
-- ==============================================================================

SET NAMES utf8;
USE `${DB_PREFIX}_principal`;

-- 1. cópia (só na primeira vez)
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`parametros_ranquevendas_transacao_bkp_20261203` LIKE `${DB_PREFIX}_principal`.`parametros_ranquevendas_transacao`;
SET @copiou := (SELECT COUNT(*) FROM `${DB_PREFIX}_principal`.`parametros_ranquevendas_transacao_bkp_20261203`);
SET @sql := IF(@copiou = 0,
  'INSERT INTO `${DB_PREFIX}_principal`.`parametros_ranquevendas_transacao_bkp_20261203` SELECT * FROM `${DB_PREFIX}_principal`.`parametros_ranquevendas_transacao`',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 2. repetidas: fica a de menor ID
DELETE FROM `${DB_PREFIX}_principal`.`parametros_ranquevendas_transacao` WHERE ID IN (SELECT x.ID FROM (
  SELECT rt.ID FROM `${DB_PREFIX}_principal`.`parametros_ranquevendas_transacao` rt
    JOIN `${DB_PREFIX}_principal`.`parametros_ranquevendas_transacao` outra
      ON outra.LIG_ID_RANQUE = rt.LIG_ID_RANQUE AND outra.FILIAL_TRANSACAO = rt.FILIAL_TRANSACAO
     AND outra.LIG_ID_TRANSACAO = rt.LIG_ID_TRANSACAO AND outra.ID < rt.ID) x);

-- 3. chave única
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'parametros_ranquevendas_transacao' AND INDEX_NAME = 'UNQ_RANQUE_TRANSACAO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`parametros_ranquevendas_transacao` ADD UNIQUE KEY `UNQ_RANQUE_TRANSACAO` (`LIG_ID_RANQUE`, `FILIAL_TRANSACAO`, `LIG_ID_TRANSACAO`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- Conferência (só leitura): deve voltar zero
SELECT COUNT(*) AS repetidas FROM (SELECT 1 FROM `${DB_PREFIX}_principal`.`parametros_ranquevendas_transacao`
  GROUP BY LIG_ID_RANQUE, FILIAL_TRANSACAO, LIG_ID_TRANSACAO HAVING COUNT(*) > 1) r;
