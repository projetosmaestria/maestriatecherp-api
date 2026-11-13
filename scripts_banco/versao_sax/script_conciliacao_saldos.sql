/*** SAX WEB: script_conciliacao_saldos.sql ***/

/***CRIANDO TABELA CAD_EXTRATOBANCO_SALDO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_publico`.`cad_extratobanco_saldo` (
  `CODIGO` INT(11) NOT NULL AUTO_INCREMENT,
  `CT_MOVTO_ID` INT(10) NOT NULL COMMENT 'Conta movimento (ct_mvto.CODIGO, banco financeiro), validada na API',
  `DATA` DATE NOT NULL COMMENT 'Dia a que o saldo se refere',
  `MOMENTO` DATETIME NULL DEFAULT NULL COMMENT 'Hora em que o banco informou o saldo (Open Finance: updateDateTime)',
  `TIPO` CHAR(1) NOT NULL DEFAULT 'C' COMMENT 'C = contabil (OFX LEDGERBAL), D = disponivel (OFX AVAILBAL, Open Finance)',
  `ORIGEM` CHAR(1) NOT NULL COMMENT 'O = arquivo OFX, F = Open Finance, M = informado a mao',
  `SALDO` DECIMAL(18,2) NOT NULL,
  `MOVIMENTO_DIA` DECIMAL(18,2) NULL DEFAULT NULL COMMENT 'Open Finance: entradas menos saidas do proprio dia ja no extrato quando o saldo foi lido',
  `PROXIMA_ATUALIZACAO` DATETIME NULL DEFAULT NULL COMMENT 'Open Finance: nextUpdate (o banco so atualiza o saldo a cada 6 horas)',
  `EXTRATO_ID` INT(10) NULL DEFAULT NULL COMMENT 'cad_extratobanco_tabela.CODIGO quando veio de arquivo',
  `USUARIO_ID` INT(10) NULL DEFAULT NULL COMMENT 'Quem importou, sincronizou ou digitou (cad_vend.CODIGO)',
  `OBSERVACAO` VARCHAR(200) NULL DEFAULT NULL COMMENT 'Saldo informado a mao: de onde veio o valor',
  `CRIADO_EM` DATETIME NULL DEFAULT NULL,
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `uq_extrato_saldo_leitura` (`CT_MOVTO_ID`, `DATA`, `TIPO`, `ORIGEM`, `MOMENTO`),
  KEY `idx_extrato_saldo_conta_data` (`CT_MOVTO_ID`, `DATA`),
  KEY `idx_extrato_saldo_extrato` (`EXTRATO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Conciliacao bancaria do SAX Web: saldos informados pelo banco (OFX, Open Finance) ou a mao';

/***COPIANDO O SALDO DOS EXTRATOS JA IMPORTADOS PARA CAD_EXTRATOBANCO_SALDO***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_publico`.`cad_extratobanco_saldo` (`CT_MOVTO_ID`, `DATA`, `MOMENTO`, `TIPO`, `ORIGEM`, `SALDO`, `EXTRATO_ID`, `USUARIO_ID`, `CRIADO_EM`)
SELECT t.`CT_MOVTO_ID`, t.`DATA_SALDO`, NULL, 'C', 'O', t.`SALDO_BANCO`, t.`CODIGO`, t.`USUARIO_ID`, NOW()
  FROM `banco_publico`.`cad_extratobanco_tabela` t
 WHERE t.`SALDO_BANCO` IS NOT NULL AND t.`DATA_SALDO` IS NOT NULL AND t.`CT_MOVTO_ID` > 0
   AND NOT EXISTS (SELECT 1 FROM `banco_publico`.`cad_extratobanco_saldo` s WHERE s.`EXTRATO_ID` = t.`CODIGO` AND s.`ORIGEM` = 'O' AND s.`TIPO` = 'C');

/***ADICIONANDO CAMPO SITUACAO_BANCO EM CAD_EXTRATOBANCO_LINHAS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`cad_extratobanco_linhas` ADD COLUMN `SITUACAO_BANCO` CHAR(1) NULL DEFAULT NULL COMMENT 'P = pendente no banco (Open Finance PENDING): fora do saldo do banco e da sugestao, NULL = lancada';
