-- ==============================================================================
-- Custos e preços, etapa A (SAX Web): serviço único de preços, Desbloqueio de produtos e bloqueio pela transação
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- 1) xlog.log_prod (log de preços, ~187 mil linhas na engepad, só com a chave primária): índice (PRODUTO, DATA),
--    usado pelo desbloqueio para achar o custo médio de antes da última compra e pelo histórico de preços.
-- 2) principal.historico_custo_produto (só com a chave primária): índices (PRODUTO_ID, DATA), (FATURAMENTO_ID) e
--    (ORDEM_PRODUCAO_ID), usados na conferência de uso antes de excluir nota e no estorno do encerramento de OP.
-- 3) publico.descmax_prod: remove as linhas de produto inexistente (231 na engepad), guardadas antes em
--    bkp_descmax_prod_sem_produto. Linhas com unidade inexistente (292 na engepad) ficam: o serviço de preços usa
--    fator 1 nelas (o desktop zerava o percentual).
--
-- Sem chave única nem estrangeira nova: o desktop grava 0 para "sem vínculo" e o serviço confere os códigos.
--
-- Impacto no SAX desktop: nenhum na gravação (os índices só aceleram as consultas; as linhas removidas não
-- pertencem a nenhum produto). A gravação de log_prod e historico_custo_produto atualiza os índices novos.
--
-- Pode ser executado mais de uma vez: índices só são criados se ainda não existirem.
-- Faça backup antes: CREATE TABLE bkp_descmax_prod_20261101p AS SELECT * FROM descmax_prod;
-- ==============================================================================

USE `${DB_PREFIX}_xlog`;

DROP PROCEDURE IF EXISTS `tmp_precos_indices`;

DELIMITER $$
CREATE PROCEDURE `tmp_precos_indices`(IN banco VARCHAR(64), IN tabela VARCHAR(64), IN nome VARCHAR(64), IN colunas VARCHAR(200))
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = banco AND TABLE_NAME = tabela)
       AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = banco AND TABLE_NAME = tabela AND INDEX_NAME = nome) THEN
        SET @sql = CONCAT('ALTER TABLE `', banco, '`.`', tabela, '` ADD INDEX `', nome, '` (', colunas, ')');
        PREPARE comando FROM @sql;
        EXECUTE comando;
        DEALLOCATE PREPARE comando;
    END IF;
END$$
DELIMITER ;

CALL `tmp_precos_indices`('${DB_PREFIX}_xlog', 'log_prod', 'IDX_LOG_PROD_PRODUTO_DATA', '`PRODUTO`, `DATA`');
CALL `tmp_precos_indices`('${DB_PREFIX}_principal', 'historico_custo_produto', 'IDX_HIST_CUSTO_PRODUTO_DATA', '`PRODUTO_ID`, `DATA`');
CALL `tmp_precos_indices`('${DB_PREFIX}_principal', 'historico_custo_produto', 'IDX_HIST_CUSTO_FATURAMENTO', '`FATURAMENTO_ID`');
CALL `tmp_precos_indices`('${DB_PREFIX}_principal', 'historico_custo_produto', 'IDX_HIST_CUSTO_ORDEM_PRODUCAO', '`ORDEM_PRODUCAO_ID`');

DROP PROCEDURE IF EXISTS `tmp_precos_indices`;

-- Descontos máximos de produto inexistente (guardados antes de remover)
USE `${DB_PREFIX}_publico`;

CREATE TABLE IF NOT EXISTS `bkp_descmax_prod_sem_produto` LIKE `descmax_prod`;

INSERT IGNORE INTO `bkp_descmax_prod_sem_produto`
SELECT d.* FROM `descmax_prod` d LEFT JOIN `cad_prod` p ON p.CODIGO = d.PRODUTO WHERE p.CODIGO IS NULL;

DELETE d FROM `descmax_prod` d LEFT JOIN `cad_prod` p ON p.CODIGO = d.PRODUTO WHERE p.CODIGO IS NULL;
