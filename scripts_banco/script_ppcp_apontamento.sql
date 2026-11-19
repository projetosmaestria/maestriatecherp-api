-- ==============================================================================
-- PPCP no SAX Web: Operações/Apontamentos (etapa 1 — gravação única do apontamento)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- O que faz (banco _producao, salvo indicação):
--   1. Quem apontou: coluna USUARIO_ID (código do colaborador, cad_vend) em apontamento_detalhe, apontamento_entrada e
--      apontamento_parada. Nula nos registros antigos e nos gravados pelo desktop.
--   2. Índices de vínculo: apontamento_entrada.LIG_ID_OPERACAO, apontamento_parada.LIG_ID_OPERACAO,
--      apontamento_detalhe.LIG_ID_OPERACAO (se ainda não existir) e apontamento_detalhe.COD_BARRAS_ENTRADA.
--   3. motivo_perda e apon_perda: criadas se não existirem (antes eram criadas pelo GET /operacoes/painel); apon_perda
--      ganha OPERACAO_PRODUCAO_ID, MVTO_ID (movimento de estoque da baixa da perda), SETOR, USUARIO_ID e DATA_HORA.
--   4. apon_retalho: criada (registro dos retalhos apontados no fim da operação; não existia nas bases).
--   5. financeiro.ct_pagar: índice em ID_APONTAMENTO (conta do fornecedor gerada pelo apontamento de célula externa).
--
-- Não altera nem exclui dados: nenhum órfão é mexido (os campos de vínculo do desktop gravam 0 para "sem vínculo" e
-- continuam como estão) e não há chave estrangeira. Sem gatilho.
--
-- Impacto no SAX desktop: nenhum. As colunas novas aceitam nulo e têm padrão; o desktop não as lê nem as grava
-- (INSERTs do desktop nomeiam as colunas). As tabelas novas não são usadas pelo desktop. Índices só aceleram consultas.
-- Backup: não exige (estrutura nova, nenhum dado alterado).
--
-- Pode ser executado mais de uma vez: cada coluna, índice e tabela só é criado se ainda não existir.
-- ==============================================================================

SET NAMES utf8;

-- ------------------------------------------------------------------ _producao

USE `${DB_PREFIX}_producao`;

