-- ==============================================================================
-- Cadastros > Clientes > Atividades e profissões (SAX Web): situação e índices de uso
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- 1) Coluna ATIVO enum('S','N') NOT NULL DEFAULT 'S' em publico.cad_ativ. O SAX Web ativa/inativa a
--    atividade/profissão e os modais de busca da web só oferecem as ativas; a leitura por código continua
--    devolvendo as inativas já gravadas em clientes e fornecedores. Atividade em uso não é excluída: o caminho
--    é inativar.
-- 2) Índices nas colunas que apontam para cad_ativ, usados pela conferência de uso antes de excluir:
--    publico.cad_forn(ATIVIDADE), publico.regras_ativ(CNAE) e principal.atividades_regra_ibscbs(CNAE_ID).
--    (publico.cli_ativ já tem o índice ATIVIDADE.)
--
-- Sem chave única: a unicidade de nome e de CNAE é conferida pela API (sem diferenciar maiúsculas/minúsculas),
-- e sem chave estrangeira (o desktop grava 0 para "sem atividade").
--
-- Impacto no SAX desktop: nenhum na gravação (o INSERT do cadastro do desktop nomeia as colunas CNAE e NOME e a
-- coluna nova tem padrão 'S'); o desktop não lê ATIVO, então atividades inativadas no SAX Web continuam
-- aparecendo nas telas e consultas do desktop. Os índices só deixam as consultas mais rápidas.
--
-- Pode ser executado mais de uma vez: coluna e índices só são criados se ainda não existirem.
-- Faça backup antes: CREATE TABLE bkp_cad_ativ_20261101 AS SELECT * FROM cad_ativ;
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1) publico: coluna ATIVO em cad_ativ e índices em cad_forn e regras_ativ
-- ------------------------------------------------------------------------------
USE `${DB_PREFIX}_publico`;

DROP PROCEDURE IF EXISTS `tmp_atividades_publico`;

DELIMITER $$
CREATE PROCEDURE `tmp_atividades_publico`()
BEGIN
    DECLARE i INT DEFAULT 1;
    DECLARE tabela VARCHAR(64);

    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cad_ativ' AND COLUMN_NAME = 'ATIVO') THEN
        ALTER TABLE `cad_ativ` ADD COLUMN `ATIVO` ENUM('S','N') NOT NULL DEFAULT 'S' COMMENT 'S = Ativa, N = Inativa (SAX Web)';
    END IF;

    -- Índices: tabela, nome, coluna
    WHILE i <= 2 DO
        SET tabela = ELT(i, 'cad_forn', 'regras_ativ');
        SET @indice = ELT(i, 'IDX_CAD_FORN_ATIVIDADE', 'IDX_REGRAS_ATIV_CNAE');
        SET @coluna = ELT(i, 'ATIVIDADE', 'CNAE');
        IF EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = tabela)
           AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = tabela AND COLUMN_NAME = @coluna AND SEQ_IN_INDEX = 1) THEN
            SET @sql = CONCAT('ALTER TABLE `', tabela, '` ADD INDEX `', @indice, '` (`', @coluna, '`)');
            PREPARE comando FROM @sql;
            EXECUTE comando;
            DEALLOCATE PREPARE comando;
        END IF;
        SET i = i + 1;
    END WHILE;
END$$
DELIMITER ;

CALL `tmp_atividades_publico`();
DROP PROCEDURE IF EXISTS `tmp_atividades_publico`;

-- ------------------------------------------------------------------------------
-- 2) principal: índice em atividades_regra_ibscbs(CNAE_ID)
-- ------------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;

DROP PROCEDURE IF EXISTS `tmp_atividades_principal`;

DELIMITER $$
CREATE PROCEDURE `tmp_atividades_principal`()
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'atividades_regra_ibscbs')
       AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'atividades_regra_ibscbs' AND COLUMN_NAME = 'CNAE_ID' AND SEQ_IN_INDEX = 1) THEN
        ALTER TABLE `atividades_regra_ibscbs` ADD INDEX `IDX_ATIV_REGRA_IBSCBS_CNAE` (`CNAE_ID`);
    END IF;
END$$
DELIMITER ;

CALL `tmp_atividades_principal`();
DROP PROCEDURE IF EXISTS `tmp_atividades_principal`;
