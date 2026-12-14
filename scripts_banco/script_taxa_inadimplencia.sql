-- ==============================================================================
-- Taxa de inadimplência (Contábil e Escrita > Contabilidade): contas do faturamento por empresa
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
--   principal.empresa_parametros.inadimplencia_contas_faturamento   códigos reduzidos do plano contábil separados
--                                                                   por vírgula (ex.: '13' ou '13, 45'); vazio = nenhuma
--
-- Empresas > Parâmetros da empresa > Regras das telas > Contábil: taxa de inadimplência (gravação com 315.03). O
-- faturamento de cada mês da taxa é a soma dos lançamentos a débito nessas contas (services/contabil/taxa_inadimplencia.js).
-- Sem este script a taxa sai com o faturamento zerado e a tela de parâmetros avisa que ele ainda não existe na base.
-- Impacto no SAX desktop: nenhum (empresa_parametros é tabela só do SAX Web; o relatório do desktop usa a conta 13 fixa).
-- Reexecutável. Rodar depois do script_separacao_caixa_parametros.sql (que cria empresa_parametros).
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

DROP PROCEDURE IF EXISTS `tmp_taxa_inadimplencia`;

DELIMITER $$
CREATE PROCEDURE `tmp_taxa_inadimplencia`()
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
                    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'empresa_parametros'
                      AND COLUMN_NAME = 'inadimplencia_contas_faturamento') THEN
        ALTER TABLE `empresa_parametros`
          ADD COLUMN `inadimplencia_contas_faturamento` VARCHAR(255) NULL DEFAULT NULL
              COMMENT 'Contabil: contas do plano contabil do faturamento na taxa de inadimplencia (codigos reduzidos separados por virgula)';
    END IF;
END$$
DELIMITER ;

CALL `tmp_taxa_inadimplencia`();
DROP PROCEDURE IF EXISTS `tmp_taxa_inadimplencia`;
