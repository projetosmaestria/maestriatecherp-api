-- ==============================================================================
-- Financeiro > Cartões corporativos: modo de aprovação por alçada do cartão (16/11/2026)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- cartao_corporativo.APROVACAO_ALCADA:
--   T = aprovação a cada título (padrão, o comportamento de antes): compras, parcelas, encargos e tarifas entram na
--       alçada como qualquer título, e a fatura fechada também;
--   F = aprovação pela fatura: as compras do cartão ficam fora da alçada (o motor da API as marca como "fora", SITUACAO
--       'X' em aprovacao_titulo) e só o título da fatura fechada passa pela aprovação.
-- O gatilho de ct_pagar não muda: ele continua pondo todo título novo na fila e quem decide é o motor da API
-- (services/financeiro/alcada/motor.js, foraPeloCartao), na montagem da cadeia.
--
-- Depois de script_cartao_corporativo.sql. Reexecutável (coluna conferida em information_schema). Impacto no SAX
-- desktop: nenhum (tabela só da web).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_financeiro`;

DROP PROCEDURE IF EXISTS `tmp_cartao_corporativo_alcada`;

DELIMITER $$
CREATE PROCEDURE `tmp_cartao_corporativo_alcada`()
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cartao_corporativo' AND COLUMN_NAME = 'APROVACAO_ALCADA') THEN
        ALTER TABLE `cartao_corporativo`
          ADD COLUMN `APROVACAO_ALCADA` CHAR(1) NOT NULL DEFAULT 'T' COMMENT 'T = aprovacao a cada titulo (compra), F = so a fatura fechada passa pela alcada' AFTER `LIMITE_ACAO`;
    END IF;
END$$
DELIMITER ;

CALL `tmp_cartao_corporativo_alcada`();
DROP PROCEDURE IF EXISTS `tmp_cartao_corporativo_alcada`;
