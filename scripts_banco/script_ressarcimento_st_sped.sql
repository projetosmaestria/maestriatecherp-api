-- Ressarcimento de ICMS ST no SPED Fiscal (etapa 4b, entrega 3; docs/sped_fiscal/ressarcimento_st.md).
-- Rodar depois do script_ressarcimento_st.sql. Pode ser executado mais de uma vez. Nao altera nada usado pelo SAX desktop.
--   principal.empresa_parametros
--     sped_ajuste_ressarc_st  codigo do ajuste (E111) com que o ressarcimento do PR e de SC entra na apuracao do ICMS

USE `${DB_PREFIX}_principal`;

-- ADICIONANDO CAMPO SPED_AJUSTE_RESSARC_ST EM EMPRESA_PARAMETROS
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'sped_ajuste_ressarc_st');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `sped_ajuste_ressarc_st` CHAR(8) NOT NULL DEFAULT '''' COMMENT ''SPED Fiscal: codigo do ajuste (E111) do ressarcimento de ICMS ST no PR e em SC, vazio = sem parametro''',
  'SELECT ''sped_ajuste_ressarc_st: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
