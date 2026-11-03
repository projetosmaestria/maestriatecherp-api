-- ==============================================================================
-- Parâmetro do aplicativo: foto obrigatória no faturamento de entrada
-- Banco: ${DB_PREFIX}_principal — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
--   empresa_parametros.foto_obrigatoria_faturamento_entrada ('S'/'N', padrão 'N'): com 'S', o
--   aplicativo só salva o faturamento de entrada com ao menos uma foto (nota ou mercadoria).
--   Configurado em Empresas > Parâmetros da empresa > Aplicativo.
--
-- Impacto no SAX desktop: nenhum (empresa_parametros é tabela só do SAX Web; coluna com padrão).
-- Pode ser executado mais de uma vez: a coluna só é criada se ainda não existir.
-- Rodar depois do script_separacao_caixa_parametros.sql (que cria empresa_parametros).
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

DROP PROCEDURE IF EXISTS `tmp_foto_obrigatoria_faturamento`;

DELIMITER $$
CREATE PROCEDURE `tmp_foto_obrigatoria_faturamento`()
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
                    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'empresa_parametros'
                      AND COLUMN_NAME = 'foto_obrigatoria_faturamento_entrada') THEN
        ALTER TABLE `empresa_parametros`
          ADD COLUMN `foto_obrigatoria_faturamento_entrada` CHAR(1) NOT NULL DEFAULT 'N'
              COMMENT 'S = o aplicativo exige ao menos uma foto ao lançar faturamento de entrada';
    END IF;
END$$
DELIMITER ;

CALL `tmp_foto_obrigatoria_faturamento`();
DROP PROCEDURE IF EXISTS `tmp_foto_obrigatoria_faturamento`;
