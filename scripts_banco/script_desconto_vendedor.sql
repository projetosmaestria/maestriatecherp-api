-- ==============================================================================
-- Desconto máximo do vendedor (orçamentos, pedidos e OS do SAX Web e do aplicativo)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
--   principal.empresa_parametros.desconto_vendedor_ativo   'S'/'N' (padrão 'N'): liga o limite nesta empresa
--   principal.empresa_parametros.desconto_vendedor_maximo  % de desconto que o vendedor dá em cada item sem
--                                                           autorização (padrão 0)
--
-- Empresas > Parâmetros da empresa > Regras das telas > Vendas (gravação com 315.03). Acima do limite o orçamento é
-- salvo, mas só é finalizado com a autorização de um supervisor ou de quem tem a 017.14 (services/vendas/desconto_vendedor.js).
-- Sem este script o parâmetro vale desligado e a tela de parâmetros avisa que ele ainda não existe na base.
-- Impacto no SAX desktop: nenhum (empresa_parametros é tabela só do SAX Web; o desktop não confere este limite).
-- Reexecutável. Rodar depois do script_separacao_caixa_parametros.sql (que cria empresa_parametros).
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

DROP PROCEDURE IF EXISTS `tmp_desconto_vendedor`;

DELIMITER $$
CREATE PROCEDURE `tmp_desconto_vendedor`()
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
                    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'empresa_parametros'
                      AND COLUMN_NAME = 'desconto_vendedor_ativo') THEN
        ALTER TABLE `empresa_parametros`
          ADD COLUMN `desconto_vendedor_ativo` CHAR(1) NOT NULL DEFAULT 'N'
              COMMENT 'Vendas: limita o desconto do vendedor (S/N); acima do limite, finalizar exige autorização';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
                    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'empresa_parametros'
                      AND COLUMN_NAME = 'desconto_vendedor_maximo') THEN
        ALTER TABLE `empresa_parametros`
          ADD COLUMN `desconto_vendedor_maximo` DECIMAL(5,2) NOT NULL DEFAULT 0.00
              COMMENT 'Vendas: % de desconto que o vendedor dá em cada item sem autorização';
    END IF;
END$$
DELIMITER ;

CALL `tmp_desconto_vendedor`();
DROP PROCEDURE IF EXISTS `tmp_desconto_vendedor`;
