-- ==============================================================================
-- Transação dos orçamentos e pedidos do SAX Web e do aplicativo + IBS/CBS do pedido (etapa 6 do cálculo de impostos)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
--   principal.empresa_parametros.transacao_venda  código (transacoes.CODIGO da mesma empresa) da transação usada para
--                                                  calcular os impostos dos orçamentos, pedidos e OS do SAX Web e do
--                                                  aplicativo; NULL = o vendedor escolhe na tela. Empresas > Parâmetros
--                                                  da empresa > Regras das telas > Vendas (gravação com 315.03).
--   principal.pro_orca_ibscbs  UNIQUE (PRO_ORCA_ID): uma linha de IBS/CBS por item do pedido (o desktop apaga e
--                              regrava o item; a API apaga e regrava a linha a cada gravação)
--   principal.ser_orca_ibscbs  UNIQUE (SER_ORCA_ID): idem por serviço (só se a tabela existir: o desktop também confere)
--
-- Antes de cada chave única, as linhas repetidas do mesmo item são removidas, ficando a de maior ID (a última gravada).
-- Não há órfãos possíveis: PRO_ORCA_ID/SER_ORCA_ID têm chave estrangeira com ON DELETE CASCADE.
-- Impacto no SAX desktop: nenhum (empresa_parametros é tabela só do SAX Web; o desktop já grava uma linha de IBS/CBS
-- por item e não grava cad_orca.TRANSACAO).
-- Reexecutável. Rodar depois do script_separacao_caixa_parametros.sql (que cria empresa_parametros).
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

DROP PROCEDURE IF EXISTS `tmp_transacao_venda_web`;

DELIMITER $$
CREATE PROCEDURE `tmp_transacao_venda_web`()
BEGIN
    -- 1. Parâmetro da empresa
    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
                    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'empresa_parametros'
                      AND COLUMN_NAME = 'transacao_venda') THEN
        ALTER TABLE `empresa_parametros`
          ADD COLUMN `transacao_venda` INT(11) DEFAULT NULL
              COMMENT 'Vendas: transação (transacoes.CODIGO da empresa) dos orçamentos/pedidos do SAX Web e do aplicativo; NULL = o vendedor escolhe';
    END IF;

    -- 2. IBS/CBS do item do pedido: uma linha por item
    IF EXISTS (SELECT 1 FROM information_schema.TABLES
                WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pro_orca_ibscbs')
       AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS
                        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pro_orca_ibscbs'
                          AND INDEX_NAME = 'UK_PRO_ORCA_IBSCBS_ITEM') THEN
        DELETE a FROM `pro_orca_ibscbs` a
          JOIN `pro_orca_ibscbs` b ON b.PRO_ORCA_ID = a.PRO_ORCA_ID AND b.ID > a.ID;
        ALTER TABLE `pro_orca_ibscbs` ADD UNIQUE KEY `UK_PRO_ORCA_IBSCBS_ITEM` (`PRO_ORCA_ID`);
    END IF;

    -- 3. IBS/CBS do serviço do pedido: uma linha por serviço (a tabela pode não existir no cliente)
    IF EXISTS (SELECT 1 FROM information_schema.TABLES
                WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ser_orca_ibscbs')
       AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS
                        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ser_orca_ibscbs'
                          AND INDEX_NAME = 'UK_SER_ORCA_IBSCBS_SERVICO') THEN
        DELETE a FROM `ser_orca_ibscbs` a
          JOIN `ser_orca_ibscbs` b ON b.SER_ORCA_ID = a.SER_ORCA_ID AND b.ID > a.ID;
        ALTER TABLE `ser_orca_ibscbs` ADD UNIQUE KEY `UK_SER_ORCA_IBSCBS_SERVICO` (`SER_ORCA_ID`);
    END IF;
END$$
DELIMITER ;

CALL `tmp_transacao_venda_web`();
DROP PROCEDURE IF EXISTS `tmp_transacao_venda_web`;
