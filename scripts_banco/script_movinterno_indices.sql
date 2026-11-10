-- ==============================================================================
-- Compras e Estoque > Transferências entre setores (e, depois, Requisições): índices da movimentação interna
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Só acrescenta índices comuns (nenhuma coluna, chave primária, chave única, chave estrangeira ou dado é alterado):
--   principal.movinterno (TIPO_MOV, SITUACAO, CODIGO)   listagem: transferências (T) ou requisições (Q) de uma situação,
--                                                       do código mais recente para o mais antigo (ordem do desktop)
--   principal.movinterno (DATA_MOV)                     filtro do período da listagem
--   principal.movinterno (PRODUCAO_ID)                  transferências da ordem de produção (OP)
--   principal.prod_movint (ORDEM_PRODUCAO_ID, PRODUTO)  quantidade já transferida de cada produto do empenho da OP
--                                                       (disponível = empenho − transferências em aberto e efetuadas)
-- A tabela não tinha índice por situação, data nem OP (engepad: 10 mil movimentações e 38 mil itens).
--
-- Impacto no SAX desktop: nenhum (consultas mais rápidas; nenhuma gravação muda). Índice não altera dado; o backup da
-- tabela movinterno foi feito antes de aplicar na engepad e na demo (registrado no README).
--
-- Pode ser executado mais de uma vez: cada índice só é criado se ainda não existir.
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

DROP PROCEDURE IF EXISTS `tmp_movinterno_indices`;

DELIMITER $$
CREATE PROCEDURE `tmp_movinterno_indices`()
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'movinterno' AND INDEX_NAME = 'IDX_MOVINTERNO_TIPO_SITUACAO') THEN
        ALTER TABLE `movinterno` ADD INDEX `IDX_MOVINTERNO_TIPO_SITUACAO` (`TIPO_MOV`, `SITUACAO`, `CODIGO`);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'movinterno' AND INDEX_NAME = 'IDX_MOVINTERNO_DATA_MOV') THEN
        ALTER TABLE `movinterno` ADD INDEX `IDX_MOVINTERNO_DATA_MOV` (`DATA_MOV`);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'movinterno' AND INDEX_NAME = 'IDX_MOVINTERNO_PRODUCAO') THEN
        ALTER TABLE `movinterno` ADD INDEX `IDX_MOVINTERNO_PRODUCAO` (`PRODUCAO_ID`);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'prod_movint' AND INDEX_NAME = 'IDX_PROD_MOVINT_OP_PRODUTO') THEN
        ALTER TABLE `prod_movint` ADD INDEX `IDX_PROD_MOVINT_OP_PRODUTO` (`ORDEM_PRODUCAO_ID`, `PRODUTO`);
    END IF;
END$$
DELIMITER ;

CALL `tmp_movinterno_indices`();
DROP PROCEDURE IF EXISTS `tmp_movinterno_indices`;

-- Conferência: os quatro índices devem aparecer
SELECT TABLE_NAME, INDEX_NAME, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) colunas
  FROM information_schema.STATISTICS
 WHERE TABLE_SCHEMA = DATABASE() AND INDEX_NAME IN ('IDX_MOVINTERNO_TIPO_SITUACAO', 'IDX_MOVINTERNO_DATA_MOV', 'IDX_MOVINTERNO_PRODUCAO', 'IDX_PROD_MOVINT_OP_PRODUTO')
 GROUP BY TABLE_NAME, INDEX_NAME;
