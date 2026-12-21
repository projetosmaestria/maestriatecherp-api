-- ==============================================================================
-- Modelo do ticket da Pesagem (Balança) impresso pelo SAX Web, por empresa (chamado 52517)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
--   principal.empresa_parametros.pesagem_ticket_campos  campos do ticket na ordem (chaves separadas por vírgula,
--                                                       catálogo PESAGEM_TICKET_CAMPOS em utils/parametros_catalogo.js);
--                                                       NULL/vazio = o padrão do catálogo
--   principal.empresa_parametros.pesagem_ticket_logo    S = imprime a logo da empresa no topo; N = sem logo (padrão S)
--   principal.empresa_parametros.pesagem_ticket_titulo  título do ticket; NULL/vazio = "TICKET DE PESAGEM"
--
-- Empresas > Parâmetros da empresa > Regras das telas > Vendas: pesagem (balança), gravação com 315.03. Vale a empresa
-- do CNPJ do login (ou a primeira ativa). Sem o script, o ticket sai no padrão e a tela de parâmetros avisa que o
-- parâmetro ainda não existe na base.
-- Impacto no SAX desktop: nenhum (empresa_parametros é tabela só do SAX Web; o desktop continua usando o modelo de
-- relatório dele, ticketpesagem.fr3/ticketpesagem80.fr3).
-- Reexecutável. Rodar depois do script_separacao_caixa_parametros.sql (que cria empresa_parametros).
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

DROP PROCEDURE IF EXISTS `tmp_pesagem_ticket_modelo`;

DELIMITER $$
CREATE PROCEDURE `tmp_pesagem_ticket_modelo`()
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
                    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'empresa_parametros'
                      AND COLUMN_NAME = 'pesagem_ticket_campos') THEN
        ALTER TABLE `empresa_parametros`
          ADD COLUMN `pesagem_ticket_campos` VARCHAR(500) DEFAULT NULL
              COMMENT 'Pesagem: campos do ticket do SAX Web na ordem (chaves separadas por vírgula); NULL = padrão';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
                    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'empresa_parametros'
                      AND COLUMN_NAME = 'pesagem_ticket_logo') THEN
        ALTER TABLE `empresa_parametros`
          ADD COLUMN `pesagem_ticket_logo` ENUM('N','S') NOT NULL DEFAULT 'S'
              COMMENT 'Pesagem: S = logo da empresa no ticket do SAX Web';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
                    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'empresa_parametros'
                      AND COLUMN_NAME = 'pesagem_ticket_titulo') THEN
        ALTER TABLE `empresa_parametros`
          ADD COLUMN `pesagem_ticket_titulo` VARCHAR(60) DEFAULT NULL
              COMMENT 'Pesagem: título do ticket do SAX Web; NULL = TICKET DE PESAGEM';
    END IF;
END$$
DELIMITER ;

CALL `tmp_pesagem_ticket_modelo`();
DROP PROCEDURE IF EXISTS `tmp_pesagem_ticket_modelo`;
