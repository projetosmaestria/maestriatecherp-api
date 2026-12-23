-- Regras por estado do SPED Fiscal, com o TTD 478 de Santa Catarina (etapa 4d, entrega 5; docs/sped_fiscal/regras_uf.md).
-- Sem chamado: Refatoracao: migracao do Gerar SPED Fiscal para o SAX Web
-- Pode ser executado mais de uma vez. Nao altera nada usado pelo SAX desktop.
--   principal.sped_regra_uf      tabela nova: codigo de ajuste, CFOP, aliquota, carga efetiva e vigencia
--   principal.empresa_parametros sped_ttd_478 (padrao N): a empresa usa o TTD 478

USE `${DB_PREFIX}_principal`;

-- CRIANDO TABELA SPED_REGRA_UF
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`sped_regra_uf` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `UF` CHAR(2) NOT NULL,
  `REGRA` VARCHAR(30) NOT NULL COMMENT 'Regime ou beneficio que usa a linha (ex.: SC_TTD_478)',
  `OPERACAO` ENUM('VENDA','DEVOLUCAO') NOT NULL,
  `CFOP` CHAR(4) NOT NULL COMMENT 'Sem ponto',
  `ALIQUOTA` DECIMAL(5,2) NOT NULL COMMENT 'Aliquota do ICMS da nota',
  `CARGA_EFETIVA` DECIMAL(5,2) NOT NULL COMMENT 'Percentual da base que sobra a pagar depois do credito presumido',
  `CODIGO` CHAR(10) NOT NULL COMMENT 'Codigo do ajuste da tabela 5.3 (C197)',
  `VALOR` ENUM('ICMS_NOTA','CREDITO_PRESUMIDO','ICMS_EFETIVO') NOT NULL COMMENT 'ICMS_EFETIVO = ICMS da nota menos o credito presumido',
  `COMPLEMENTO` VARCHAR(60) NOT NULL DEFAULT '' COMMENT 'DESCR_COMPL_AJ, em SC o codigo do beneficio (tabela 5.2)',
  `VIGENCIA_INICIO` DATE NOT NULL,
  `VIGENCIA_FIM` DATE DEFAULT NULL COMMENT 'Nulo = em vigor',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_SPED_REGRA_UF` (`UF`, `REGRA`, `OPERACAO`, `CFOP`, `ALIQUOTA`, `CODIGO`, `VIGENCIA_INICIO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SPED Fiscal: ajustes por documento (C197) de cada estado';

-- REGRAS DO TTD 478 (SC): carga efetiva de 1% na aliquota de 4% e de 2% nas de 7% e 12%
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`sped_regra_uf` (`UF`, `REGRA`, `OPERACAO`, `CFOP`, `ALIQUOTA`, `CARGA_EFETIVA`, `CODIGO`, `VALOR`, `COMPLEMENTO`, `VIGENCIA_INICIO`) VALUES
  ('SC', 'SC_TTD_478', 'VENDA', '6108', 4.00, 1.00, 'SC10000066', 'CREDITO_PRESUMIDO', 'SC850048', '2020-01-01'),
  ('SC', 'SC_TTD_478', 'VENDA', '6108', 4.00, 1.00, 'SC24000001', 'ICMS_NOTA', '', '2020-01-01'),
  ('SC', 'SC_TTD_478', 'VENDA', '6108', 4.00, 1.00, 'SC54000001', 'CREDITO_PRESUMIDO', '', '2020-01-01'),
  ('SC', 'SC_TTD_478', 'VENDA', '6108', 7.00, 2.00, 'SC10000066', 'CREDITO_PRESUMIDO', 'SC850048', '2020-01-01'),
  ('SC', 'SC_TTD_478', 'VENDA', '6108', 7.00, 2.00, 'SC24000001', 'ICMS_NOTA', '', '2020-01-01'),
  ('SC', 'SC_TTD_478', 'VENDA', '6108', 7.00, 2.00, 'SC54000001', 'CREDITO_PRESUMIDO', '', '2020-01-01'),
  ('SC', 'SC_TTD_478', 'VENDA', '6108', 12.00, 2.00, 'SC10000066', 'CREDITO_PRESUMIDO', 'SC850048', '2020-01-01'),
  ('SC', 'SC_TTD_478', 'VENDA', '6108', 12.00, 2.00, 'SC24000001', 'ICMS_NOTA', '', '2020-01-01'),
  ('SC', 'SC_TTD_478', 'VENDA', '6108', 12.00, 2.00, 'SC54000001', 'CREDITO_PRESUMIDO', '', '2020-01-01'),
  ('SC', 'SC_TTD_478', 'DEVOLUCAO', '2202', 4.00, 1.00, 'SC50000002', 'CREDITO_PRESUMIDO', 'SC850048', '2020-06-01'),
  ('SC', 'SC_TTD_478', 'DEVOLUCAO', '2202', 4.00, 1.00, 'SC54000002', 'ICMS_EFETIVO', '', '2020-06-01'),
  ('SC', 'SC_TTD_478', 'DEVOLUCAO', '2202', 7.00, 2.00, 'SC50000002', 'CREDITO_PRESUMIDO', 'SC850048', '2020-06-01'),
  ('SC', 'SC_TTD_478', 'DEVOLUCAO', '2202', 7.00, 2.00, 'SC54000002', 'ICMS_EFETIVO', '', '2020-06-01'),
  ('SC', 'SC_TTD_478', 'DEVOLUCAO', '2202', 12.00, 2.00, 'SC50000002', 'CREDITO_PRESUMIDO', 'SC850048', '2020-06-01'),
  ('SC', 'SC_TTD_478', 'DEVOLUCAO', '2202', 12.00, 2.00, 'SC54000002', 'ICMS_EFETIVO', '', '2020-06-01');

-- ADICIONANDO CAMPO SPED_TTD_478 EM EMPRESA_PARAMETROS
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'sped_ttd_478');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `sped_ttd_478` ENUM(''N'',''S'') NOT NULL DEFAULT ''N'' COMMENT ''SPED Fiscal: empresa de SC com o TTD 478''',
  'SELECT ''sped_ttd_478: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
