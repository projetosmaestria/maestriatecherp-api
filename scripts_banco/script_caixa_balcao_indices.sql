-- ==============================================================================
-- Caixa/balcão no SAX Web (Resumo e Movimento de caixa, baixa de títulos pelo caixa): índices de vínculo
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Só acrescenta índices (nenhuma coluna, chave ou dado é alterado). Os saldos do caixa são calculados na hora a
-- partir dos lançamentos (mv_caixa) e dos vínculos com os títulos (caixas_mvtos), dos créditos de cliente em nota
-- (caixa_mvto_credito_cliente_nf) e dos cheques da sessão (cheques.COD_CAIXA); sem estes índices, cada consulta lê
-- as tabelas inteiras (caixas_mvtos só tinha índice começando por CT_PAGAR_RECEB).
-- Não cria chave estrangeira (o desktop grava 0 para "sem vínculo"). Sem efeito no SAX desktop além de consultas
-- mais rápidas (o próprio desktop faz as mesmas junções no resumo e no fechamento do caixa).
-- Reexecutável: cada índice só é criado se ainda não existir.
-- ==============================================================================

USE `${DB_PREFIX}_financeiro`;

-- 1. Vínculo título × lançamento de caixa, pelo lançamento ---------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'caixas_mvtos' AND INDEX_NAME = 'IDX_CAIXAS_MVTOS_MVTO_CAIXA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`caixas_mvtos` ADD INDEX `IDX_CAIXAS_MVTOS_MVTO_CAIXA` (`MVTO_CAIXA`, `PAGAR_RECEB`)',
  'SELECT ''IDX_CAIXAS_MVTOS_MVTO_CAIXA já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. Crédito de cliente em nota, pelo lançamento de caixa ----------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'caixa_mvto_credito_cliente_nf' AND INDEX_NAME = 'IDX_CAIXA_CRED_NF_MV_CAIXA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`caixa_mvto_credito_cliente_nf` ADD INDEX `IDX_CAIXA_CRED_NF_MV_CAIXA` (`MV_CAIXA_ID`)',
  'SELECT ''IDX_CAIXA_CRED_NF_MV_CAIXA já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 3. Cheques da sessão de caixa ------------------------------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'cheques' AND INDEX_NAME = 'IDX_CHEQUES_COD_CAIXA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`cheques` ADD INDEX `IDX_CHEQUES_COD_CAIXA` (`COD_CAIXA`)',
  'SELECT ''IDX_CHEQUES_COD_CAIXA já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
