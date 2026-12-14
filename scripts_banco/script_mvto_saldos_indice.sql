-- ==============================================================================
-- Compras > Estoque > Acertos MPT e relatório 325 (Movimentação de saldo/R.M.A.): índice dos saldos por
-- cliente/fornecedor e produto
-- Tabela: mvto_saldos (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- A chave única de mvto_saldos começa por COD_CLI_FOR e não tem a data: o saldo anterior ao período, o extrato e os
-- resumos por cliente/fornecedor e por produto (SAX Web, visões "Extrato" e "Resumo") liam a tabela inteira (105 mil
-- linhas na maior base do servidor de testes). Só acrescenta o índice: não muda dado nem o comportamento do SAX desktop
-- (que também passa a consultar o saldo mais rápido). Pode rodar mais de uma vez (só cria se não existir).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'mvto_saldos' AND INDEX_NAME = 'INDEX_TERCEIRO_PRODUTO_DATA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`mvto_saldos` ADD INDEX `INDEX_TERCEIRO_PRODUTO_DATA` (`CLI_FOR`, `COD_CLI_FOR`, `PRODUTO`, `DATA_MVTO`)',
               'SELECT ''mvto_saldos já tem o índice INDEX_TERCEIRO_PRODUTO_DATA'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
