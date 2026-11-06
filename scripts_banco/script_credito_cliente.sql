-- ==============================================================================
-- Financeiro > Créditos de clientes (SAX Web)
-- Banco Alvo: MySQL 5.6+ (${DB_PREFIX}_financeiro) — substitua ${DB_PREFIX} pelo prefixo do cliente
--
-- Índice em contas_cred.CREDITO: a tela procura em quais baixas de recebimento cada lançamento de crédito
-- (cred_clie) foi gerado ou usado (origem do lançamento, prévia e o bloqueio da exclusão). A chave única
-- INDEX_CONTASCRED começa por CT_PAGAR_RECEB e não serve para essa busca; caixas_cred já tem INDEX_CREDITO.
-- Só índice: nenhum dado muda e o desktop não é afetado (a gravação da baixa atualiza um índice a mais).
-- Reexecutável. Rode com o cliente em UTF-8 (mysql --default-character-set=utf8).
-- ==============================================================================

USE `${DB_PREFIX}_financeiro`;

DROP PROCEDURE IF EXISTS `tmp_credito_cliente_indices`;

DELIMITER $$
CREATE PROCEDURE `tmp_credito_cliente_indices`()
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS
                    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contas_cred' AND COLUMN_NAME = 'CREDITO' AND SEQ_IN_INDEX = 1) THEN
        ALTER TABLE `contas_cred` ADD KEY `IDX_CONTASCRED_CREDITO` (`CREDITO`, `PAGAR_RECEB`);
    END IF;
END$$
DELIMITER ;

CALL `tmp_credito_cliente_indices`();

DROP PROCEDURE IF EXISTS `tmp_credito_cliente_indices`;
