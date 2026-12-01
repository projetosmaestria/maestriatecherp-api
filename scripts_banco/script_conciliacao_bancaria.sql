-- ==============================================================================
-- Conciliação bancária do SAX Web (extrato OFX / Open Finance + lançamentos)
-- Bancos: ${DB_PREFIX}_publico (cad_extratobanco_*) e ${DB_PREFIX}_financeiro (ct_mvto)
-- Banco alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- O que faz (pode ser executado mais de uma vez):
--   1. cad_extratobanco_linhas: colunas novas NO FIM da tabela para trabalhar por conta e período
--      (CT_MOVTO_ID, CHAVE_BANCO = FITID/id do provedor), a sugestão gravada pelo servidor, "ignorar" com
--      motivo e quem conciliou; unicidade por conta + identificador do banco (reimportar o mesmo período não
--      duplica; dois Pix iguais com FITIDs diferentes continuam sendo duas linhas) e índices de conta/data e
--      do lançamento vinculado. As linhas existentes recebem a conta do cabeçalho e o FITID (só a primeira de
--      cada FITID repetido na conta, as demais ficam sem chave e continuam visíveis).
--   2. cad_extratobanco_tabela: origem (OFX / Open Finance), saldo informado pelo banco, usuário e índice da conta.
--   3. cad_extratobanco_tipo: os 4 tipos do desktop (Tarifa, Fornecedor, Cliente, Banco) quando a tabela está vazia.
--   4. cad_extratobanco_desvinculados: formaliza a tabela que a API criava sozinha (pares linha × título que o
--      usuário desfez e não devem voltar a ser sugeridos).
--   5. ct_mvto: controle da sincronização do Open Finance por conta (até que data já foi lida, última execução,
--      situação, mensagem, consentimento e usuário avisado no sino).
--
-- Impacto no SAX desktop: só colunas novas no fim das tabelas (anuláveis ou com padrão) e índices. O desktop
-- grava as linhas do extrato sem essas colunas (ficam nulas, e NULL não conflita na unicidade). Nenhuma chave
-- estrangeira (o desktop grava 0 para "sem vínculo"). Não altera saldos (ct_mvto.SALDO_*).
-- ==============================================================================

-- ---------- 1, 2, 3, 4: banco público ----------
USE `${DB_PREFIX}_publico`;

DROP PROCEDURE IF EXISTS `tmp_conciliacao_bancaria_publico`;

