-- ==============================================================================
-- Open Finance nas contas movimento
-- Tabela: ct_mvto (${DB_PREFIX}_financeiro)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- O model da API (models/financeiro/contas_movimento.js) e o serviço de extratos
-- (services/financeiro/open_finance_service.js) usam três colunas que não existiam:
--   OPEN_FINANCE      conta habilitada no Open Finance (TecnoSpeed): 0 = não, 1 = sim.
--                     Só passa a 1 depois que o conector devolve o openfinanceId
--                     (POST /contas_movimento/:id/confirmar_open_finance); a rotina de
--                     extratos lê só as contas com 1 e hash preenchido.
--   OPENFINANCE_HASH  accountHash devolvido pela TecnoSpeed ao cadastrar a conta
--                     (POST /account); usado para pedir os extratos.
--   OPENFINANCE_ID    openfinanceId da conexão concluída no conector.
-- Sem essas colunas, GET /contas_movimento respondia 500 (listagem de Contas Movimento
-- vazia e filtro de contas da Conciliação sem opções) e o POST falhava.
--
-- Impacto no SAX desktop: colunas novas no fim da tabela, anuláveis ou com valor
-- padrão — inclusões do desktop que nomeiam as colunas continuam funcionando e as
-- contas existentes ficam com OPEN_FINANCE = 0 (não habilitadas).
--
-- Pode ser executado mais de uma vez: cada coluna só é criada se ainda não existir.
-- ==============================================================================

USE `${DB_PREFIX}_financeiro`;

DROP PROCEDURE IF EXISTS `tmp_ct_mvto_open_finance`;

DELIMITER $$
CREATE PROCEDURE `tmp_ct_mvto_open_finance`()
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
                    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ct_mvto' AND COLUMN_NAME = 'OPEN_FINANCE') THEN
        ALTER TABLE `ct_mvto`
          ADD COLUMN `OPEN_FINANCE` TINYINT(1) NOT NULL DEFAULT 0
              COMMENT 'Conta habilitada no Open Finance: 0 = Não; 1 = Sim';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
                    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ct_mvto' AND COLUMN_NAME = 'OPENFINANCE_HASH') THEN
        ALTER TABLE `ct_mvto`
          ADD COLUMN `OPENFINANCE_HASH` VARCHAR(255) NULL DEFAULT NULL
              COMMENT 'accountHash da conta na TecnoSpeed (Open Finance)';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
                    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ct_mvto' AND COLUMN_NAME = 'OPENFINANCE_ID') THEN
        ALTER TABLE `ct_mvto`
          ADD COLUMN `OPENFINANCE_ID` VARCHAR(255) NULL DEFAULT NULL
              COMMENT 'openfinanceId da conexão concluída no conector (Open Finance)';
    END IF;
END$$
DELIMITER ;

CALL `tmp_ct_mvto_open_finance`();

DROP PROCEDURE IF EXISTS `tmp_ct_mvto_open_finance`;