CREATE TABLE IF NOT EXISTS `motivo_perda` (
    `CODIGO` INT(11) NOT NULL AUTO_INCREMENT,
    `DESCRICAO` VARCHAR(255) NOT NULL,
    PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Motivos de perda da producao (PPCP > Cadastros > Motivos de perda)';

CREATE TABLE IF NOT EXISTS `apon_perda` (
    `ITEM` INT(11) NOT NULL DEFAULT '0',
    `PRODUCAO` INT(11) NOT NULL DEFAULT '0' COMMENT 'Ordem de producao',
    `PRODUTO_ORIGINAL` INT(11) NOT NULL DEFAULT '0' COMMENT 'Produto da ordem',
    `PRODUTO_PERDA` INT(11) NOT NULL DEFAULT '0' COMMENT 'Componente perdido',
    `QTDE` DOUBLE DEFAULT '0' COMMENT 'Quantidade perdida',
    `LOTE` VARCHAR(255) DEFAULT NULL COMMENT 'Lote da producao',
    `MOTIVO` INT(11) DEFAULT NULL COMMENT 'motivo_perda.CODIGO',
    PRIMARY KEY (`PRODUCAO`, `ITEM`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Perdas de componentes apontadas nas operacoes (SAX Web)';

CREATE TABLE IF NOT EXISTS `apon_retalho` (
    `ID` INT(11) NOT NULL AUTO_INCREMENT,
    `PRODUCAO` INT(11) NOT NULL DEFAULT '0' COMMENT 'Ordem de producao',
    `OPERACAO_PRODUCAO_ID` INT(11) DEFAULT NULL COMMENT 'operacao_producao.ID onde o retalho foi apontado',
    `PRODUTO_ORIGINAL` INT(11) NOT NULL DEFAULT '0' COMMENT 'Produto da ordem',
    `PRODUTO_ENGENHARIA` INT(11) NOT NULL DEFAULT '0' COMMENT 'Componente de origem do retalho',
    `PRODUTO_RETALHO` INT(11) DEFAULT NULL COMMENT 'Produto criado para o retalho (cad_prod.CODIGO)',
    `QTDE` DOUBLE DEFAULT '0' COMMENT 'Quantidade do retalho',
    `UNIDADE` VARCHAR(10) DEFAULT NULL,
    `DIMENSOES` VARCHAR(100) DEFAULT NULL,
    `OBSERVACAO` VARCHAR(255) DEFAULT NULL,
    `DATA_HORA` DATETIME DEFAULT NULL,
    `USUARIO_ID` INT(11) DEFAULT NULL COMMENT 'Colaborador que apontou (cad_vend.CODIGO)',
    PRIMARY KEY (`ID`),
    KEY `IDX_APON_RETALHO_PRODUCAO` (`PRODUCAO`),
    KEY `IDX_APON_RETALHO_OPERACAO` (`OPERACAO_PRODUCAO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Retalhos apontados no fim das operacoes (SAX Web)';

DROP PROCEDURE IF EXISTS `tmp_ppcp_apontamento`;

DELIMITER $$
CREATE PROCEDURE `tmp_ppcp_apontamento`()
BEGIN
    -- 1. quem apontou
    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'apontamento_detalhe' AND COLUMN_NAME = 'USUARIO_ID') THEN
        ALTER TABLE `apontamento_detalhe` ADD COLUMN `USUARIO_ID` INT(11) NULL DEFAULT NULL COMMENT 'Colaborador que apontou (cad_vend.CODIGO), SAX Web';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'apontamento_entrada' AND COLUMN_NAME = 'USUARIO_ID') THEN
        ALTER TABLE `apontamento_entrada` ADD COLUMN `USUARIO_ID` INT(11) NULL DEFAULT NULL COMMENT 'Colaborador que lancou a entrada (cad_vend.CODIGO), SAX Web';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'apontamento_parada' AND COLUMN_NAME = 'USUARIO_ID') THEN
        ALTER TABLE `apontamento_parada` ADD COLUMN `USUARIO_ID` INT(11) NULL DEFAULT NULL COMMENT 'Colaborador que pausou (cad_vend.CODIGO), SAX Web';
    END IF;

    -- 2. índices de vínculo
    IF NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'apontamento_entrada' AND INDEX_NAME = 'IDX_APONT_ENTRADA_OPERACAO') THEN
        ALTER TABLE `apontamento_entrada` ADD INDEX `IDX_APONT_ENTRADA_OPERACAO` (`LIG_ID_OPERACAO`);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'apontamento_parada' AND INDEX_NAME = 'IDX_APONT_PARADA_OPERACAO') THEN
        ALTER TABLE `apontamento_parada` ADD INDEX `IDX_APONT_PARADA_OPERACAO` (`LIG_ID_OPERACAO`);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'apontamento_detalhe' AND INDEX_NAME = 'IDX_APONT_DETALHE_OPERACAO') THEN
        ALTER TABLE `apontamento_detalhe` ADD INDEX `IDX_APONT_DETALHE_OPERACAO` (`LIG_ID_OPERACAO`);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'apontamento_detalhe' AND INDEX_NAME = 'IDX_APONT_DETALHE_ENTRADA') THEN
        ALTER TABLE `apontamento_detalhe` ADD INDEX `IDX_APONT_DETALHE_ENTRADA` (`COD_BARRAS_ENTRADA`);
    END IF;

    -- 3. apon_perda: operação, movimento de estoque da baixa, setor, usuário e momento
    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'apon_perda' AND COLUMN_NAME = 'OPERACAO_PRODUCAO_ID') THEN
        ALTER TABLE `apon_perda` ADD COLUMN `OPERACAO_PRODUCAO_ID` INT(11) NULL DEFAULT NULL COMMENT 'operacao_producao.ID onde a perda foi apontada';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'apon_perda' AND COLUMN_NAME = 'MVTO_ID') THEN
        ALTER TABLE `apon_perda` ADD COLUMN `MVTO_ID` INT(11) NULL DEFAULT NULL COMMENT 'mvto_produtos.CODIGO da baixa do componente perdido';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'apon_perda' AND COLUMN_NAME = 'SETOR') THEN
        ALTER TABLE `apon_perda` ADD COLUMN `SETOR` INT(11) NULL DEFAULT NULL COMMENT 'Setor de onde o componente foi baixado';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'apon_perda' AND COLUMN_NAME = 'USUARIO_ID') THEN
        ALTER TABLE `apon_perda` ADD COLUMN `USUARIO_ID` INT(11) NULL DEFAULT NULL COMMENT 'Colaborador que apontou (cad_vend.CODIGO)';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'apon_perda' AND COLUMN_NAME = 'DATA_HORA') THEN
        ALTER TABLE `apon_perda` ADD COLUMN `DATA_HORA` DATETIME NULL DEFAULT NULL COMMENT 'Momento do apontamento da perda';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'apon_perda' AND INDEX_NAME = 'IDX_APON_PERDA_OPERACAO') THEN
        ALTER TABLE `apon_perda` ADD INDEX `IDX_APON_PERDA_OPERACAO` (`OPERACAO_PRODUCAO_ID`);
    END IF;

    -- 4. apon_retalho criada antes por uma versão anterior deste script sem PRODUTO_RETALHO
    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'apon_retalho' AND COLUMN_NAME = 'PRODUTO_RETALHO') THEN
        ALTER TABLE `apon_retalho` ADD COLUMN `PRODUTO_RETALHO` INT(11) NULL DEFAULT NULL COMMENT 'Produto criado para o retalho (cad_prod.CODIGO)';
    END IF;
END$$
DELIMITER ;

CALL `tmp_ppcp_apontamento`();
DROP PROCEDURE IF EXISTS `tmp_ppcp_apontamento`;

-- ------------------------------------------------------------------ _financeiro

USE `${DB_PREFIX}_financeiro`;

DROP PROCEDURE IF EXISTS `tmp_ppcp_apontamento_fin`;

DELIMITER $$
CREATE PROCEDURE `tmp_ppcp_apontamento_fin`()
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ct_pagar' AND COLUMN_NAME = 'ID_APONTAMENTO')
       AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ct_pagar' AND COLUMN_NAME = 'ID_APONTAMENTO' AND SEQ_IN_INDEX = 1) THEN
        ALTER TABLE `ct_pagar` ADD INDEX `IDX_CT_PAGAR_ID_APONTAMENTO` (`ID_APONTAMENTO`);
    END IF;
END$$
DELIMITER ;

CALL `tmp_ppcp_apontamento_fin`();
DROP PROCEDURE IF EXISTS `tmp_ppcp_apontamento_fin`;
