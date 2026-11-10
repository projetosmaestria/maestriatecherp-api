-- ==============================================================================
-- Financeiro > Descontos de duplicatas: índice dos títulos do desconto
-- Tabela: sai_duplic (${DB_PREFIX}_financeiro)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- A chave única de sai_duplic é (COD_DESC, COD_DUPLIC): a busca pelo título (COD_DUPLIC) — títulos que podem entrar num
-- desconto, cancelamento do desconto no contas a receber, conferência de título já descontado — varria a tabela inteira
-- (112 mil linhas na maior base: mais de 2 minutos numa conferência e ~10 s na lista de títulos do desconto).
-- Só acrescenta o índice: não muda dado nem o comportamento do SAX desktop (que também passa a consultar mais rápido).
-- Pode rodar mais de uma vez (só cria se não existir).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_financeiro`;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'sai_duplic' AND INDEX_NAME = 'INDEX_COD_DUPLIC');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_financeiro`.`sai_duplic` ADD INDEX `INDEX_COD_DUPLIC` (`COD_DUPLIC`, `DATA_CANCEL`)',
               'SELECT ''sai_duplic já tem o índice INDEX_COD_DUPLIC'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
