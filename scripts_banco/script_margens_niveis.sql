-- ==============================================================================
-- Compras / Estoque > Custos e preços > Níveis de margem e Margens adicionais (SAX Web)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- 1) Coluna ATIVO enum('S','N') NOT NULL DEFAULT 'S' em publico.comp_margem (margens adicionais; no desktop,
--    "Composições da margem"). Margem ligada a produtos/grades ou usada em faturamentos não é excluída pelo
--    SAX Web: o caminho é inativar. (niveis já tem ATIVO.)
-- 2) Índices de vínculo usados na conferência de uso antes de excluir/alterar:
--    publico.tab_precos_niveis(TAB_PRECO) e (NIVEL) e publico.margem_prod(MARGEM). margem_prod já tem a chave
--    única INDEX_MARGEMPROD começando por MARGEM: nesse caso o índice não é criado.
--
-- Sem chave única nem estrangeira: a sigla do nível (1 letra) e as descrições são conferidas pela API (sem
-- diferenciar maiúsculas/minúsculas), e o desktop grava 0 para "sem vínculo".
--
-- Impacto no SAX desktop: nenhum na gravação (o INSERT do cadastro do desktop nomeia as colunas TIPO, DESPESA,
-- DESCRICAO e PERC e a coluna nova tem padrão 'S'). O desktop não lê ATIVO de comp_margem: margens inativadas no
-- SAX Web continuam aparecendo na consulta do desktop e entrando na soma da margem adicional dos produtos sem
-- margem própria. Os índices só deixam as consultas mais rápidas.
--
-- Pode ser executado mais de uma vez: coluna e índices só são criados se ainda não existirem.
-- Faça backup antes: CREATE TABLE bkp_comp_margem_20261101 AS SELECT * FROM comp_margem;
-- ==============================================================================

USE `${DB_PREFIX}_publico`;

DROP PROCEDURE IF EXISTS `tmp_margens_niveis`;

DELIMITER $$
CREATE PROCEDURE `tmp_margens_niveis`()
BEGIN
    DECLARE i INT DEFAULT 1;
    DECLARE tabela VARCHAR(64);

    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'comp_margem' AND COLUMN_NAME = 'ATIVO') THEN
        ALTER TABLE `comp_margem` ADD COLUMN `ATIVO` ENUM('S','N') NOT NULL DEFAULT 'S' COMMENT 'S = Ativa, N = Inativa (SAX Web)';
    END IF;

    -- Índices: tabela, nome, coluna (só se nenhum índice começar pela coluna)
    WHILE i <= 3 DO
        SET tabela = ELT(i, 'tab_precos_niveis', 'tab_precos_niveis', 'margem_prod');
        SET @indice = ELT(i, 'IDX_TAB_PRECOS_NIVEIS_TABELA', 'IDX_TAB_PRECOS_NIVEIS_NIVEL', 'IDX_MARGEM_PROD_MARGEM');
        SET @coluna = ELT(i, 'TAB_PRECO', 'NIVEL', 'MARGEM');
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

CALL `tmp_margens_niveis`();
DROP PROCEDURE IF EXISTS `tmp_margens_niveis`;
