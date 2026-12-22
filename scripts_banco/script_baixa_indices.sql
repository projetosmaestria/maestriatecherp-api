-- ==============================================================================
-- Vínculos da baixa: índice próprio de COD_BAIXA (22/12/2026)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Levantamento e decisões: api/docs/cobranca_recebimentos/01_levantamento.md
--
-- O comprovante de pagamento e o recibo personalizado (Recebimentos > Mais ações > Cobrança) procuram os títulos
-- recebidos juntos pelo COD_BAIXA, que hoje só está no fim dos índices compostos e não serve para essa busca.
--   contas_mvtos, caixas_mvtos, contas_cheques, contas_cred e caixas_cred (financeiro): KEY IDX_<TABELA>_COD_BAIXA
--
-- Impacto no SAX desktop: nenhum no funcionamento (nenhuma coluna muda e nenhum dado é alterado).
-- Reexecutável (o índice só é criado quando não existe).
-- ==============================================================================

SET NAMES utf8;
USE `${DB_PREFIX}_financeiro`;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'contas_mvtos' AND INDEX_NAME = 'IDX_CONTAS_MVTOS_COD_BAIXA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_financeiro`.`contas_mvtos` ADD KEY `IDX_CONTAS_MVTOS_COD_BAIXA` (`COD_BAIXA`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'caixas_mvtos' AND INDEX_NAME = 'IDX_CAIXAS_MVTOS_COD_BAIXA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_financeiro`.`caixas_mvtos` ADD KEY `IDX_CAIXAS_MVTOS_COD_BAIXA` (`COD_BAIXA`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'contas_cheques' AND INDEX_NAME = 'IDX_CONTAS_CHEQUES_COD_BAIXA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_financeiro`.`contas_cheques` ADD KEY `IDX_CONTAS_CHEQUES_COD_BAIXA` (`COD_BAIXA`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'contas_cred' AND INDEX_NAME = 'IDX_CONTAS_CRED_COD_BAIXA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_financeiro`.`contas_cred` ADD KEY `IDX_CONTAS_CRED_COD_BAIXA` (`COD_BAIXA`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'caixas_cred' AND INDEX_NAME = 'IDX_CAIXAS_CRED_COD_BAIXA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_financeiro`.`caixas_cred` ADD KEY `IDX_CAIXAS_CRED_COD_BAIXA` (`COD_BAIXA`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
