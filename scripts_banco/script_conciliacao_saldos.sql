-- ==============================================================================
-- Conciliação bancária do SAX Web: aba "Saldos" (saldo do banco x saldo do sistema, dia a dia)
-- Banco: ${DB_PREFIX}_publico (cad_extratobanco_*)
-- Banco alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Documento: api/docs/conciliacao_bancaria/02_aba_saldos.md (decisões 2, 4, 5 e 10, aprovadas em 13/11/2026)
--
-- O que faz (pode ser executado mais de uma vez):
--   1. cad_extratobanco_saldo (nova): histórico dos saldos informados pelo banco — arquivo OFX (saldo contábil
--      LEDGERBAL e disponível AVAILBAL), Open Finance (saldo disponível lido depois de cada sincronização ou no
--      botão "Buscar saldo agora") e saldo informado à mão. É o ponto de partida do saldo do banco de cada dia,
--      que a API reconstrói somando as transações do extrato.
--   2. Copia para ela o saldo que já estava no cabeçalho dos extratos importados pelo SAX Web
--      (cad_extratobanco_tabela.SALDO_BANCO / DATA_SALDO, saldo contábil do OFX), sem repetir.
--   3. cad_extratobanco_linhas.SITUACAO_BANCO (coluna nova no fim): transação ainda pendente no banco
--      (Open Finance "PENDING"), que fica fora do saldo do banco e da sugestão até ser lançada.
--
-- Impacto no SAX desktop: nenhum. A tabela nova é só do SAX Web (o desktop não lê nem grava); a coluna nova em
-- cad_extratobanco_linhas fica no fim e é anulável (o desktop grava as linhas sem ela). Sem chave estrangeira
-- (o desktop grava 0 para "sem vínculo"): a conta é validada na API. Não altera saldos (ct_mvto.SALDO_*).
-- ==============================================================================

USE `${DB_PREFIX}_publico`;

-- 1. Histórico dos saldos informados pelo banco
CREATE TABLE IF NOT EXISTS `cad_extratobanco_saldo` (
    `CODIGO` INT(11) NOT NULL AUTO_INCREMENT,
    `CT_MOVTO_ID` INT(10) NOT NULL COMMENT 'Conta movimento (ct_mvto.CODIGO, banco financeiro); validada na API',
    `DATA` DATE NOT NULL COMMENT 'Dia a que o saldo se refere',
    `MOMENTO` DATETIME NULL DEFAULT NULL COMMENT 'Hora em que o banco informou o saldo (Open Finance: updateDateTime)',
    `TIPO` CHAR(1) NOT NULL DEFAULT 'C' COMMENT 'C = contábil (OFX LEDGERBAL); D = disponível (OFX AVAILBAL, Open Finance)',
    `ORIGEM` CHAR(1) NOT NULL COMMENT 'O = arquivo OFX; F = Open Finance; M = informado à mão',
    `SALDO` DECIMAL(18,2) NOT NULL,
    `MOVIMENTO_DIA` DECIMAL(18,2) NULL DEFAULT NULL COMMENT 'Open Finance: entradas menos saídas do próprio dia já no extrato quando o saldo foi lido (saldo do fim do dia anterior = SALDO - MOVIMENTO_DIA)',
    `PROXIMA_ATUALIZACAO` DATETIME NULL DEFAULT NULL COMMENT 'Open Finance: nextUpdate (o banco só atualiza o saldo a cada 6 horas)',
    `EXTRATO_ID` INT(10) NULL DEFAULT NULL COMMENT 'cad_extratobanco_tabela.CODIGO quando veio de arquivo',
    `USUARIO_ID` INT(10) NULL DEFAULT NULL COMMENT 'Quem importou, sincronizou ou digitou (cad_vend.CODIGO)',
    `OBSERVACAO` VARCHAR(200) NULL DEFAULT NULL COMMENT 'Saldo informado à mão: de onde veio o valor',
    `CRIADO_EM` DATETIME NULL DEFAULT NULL,
    PRIMARY KEY (`CODIGO`),
    UNIQUE KEY `uq_extrato_saldo_leitura` (`CT_MOVTO_ID`, `DATA`, `TIPO`, `ORIGEM`, `MOMENTO`),
    KEY `idx_extrato_saldo_conta_data` (`CT_MOVTO_ID`, `DATA`),
    KEY `idx_extrato_saldo_extrato` (`EXTRATO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Conciliação bancária do SAX Web: saldos informados pelo banco (OFX, Open Finance) ou à mão';

-- 2. Saldo que já estava nos extratos importados (saldo contábil do OFX), sem repetir
INSERT INTO `cad_extratobanco_saldo` (`CT_MOVTO_ID`, `DATA`, `MOMENTO`, `TIPO`, `ORIGEM`, `SALDO`, `EXTRATO_ID`, `USUARIO_ID`, `CRIADO_EM`)
SELECT t.`CT_MOVTO_ID`, t.`DATA_SALDO`, NULL, 'C', 'O', t.`SALDO_BANCO`, t.`CODIGO`, t.`USUARIO_ID`, NOW()
  FROM `cad_extratobanco_tabela` t
 WHERE t.`SALDO_BANCO` IS NOT NULL AND t.`DATA_SALDO` IS NOT NULL AND t.`CT_MOVTO_ID` > 0
   AND NOT EXISTS (SELECT 1 FROM `cad_extratobanco_saldo` s WHERE s.`EXTRATO_ID` = t.`CODIGO` AND s.`ORIGEM` = 'O' AND s.`TIPO` = 'C');

-- 3. Situação da transação no banco (Open Finance PENDING)
DROP PROCEDURE IF EXISTS `tmp_conciliacao_saldos_publico`;

DELIMITER $$
CREATE PROCEDURE `tmp_conciliacao_saldos_publico`()
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cad_extratobanco_linhas' AND COLUMN_NAME = 'SITUACAO_BANCO') THEN
        ALTER TABLE `cad_extratobanco_linhas`
          ADD COLUMN `SITUACAO_BANCO` CHAR(1) NULL DEFAULT NULL COMMENT 'P = pendente no banco (Open Finance PENDING): fora do saldo do banco e da sugestão; NULL = lançada';
    END IF;
END$$
DELIMITER ;

CALL `tmp_conciliacao_saldos_publico`();
DROP PROCEDURE IF EXISTS `tmp_conciliacao_saldos_publico`;
