-- ==============================================================================
-- PPCP no SAX Web: situação (ativo/inativo) dos cadastros auxiliares e índices de vínculo
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- 1) Coluna ATIVO enum('S','N') NOT NULL DEFAULT 'S' em celulas_trab, maquinas, recursos, ferramentas, conjunto
--    e motivo_perda (operadores já tem STATUS A/I). O SAX Web (PPCP > Cadastros) ativa/inativa o cadastro e só
--    oferece os ativos para novos vínculos (modais de busca, gerador de OPs, painel, roteiros); os já gravados
--    continuam aparecendo. Cadastro em uso não é excluído: o caminho é inativar.
-- 2) Índices nas colunas de vínculo usadas pelas consultas de uso e pelas listas das máquinas.
--
-- Impacto no SAX desktop: nenhum na gravação (todos os INSERT do desktop nessas tabelas nomeiam as colunas e a
-- coluna nova tem padrão 'S'); o desktop não lê ATIVO, então cadastros inativados no SAX Web continuam
-- aparecendo nas telas e consultas do desktop. Índices só deixam as consultas mais rápidas.
--
-- Pode ser executado mais de uma vez: coluna e índice só são criados se ainda não existirem.
-- Faça backup antes, ex.: CREATE TABLE bkp_maquinas_20261031 AS SELECT * FROM maquinas;
-- ==============================================================================

USE `${DB_PREFIX}_producao`;

DROP PROCEDURE IF EXISTS `tmp_ppcp_ativo_indices`;

DELIMITER $$
CREATE PROCEDURE `tmp_ppcp_ativo_indices`()
BEGIN
    DECLARE i INT DEFAULT 1;
    DECLARE tabela VARCHAR(64);

    -- Coluna ATIVO
    WHILE i <= 6 DO
        SET tabela = ELT(i, 'celulas_trab', 'maquinas', 'recursos', 'ferramentas', 'conjunto', 'motivo_perda');
        IF EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = tabela)
           AND NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = tabela AND COLUMN_NAME = 'ATIVO') THEN
            SET @sql = CONCAT('ALTER TABLE `', tabela, '` ADD COLUMN `ATIVO` ENUM(''S'',''N'') NOT NULL DEFAULT ''S'' COMMENT ''S = Ativo, N = Inativo (SAX Web)''');
            PREPARE comando FROM @sql;
            EXECUTE comando;
            DEALLOCATE PREPARE comando;
        END IF;
        SET i = i + 1;
    END WHILE;

    -- Índices: tabela, nome, colunas
    SET i = 1;
    WHILE i <= 9 DO
        SET tabela = ELT(i, 'maquinas_ferramentas', 'maquinas_ferramentas', 'maquinas_conjunto', 'maquinas_conjunto',
                            'itemoperacao', 'itemoperacao', 'itemoperacao', 'apon_perda', 'recursos');
        SET @indice = ELT(i, 'IDX_MAQFER_MAQUINA', 'IDX_MAQFER_FERRAMENTA', 'IDX_MAQCONJ_MAQUINA', 'IDX_MAQCONJ_CONJUNTO',
                             'IDX_ITEMOPERACAO_RECURSO', 'IDX_ITEMOPERACAO_CELULA', 'IDX_ITEMOPERACAO_FERRAMENTA', 'IDX_APON_PERDA_MOTIVO', 'IDX_RECURSOS_TIPO');
        SET @colunas = ELT(i, '`ID_MAQUINA`', '`ID_FERRAMENTA`', '`ID_MAQUINA`', '`ID_CONJUNTO`',
                              '`COD_RECURSO`', '`COD_CELULA_TER`', '`FERRAMENTA`', '`MOTIVO`', '`TIPO`, `COD_TIPO`');
        IF EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = tabela)
           AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = tabela AND INDEX_NAME = @indice) THEN
            SET @sql = CONCAT('ALTER TABLE `', tabela, '` ADD INDEX `', @indice, '` (', @colunas, ')');
            PREPARE comando FROM @sql;
            EXECUTE comando;
            DEALLOCATE PREPARE comando;
        END IF;
        SET i = i + 1;
    END WHILE;
END$$
DELIMITER ;

CALL `tmp_ppcp_ativo_indices`();
DROP PROCEDURE IF EXISTS `tmp_ppcp_ativo_indices`;