DELIMITER $$
CREATE PROCEDURE `tmp_conciliacao_bancaria_publico`()
BEGIN
    -- 1. Linhas do extrato
    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cad_extratobanco_linhas' AND COLUMN_NAME = 'CT_MOVTO_ID') THEN
        ALTER TABLE `cad_extratobanco_linhas`
          ADD COLUMN `CT_MOVTO_ID` INT(10) NULL DEFAULT NULL COMMENT 'Conta movimento da linha (ct_mvto.CODIGO), copiada do cabeçalho',
          ADD COLUMN `CHAVE_BANCO` VARCHAR(120) NULL DEFAULT NULL COMMENT 'Identificador da transação no banco (FITID do OFX ou id do Open Finance); único por conta',
          ADD COLUMN `ORIGEM_EXTRATO` CHAR(1) NULL DEFAULT NULL COMMENT 'O = arquivo OFX; F = Open Finance',
          ADD COLUMN `SUGESTAO_TIPO` CHAR(1) NULL DEFAULT NULL COMMENT 'Sugestão do SAX Web: L = lançamento da conta; T = título; R = regra de texto',
          ADD COLUMN `SUGESTAO_ID` INT(10) NULL DEFAULT NULL COMMENT 'mv_conta.CODIGO, ct_receb/ct_pagar.CODIGO ou cad_extratobanco_texto.CODIGO',
          ADD COLUMN `SUGESTAO_PAGAR_RECEB` CHAR(1) NULL DEFAULT NULL COMMENT 'Título sugerido: R = a receber; P = a pagar',
          ADD COLUMN `SUGESTAO_NIVEL` CHAR(1) NULL DEFAULT NULL COMMENT 'S = sugerida (valor exato e até 3 dias); V = revisar (até 10%)',
          ADD COLUMN `SUGESTAO_DIFERENCA` DECIMAL(18,2) NULL DEFAULT NULL COMMENT 'Valor do banco menos o valor sugerido',
          ADD COLUMN `SUGESTAO_MOTIVO` VARCHAR(200) NULL DEFAULT NULL COMMENT 'Por que foi sugerido (texto para a tela)',
          ADD COLUMN `SUGESTAO_MANUAL` CHAR(1) NOT NULL DEFAULT 'N' COMMENT 'S = escolhida pelo usuário (o recálculo não troca)',
          ADD COLUMN `IGNORADA` CHAR(1) NOT NULL DEFAULT 'N' COMMENT 'S = linha ignorada na conciliação (com motivo)',
          ADD COLUMN `IGNORADA_MOTIVO` VARCHAR(200) NULL DEFAULT NULL,
          ADD COLUMN `IGNORADA_USUARIO` INT(10) NULL DEFAULT NULL COMMENT 'cad_vend.CODIGO',
          ADD COLUMN `IGNORADA_EM` DATETIME NULL DEFAULT NULL,
          ADD COLUMN `CONCILIACAO_ACAO` CHAR(1) NULL DEFAULT NULL COMMENT 'Como foi conciliada no SAX Web: L lançamento existente; T baixa de título; N título novo; D lançamento direto (regra); P conta a pagar da regra; X transferência',
          ADD COLUMN `CONCILIACAO_USUARIO` INT(10) NULL DEFAULT NULL COMMENT 'cad_vend.CODIGO',
          ADD COLUMN `CONCILIACAO_EM` DATETIME NULL DEFAULT NULL;
    END IF;

    -- Conta das linhas existentes (pelo cabeçalho)
    UPDATE `cad_extratobanco_linhas` l
      JOIN `cad_extratobanco_tabela` t ON t.CODIGO = l.CAD_EXTRATOBANCO_ID
       SET l.CT_MOVTO_ID = t.CT_MOVTO_ID
     WHERE l.CT_MOVTO_ID IS NULL AND t.CT_MOVTO_ID > 0;

    -- FITID das linhas existentes: só a primeira linha de cada FITID na conta (as repetidas ficam sem chave)
    UPDATE `cad_extratobanco_linhas` l
      JOIN (SELECT MIN(x.CODIGO) AS CODIGO FROM `cad_extratobanco_linhas` x
             WHERE x.CT_MOVTO_ID > 0 AND IFNULL(TRIM(x.ID_REGISTRO), '') <> ''
             GROUP BY x.CT_MOVTO_ID, TRIM(x.ID_REGISTRO)) p ON p.CODIGO = l.CODIGO
       SET l.CHAVE_BANCO = LEFT(TRIM(l.ID_REGISTRO), 120)
     WHERE l.CHAVE_BANCO IS NULL
       AND NOT EXISTS (SELECT 1 FROM (SELECT CT_MOVTO_ID, CHAVE_BANCO FROM `cad_extratobanco_linhas` WHERE CHAVE_BANCO IS NOT NULL) j
                        WHERE j.CT_MOVTO_ID = l.CT_MOVTO_ID AND j.CHAVE_BANCO = LEFT(TRIM(l.ID_REGISTRO), 120));

    IF NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cad_extratobanco_linhas' AND INDEX_NAME = 'uq_extrato_conta_chave') THEN
        ALTER TABLE `cad_extratobanco_linhas` ADD UNIQUE KEY `uq_extrato_conta_chave` (`CT_MOVTO_ID`, `CHAVE_BANCO`);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cad_extratobanco_linhas' AND INDEX_NAME = 'idx_extrato_conta_data') THEN
        ALTER TABLE `cad_extratobanco_linhas` ADD KEY `idx_extrato_conta_data` (`CT_MOVTO_ID`, `DATA`);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cad_extratobanco_linhas' AND INDEX_NAME = 'idx_extrato_mv_conta') THEN
        ALTER TABLE `cad_extratobanco_linhas` ADD KEY `idx_extrato_mv_conta` (`MV_CONTA_ID`(20));
    END IF;

    -- 2. Cabeçalho do extrato (arquivo importado ou sincronização)
    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cad_extratobanco_tabela' AND COLUMN_NAME = 'ORIGEM') THEN
        ALTER TABLE `cad_extratobanco_tabela`
          ADD COLUMN `ORIGEM` CHAR(1) NULL DEFAULT NULL COMMENT 'O = arquivo OFX; F = Open Finance (SAX Web)',
          ADD COLUMN `SALDO_BANCO` DECIMAL(18,2) NULL DEFAULT NULL COMMENT 'Saldo informado pelo banco no arquivo (LEDGERBAL)',
          ADD COLUMN `DATA_SALDO` DATE NULL DEFAULT NULL COMMENT 'Data do saldo informado pelo banco',
          ADD COLUMN `USUARIO_ID` INT(10) NULL DEFAULT NULL COMMENT 'Quem importou (cad_vend.CODIGO)';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cad_extratobanco_tabela' AND INDEX_NAME = 'idx_extrato_tabela_conta') THEN
        ALTER TABLE `cad_extratobanco_tabela` ADD KEY `idx_extrato_tabela_conta` (`CT_MOVTO_ID`);
    END IF;
