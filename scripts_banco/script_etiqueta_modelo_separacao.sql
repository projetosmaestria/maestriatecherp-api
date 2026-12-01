-- ==============================================================================
-- Parâmetro da empresa "Modelo de etiqueta da separação"
-- Tabela: empresa_parametros (${DB_PREFIX}_principal); consulta publico.etiqueta_modelo
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Coluna etiqueta_modelo_separacao: modelo de etiqueta (origem PEDIDO, unidade VOLUME) usado pelo SAX Separação nas
-- etiquetas dos volumes ao terminar a conferência; NULL = o modelo padrão de pedido por volume. Editado em
-- Empresas > Parâmetros da empresa > Regras das telas ("Separação e conferência de pedidos").
-- Sem chave estrangeira (o modelo é conferido na API); órfão (modelo excluído) vira NULL.
-- Reexecutável. Impacto no SAX desktop: nenhum (empresa_parametros é só do SAX Web).
-- Rodar depois do script_separacao_caixa_parametros.sql (cria empresa_parametros) e do script_etiquetas.sql
-- (cria publico.etiqueta_modelo); sem eles, não faz nada.
-- ==============================================================================

SET NAMES utf8mb4;

USE `${DB_PREFIX}_principal`;

DROP PROCEDURE IF EXISTS `tmp_etiqueta_modelo_separacao`;
DELIMITER $$
CREATE PROCEDURE `tmp_etiqueta_modelo_separacao`()
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.TABLES
                WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'empresa_parametros') THEN
        IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
                        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'etiqueta_modelo_separacao') THEN
            ALTER TABLE `empresa_parametros`
              ADD COLUMN `etiqueta_modelo_separacao` int(11) DEFAULT NULL
                  COMMENT 'Etiquetas: publico.etiqueta_modelo.ID (pedido por volume) do SAX Separação; NULL = o padrão de pedido por volume';
        END IF;
        IF EXISTS (SELECT 1 FROM information_schema.TABLES
                    WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'etiqueta_modelo') THEN
            UPDATE `empresa_parametros` p
               SET p.etiqueta_modelo_separacao = NULL
             WHERE p.etiqueta_modelo_separacao IS NOT NULL
               AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`etiqueta_modelo` m WHERE m.ID = p.etiqueta_modelo_separacao);
        END IF;
    END IF;
END$$
DELIMITER ;

CALL `tmp_etiqueta_modelo_separacao`();
DROP PROCEDURE IF EXISTS `tmp_etiqueta_modelo_separacao`;
