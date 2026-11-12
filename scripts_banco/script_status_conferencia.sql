-- ==============================================================================
-- Parâmetro da empresa "Status disponíveis para conferência (SAX Separação)"
-- Tabela nova: empresa_param_status_conferencia (${DB_PREFIX}_principal); consulta publico.cad_status
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Uma linha por status escolhido (empresa_id = FILIAL, status_id = publico.cad_status.CODIGO), irmã de
-- empresa_param_status_separacao (que continua valendo só para o aplicativo de celular). O SAX Separação (Windows,
-- conferência e embalagem) passa a ler esta: lista de pedidos, busca pelo número, F4 e a exigência da 580.04 fora
-- dos status. Lista vazia = todos os pedidos liberados. Editado em Empresas > Parâmetros da empresa (aba Parâmetros
-- Aplicativo e Regras das telas > "Separação e conferência de pedidos").
--
-- Na criação, a tabela recebe a mesma lista de status da separação de cada empresa (era a que o SAX Separação lia):
-- nada muda na conferência até alguém mudar a lista. Rodar de novo não copia outra vez (a tabela já existe).
-- Sem chave estrangeira (o status é conferido na API). Órfão (status que não existe mais) vira NULL — por isso
-- status_id aceita nulo, diferente da tabela da separação; a API e o SAX Separação ignoram as linhas nulas, e a
-- próxima gravação da lista pela tela as remove.
-- Reexecutável. Impacto no SAX desktop: nenhum (tabela só do SAX Web e do SAX Separação).
-- Rodar depois do script_separacao_caixa_parametros.sql (cria empresa_param_status_separacao); sem ele, a tabela é
-- criada vazia.
-- ==============================================================================

SET NAMES utf8mb4;

USE `${DB_PREFIX}_principal`;

DROP PROCEDURE IF EXISTS `tmp_status_conferencia`;
DELIMITER $$
CREATE PROCEDURE `tmp_status_conferencia`()
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.TABLES
                    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'empresa_param_status_conferencia') THEN
        CREATE TABLE `empresa_param_status_conferencia` (
          `id` int(11) NOT NULL AUTO_INCREMENT,
          `empresa_id` int(11) NOT NULL COMMENT 'empresas.FILIAL',
          `status_id` int(11) DEFAULT NULL COMMENT 'publico.cad_status.CODIGO; NULL = status que não existe mais (ignorado)',
          `data_cadastro` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (`id`),
          UNIQUE KEY `uk_empresa_status` (`empresa_id`, `status_id`),
          KEY `idx_empresa_id` (`empresa_id`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci
          COMMENT='Status disponíveis para conferência no SAX Separação, por empresa; vazio = todos';

        IF EXISTS (SELECT 1 FROM information_schema.TABLES
                    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'empresa_param_status_separacao') THEN
            INSERT IGNORE INTO `empresa_param_status_conferencia` (empresa_id, status_id, data_cadastro)
            SELECT s.empresa_id, s.status_id, NOW() FROM `empresa_param_status_separacao` s ORDER BY s.empresa_id, s.status_id;
        END IF;
    END IF;

    -- Órfãos: status que não existe mais no cadastro de status vira NULL
    IF EXISTS (SELECT 1 FROM information_schema.TABLES
                WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_status') THEN
        UPDATE `empresa_param_status_conferencia` c
           SET c.status_id = NULL
         WHERE c.status_id IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_status` st WHERE st.CODIGO = c.status_id);
    END IF;
END$$
DELIMITER ;

CALL `tmp_status_conferencia`();
DROP PROCEDURE IF EXISTS `tmp_status_conferencia`;
