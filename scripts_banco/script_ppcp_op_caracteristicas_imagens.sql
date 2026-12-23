-- ==============================================================================
-- PPCP no SAX Web: características e imagens da ordem de produção
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
--   producao.carac_prod (características da OP)
--     CODIGO                      chave primária nova (a tabela não tinha nenhuma)
--     VALOR_TEXTO varchar(20)     valor das características do tipo texto (VALOR continua com as do tipo número)
--     PRODUCAO                    características de OP que não existe mais ficam com NULL (nada é excluído)
--     UK_CARAC_PROD_PRODUCAO      uma característica por OP (PRODUCAO + CARAC); a repetida sai antes, fica a primeira
--   publico.fotos_producao (imagens da OP)
--     PRODUCAO                    passa a aceitar nulo; imagens de OP que não existe mais ficam com NULL (nada é excluído)
--
-- Impacto no SAX desktop: nenhum erro (CadProducao.pas grava citando as colunas). Ao alterar uma OP, o desktop apaga e
-- regrava as características só com as do tipo número: as do tipo texto gravadas pelo SAX Web se perdem nessa hora.
--
-- Pode ser executado mais de uma vez. Faça backup das duas tabelas antes.
-- ==============================================================================

USE `${DB_PREFIX}_producao`;

DROP PROCEDURE IF EXISTS `tmp_op_caracteristicas`;

DELIMITER $$
CREATE PROCEDURE `tmp_op_caracteristicas`()
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'carac_prod' AND COLUMN_NAME = 'CODIGO') THEN
        ALTER TABLE `carac_prod` ADD COLUMN `CODIGO` INT(10) NOT NULL AUTO_INCREMENT PRIMARY KEY FIRST;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'carac_prod' AND COLUMN_NAME = 'VALOR_TEXTO') THEN
        ALTER TABLE `carac_prod` ADD COLUMN `VALOR_TEXTO` VARCHAR(20) DEFAULT NULL COMMENT 'Valor da característica do tipo texto (SAX Web)';
    END IF;

    UPDATE `carac_prod` SET `PRODUCAO` = NULL
    WHERE `PRODUCAO` IS NOT NULL AND `PRODUCAO` NOT IN (SELECT `CODIGO` FROM `producoes`);

    IF NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'carac_prod' AND INDEX_NAME = 'UK_CARAC_PROD_PRODUCAO') THEN
        DELETE c FROM `carac_prod` c JOIN `carac_prod` m
            ON m.`PRODUCAO` = c.`PRODUCAO` AND m.`CARAC` = c.`CARAC` AND m.`CODIGO` < c.`CODIGO`;
        ALTER TABLE `carac_prod` ADD UNIQUE INDEX `UK_CARAC_PROD_PRODUCAO` (`PRODUCAO`, `CARAC`);
    END IF;
END$$
DELIMITER ;

CALL `tmp_op_caracteristicas`();
DROP PROCEDURE IF EXISTS `tmp_op_caracteristicas`;

USE `${DB_PREFIX}_publico`;

ALTER TABLE `fotos_producao` MODIFY COLUMN `PRODUCAO` INT(10) NULL DEFAULT '0';

UPDATE `fotos_producao` SET `PRODUCAO` = NULL
WHERE `PRODUCAO` IS NOT NULL AND `PRODUCAO` NOT IN (SELECT `CODIGO` FROM `${DB_PREFIX}_producao`.`producoes`);
