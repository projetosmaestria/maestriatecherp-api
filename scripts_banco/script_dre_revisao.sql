-- ==============================================================================
-- DRE Gerencial: revisão de 06/11/2026 (modelos, variáveis e DRE Gerencial do SAX Web)
-- Bancos: ${DB_PREFIX}_financeiro (tabelas do DRE) e ${DB_PREFIX}_principal (empresa_parametros)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Pré-requisito: script_dre_tabelas.sql (e script_separacao_caixa_parametros.sql para a seção 7)
--
-- Reexecutável: cada passo confere no information_schema se já foi feito.
--
--   1. dre_variavel.ORIGEM: 'C' calculada pelo sistema (cmv) ou 'D' digitada no DRE;
--   2. dre_modelo_bloco.BASE_PERCENTUAL: bloco usado como base do % (receita líquida);
--   3. dre_modelo_bloco_conta: a conta passa a ser guardada pelo código interno do plano (PLANO_ID =
--      ${DB_PREFIX}_principal.plano_financeiro.CODIGO) em vez do código contábil, que muda quando o plano é
--      reorganizado; contas que não existem mais no plano são removidas; chave única (BLOCO_ID, PLANO_ID);
--   4. dre_modelo_bloco_formula: remove a mesma referência repetida no bloco e cria a chave única
--      (BLOCO_ID, BLOCO_ORDEM);
--   5. remove as cópias em JSON CONTAS e FORMULA de dre_modelo_bloco (a API lê só as tabelas normalizadas);
--   6. dre_variavel_valor: valores das variáveis digitadas no DRE, por modelo, mês e empresa (0 = todas);
--   7. empresa_parametros.dre_regime_padrao: regime que o DRE Gerencial já traz marcado na empresa.
--
-- Impacto no SAX desktop: nenhum (tabelas e colunas só do SAX Web; empresa_parametros é só do SAX Web).
-- Faça backup antes:  CREATE TABLE bkp_<tabela>_AAAAMMDD AS SELECT * FROM <tabela>;
-- ==============================================================================

SET NAMES utf8;

-- 1. Origem da variável -----------------------------------------------------------------------------------------
USE `${DB_PREFIX}_financeiro`;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'dre_variavel' AND COLUMN_NAME = 'ORIGEM');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`dre_variavel` ADD COLUMN `ORIGEM` CHAR(1) NOT NULL DEFAULT ''D'' COMMENT ''C = calculada pelo sistema (ex.: cmv), D = digitada no DRE'' AFTER `IDENTIFICADOR`',
  'SELECT ''dre_variavel.ORIGEM já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
-- O CMV é calculado pela API
UPDATE `${DB_PREFIX}_financeiro`.`dre_variavel` SET `ORIGEM` = 'C' WHERE LOWER(TRIM(`IDENTIFICADOR`)) = 'cmv';

-- 2. Bloco base do percentual -----------------------------------------------------------------------------------
USE `${DB_PREFIX}_financeiro`;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'dre_modelo_bloco' AND COLUMN_NAME = 'BASE_PERCENTUAL');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`dre_modelo_bloco` ADD COLUMN `BASE_PERCENTUAL` CHAR(1) NOT NULL DEFAULT ''N'' COMMENT ''S = base do % do DRE (receita líquida)'' AFTER `DESTAQUE`',
  'SELECT ''dre_modelo_bloco.BASE_PERCENTUAL já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 3. Contas pelo código interno do plano ------------------------------------------------------------------------
USE `${DB_PREFIX}_financeiro`;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'dre_modelo_bloco_conta' AND COLUMN_NAME = 'PLANO_ID');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`dre_modelo_bloco_conta` ADD COLUMN `PLANO_ID` INT(11) NULL COMMENT ''${DB_PREFIX}_principal.plano_financeiro.CODIGO'' AFTER `BLOCO_ID`',
  'SELECT ''dre_modelo_bloco_conta.PLANO_ID já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Preenche pelo código contábil (enquanto a coluna antiga existir)
SET @tem_cod := (SELECT COUNT(*) FROM information_schema.COLUMNS
                  WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'dre_modelo_bloco_conta' AND COLUMN_NAME = 'COD_CONTABIL');