END$$
DELIMITER ;

CALL `tmp_conciliacao_bancaria_publico`();
DROP PROCEDURE IF EXISTS `tmp_conciliacao_bancaria_publico`;

-- 3. Tipos de texto do extrato (os mesmos do desktop), só se a tabela estiver vazia
INSERT INTO `cad_extratobanco_tipo` (`DESCRICAO`, `TIPO_TEXTO`)
SELECT x.d, x.t FROM (SELECT 'Tarifa' d, 'T' t, 1 o UNION ALL SELECT 'Fornecedor', 'F', 2 UNION ALL SELECT 'Cliente', 'C', 3 UNION ALL SELECT 'Banco', 'B', 4) x
 WHERE NOT EXISTS (SELECT 1 FROM `cad_extratobanco_tipo`)
 ORDER BY x.o;

-- 4. Pares linha × título desfeitos pelo usuário (antes criada pela própria API)
CREATE TABLE IF NOT EXISTS `cad_extratobanco_desvinculados` (
    `CODIGO` INT(11) NOT NULL AUTO_INCREMENT,
    `CAD_EXTRATOBANCO_ID` INT(11) NULL DEFAULT NULL,
    `LINHA_ID` INT(11) NULL DEFAULT NULL,
    `ID_REGISTRO` VARCHAR(100) NULL DEFAULT NULL,
    `TITULO_ID` INT(11) NOT NULL,
    `TIPO_TITULO` VARCHAR(20) NOT NULL,
    `DATA_DESVINCULO` DATETIME NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`CODIGO`),
    KEY `idx_linha_titulo` (`LINHA_ID`, `TITULO_ID`, `TIPO_TITULO`),
    KEY `idx_fitid_titulo` (`ID_REGISTRO`, `TITULO_ID`, `TIPO_TITULO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Conciliação bancária do SAX Web: pares linha do extrato x título que não devem voltar a ser sugeridos';

-- ---------- 5: banco financeiro ----------
USE `${DB_PREFIX}_financeiro`;

DROP PROCEDURE IF EXISTS `tmp_conciliacao_bancaria_financeiro`;

DELIMITER $$
CREATE PROCEDURE `tmp_conciliacao_bancaria_financeiro`()
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ct_mvto' AND COLUMN_NAME = 'OPENFINANCE_SINCRONIZADO_ATE') THEN
        ALTER TABLE `ct_mvto`
          ADD COLUMN `OPENFINANCE_SINCRONIZADO_ATE` DATE NULL DEFAULT NULL COMMENT 'Open Finance: extrato já lido até esta data (a próxima sincronização retoma daqui)',
          ADD COLUMN `OPENFINANCE_ULTIMA_SINC` DATETIME NULL DEFAULT NULL COMMENT 'Open Finance: última sincronização',
          ADD COLUMN `OPENFINANCE_SITUACAO` CHAR(1) NULL DEFAULT NULL COMMENT 'Open Finance: O = ok; P = em andamento; E = erro',
          ADD COLUMN `OPENFINANCE_MENSAGEM` VARCHAR(255) NULL DEFAULT NULL COMMENT 'Open Finance: resultado da última sincronização',
          ADD COLUMN `OPENFINANCE_CONSENTIMENTO_ATE` DATE NULL DEFAULT NULL COMMENT 'Open Finance: validade do consentimento informada pelo provedor',
          ADD COLUMN `OPENFINANCE_USUARIO_ID` INT(10) NULL DEFAULT NULL COMMENT 'Open Finance: usuário avisado no sino (quem sincronizou por último)';
    END IF;
END$$
DELIMITER ;

CALL `tmp_conciliacao_bancaria_financeiro`();
DROP PROCEDURE IF EXISTS `tmp_conciliacao_bancaria_financeiro`;
