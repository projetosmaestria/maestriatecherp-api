-- ==============================================================================
-- Formas de pagamento (tela refeita no SAX Web): índices das taxas por tipo de recebimento
-- Tabela: tiporec_fpgto (${DB_PREFIX}_publico)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- A tabela não tinha índice nas colunas de vínculo: a leitura das taxas de uma forma e a
-- conferência de uso de um tipo de recebimento percorriam a tabela inteira. Os índices não são
-- únicos porque há pares (forma, tipo) repetidos gravados pelo SAX desktop; nenhum dado é alterado
-- ou removido. Pode ser executado mais de uma vez (só cria o índice que ainda não existe).
-- Impacto no SAX desktop: nenhum (só índices).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_publico`;

DROP PROCEDURE IF EXISTS `tmp_formas_pagamento_indices`;
DELIMITER $$
CREATE PROCEDURE `tmp_formas_pagamento_indices`()
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS
                    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tiporec_fpgto' AND INDEX_NAME = 'IDX_TIPOREC_FPGTO_FORMA') THEN
        ALTER TABLE `tiporec_fpgto` ADD INDEX `IDX_TIPOREC_FPGTO_FORMA` (`FORMA_PGTO`, `TIPO_REC`);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS
                    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tiporec_fpgto' AND INDEX_NAME = 'IDX_TIPOREC_FPGTO_TIPO') THEN
        ALTER TABLE `tiporec_fpgto` ADD INDEX `IDX_TIPOREC_FPGTO_TIPO` (`TIPO_REC`);
    END IF;
END$$
DELIMITER ;

CALL `tmp_formas_pagamento_indices`();
DROP PROCEDURE IF EXISTS `tmp_formas_pagamento_indices`;