SET @sql := IF(@tem_cod = 1,
  'UPDATE `${DB_PREFIX}_financeiro`.`dre_modelo_bloco_conta` c SET c.`PLANO_ID` = (SELECT MIN(p.CODIGO) FROM `${DB_PREFIX}_principal`.`plano_financeiro` p WHERE TRIM(p.COD_CONTABIL) = TRIM(c.COD_CONTABIL)) WHERE c.`PLANO_ID` IS NULL OR c.`PLANO_ID` = 0',
  'SELECT ''contas já migradas'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Contas que não existem mais no plano (órfãs) e repetidas no mesmo bloco
SELECT COUNT(*) AS contas_orfas_removidas FROM `${DB_PREFIX}_financeiro`.`dre_modelo_bloco_conta` WHERE `PLANO_ID` IS NULL OR `PLANO_ID` = 0;
DELETE FROM `${DB_PREFIX}_financeiro`.`dre_modelo_bloco_conta` WHERE `PLANO_ID` IS NULL OR `PLANO_ID` = 0;
DELETE c FROM `${DB_PREFIX}_financeiro`.`dre_modelo_bloco_conta` c
  JOIN `${DB_PREFIX}_financeiro`.`dre_modelo_bloco_conta` d ON d.BLOCO_ID = c.BLOCO_ID AND d.PLANO_ID = c.PLANO_ID AND d.CODIGO < c.CODIGO;

-- A chave nova entra antes de tirar a antiga (a chave estrangeira de BLOCO_ID usa um desses índices)
ALTER TABLE `${DB_PREFIX}_financeiro`.`dre_modelo_bloco_conta` MODIFY `PLANO_ID` INT(11) NOT NULL COMMENT '${DB_PREFIX}_principal.plano_financeiro.CODIGO (outro banco: sem chave estrangeira, a API confere ao gravar)';
SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'dre_modelo_bloco_conta' AND INDEX_NAME = 'UNQ_DRE_BLOCO_PLANO') = 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`dre_modelo_bloco_conta` ADD UNIQUE KEY `UNQ_DRE_BLOCO_PLANO` (`BLOCO_ID`, `PLANO_ID`), ADD KEY `IDX_DRE_BLOCO_CONTA_PLANO` (`PLANO_ID`)',
  'SELECT ''UNQ_DRE_BLOCO_PLANO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'dre_modelo_bloco_conta' AND INDEX_NAME = 'UNQ_DRE_BLOCO_CONTA') > 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`dre_modelo_bloco_conta` DROP INDEX `UNQ_DRE_BLOCO_CONTA`', 'SELECT ''UNQ_DRE_BLOCO_CONTA já removida'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'dre_modelo_bloco_conta' AND INDEX_NAME = 'IDX_DRE_BLOCO_CONTA_COD') > 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`dre_modelo_bloco_conta` DROP INDEX `IDX_DRE_BLOCO_CONTA_COD`', 'SELECT ''IDX_DRE_BLOCO_CONTA_COD já removido'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @sql := IF(@tem_cod = 1,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`dre_modelo_bloco_conta` DROP COLUMN `COD_CONTABIL`', 'SELECT ''COD_CONTABIL já removida'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 4. Fórmula sem o mesmo bloco repetido -------------------------------------------------------------------------
USE `${DB_PREFIX}_financeiro`;
SELECT COUNT(*) AS referencias_repetidas_removidas FROM `${DB_PREFIX}_financeiro`.`dre_modelo_bloco_formula` f
  JOIN `${DB_PREFIX}_financeiro`.`dre_modelo_bloco_formula` d ON d.BLOCO_ID = f.BLOCO_ID AND d.BLOCO_ORDEM = f.BLOCO_ORDEM AND d.CODIGO < f.CODIGO;
DELETE f FROM `${DB_PREFIX}_financeiro`.`dre_modelo_bloco_formula` f
  JOIN `${DB_PREFIX}_financeiro`.`dre_modelo_bloco_formula` d ON d.BLOCO_ID = f.BLOCO_ID AND d.BLOCO_ORDEM = f.BLOCO_ORDEM AND d.CODIGO < f.CODIGO;
SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'dre_modelo_bloco_formula' AND INDEX_NAME = 'UNQ_DRE_FORMULA_BLOCO_ORDEM') = 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`dre_modelo_bloco_formula` ADD UNIQUE KEY `UNQ_DRE_FORMULA_BLOCO_ORDEM` (`BLOCO_ID`, `BLOCO_ORDEM`)',
  'SELECT ''UNQ_DRE_FORMULA_BLOCO_ORDEM já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 5. Sem as cópias em JSON --------------------------------------------------------------------------------------
USE `${DB_PREFIX}_financeiro`;
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'dre_modelo_bloco' AND COLUMN_NAME = 'CONTAS') > 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`dre_modelo_bloco` DROP COLUMN `CONTAS`', 'SELECT ''CONTAS já removida'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'dre_modelo_bloco' AND COLUMN_NAME = 'FORMULA') > 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`dre_modelo_bloco` DROP COLUMN `FORMULA`', 'SELECT ''FORMULA já removida'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 6. Valores das variáveis digitadas ----------------------------------------------------------------------------
USE `${DB_PREFIX}_financeiro`;
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_financeiro`.`dre_variavel_valor` (
  `CODIGO` INT(11) NOT NULL AUTO_INCREMENT,
  `DRE_MODELO_ID` INT(11) NOT NULL,
  `VARIAVEL_ID` INT(11) NOT NULL,
  `COMPETENCIA` CHAR(7) NOT NULL COMMENT 'AAAA-MM',
  `FILIAL` INT(11) NOT NULL DEFAULT 0 COMMENT 'Empresa do DRE; 0 = todas as empresas liberadas',
  `VALOR` DECIMAL(15,2) NOT NULL DEFAULT 0,
  `USUARIO_ID` INT(11) NOT NULL DEFAULT 0,
  `DATA_ALTERACAO` DATETIME NOT NULL,
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `UNQ_DRE_VALOR` (`DRE_MODELO_ID`, `VARIAVEL_ID`, `COMPETENCIA`, `FILIAL`),
  KEY `IDX_DRE_VALOR_VARIAVEL` (`VARIAVEL_ID`),
  CONSTRAINT `FK_DRE_VALOR_MODELO` FOREIGN KEY (`DRE_MODELO_ID`) REFERENCES `dre_modelo` (`CODIGO`) ON DELETE CASCADE,
  CONSTRAINT `FK_DRE_VALOR_VARIAVEL` FOREIGN KEY (`VARIAVEL_ID`) REFERENCES `dre_variavel` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SAX Web: valores das variáveis digitadas no DRE Gerencial';

-- 7. Regime padrão do DRE na empresa (Empresas > Parâmetros da empresa) -----------------------------------------
USE `${DB_PREFIX}_principal`;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'dre_regime_padrao');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `dre_regime_padrao` VARCHAR(12) NOT NULL DEFAULT ''competencia'' COMMENT ''DRE Gerencial: regime marcado ao abrir (competencia, pagamento ou vencimento)''',
  'SELECT ''dre_regime_padrao já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
