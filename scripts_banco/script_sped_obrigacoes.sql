-- ==============================================================================
-- SPED Fiscal (EFD ICMS/IPI): parametros das obrigacoes e do inventario por empresa (etapa 2, parte 2c; 12/12/2026)
-- Sem chamado: Refatoracao: migracao do Gerar SPED Fiscal para o SAX Web
-- Banco Alvo: MySQL 5.6+ - substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
--   empresa_parametros (principal, tabela so do SAX Web; criada por script_separacao_caixa_parametros.sql)
--     sped_dia_venc_icms     dia do vencimento do ICMS proprio no mes seguinte (E116, 1926)
--     sped_dia_venc_st       dia do vencimento do ICMS ST (E250)
--     sped_dia_venc_difal    dia do vencimento do DIFAL e do FCP (E316)
--     sped_cod_or_e116       codigo da obrigacao do ICMS proprio (tabela 5.4; padrao 000)
--     sped_conta_inventario  conta do plano contabil (codigo reduzido) informada no H010 e no 0500
--   Os codigos de receita (empresas.SPED_E116, SPED_E250, SPED_E316_DIFAL, SPED_E316_FCP, SPED_REG1926) e o perfil
--   (SPED_PERFIL_EMPRESA) ja existem em empresas e nao mudam.
--
-- Impacto no SAX desktop: nenhum (colunas novas so na tabela do SAX Web). Reexecutavel.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'sped_dia_venc_icms');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `sped_dia_venc_icms` TINYINT(2) NOT NULL DEFAULT 0 COMMENT ''SPED Fiscal: dia do mes seguinte em que vence o ICMS proprio (E116 e 1926); 0 = sem parametro''',
  'SELECT ''sped_dia_venc_icms ja existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'sped_dia_venc_st');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `sped_dia_venc_st` TINYINT(2) NOT NULL DEFAULT 0 COMMENT ''SPED Fiscal: dia do mes seguinte em que vence o ICMS ST (E250); 0 = sem parametro''',
  'SELECT ''sped_dia_venc_st ja existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'sped_dia_venc_difal');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `sped_dia_venc_difal` TINYINT(2) NOT NULL DEFAULT 0 COMMENT ''SPED Fiscal: dia do mes seguinte em que vencem o DIFAL e o FCP (E316); 0 = sem parametro''',
  'SELECT ''sped_dia_venc_difal ja existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'sped_cod_or_e116');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `sped_cod_or_e116` CHAR(3) NOT NULL DEFAULT ''000'' COMMENT ''SPED Fiscal: codigo da obrigacao (tabela 5.4) do ICMS proprio no E116''',
  'SELECT ''sped_cod_or_e116 ja existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'sped_conta_inventario');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `sped_conta_inventario` INT(11) NOT NULL DEFAULT 0 COMMENT ''SPED Fiscal: conta do plano contabil (codigo reduzido) do inventario no H010/0500; 0 = sem conta''',
  'SELECT ''sped_conta_inventario ja existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
