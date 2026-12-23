-- Conta de energia no SPED Fiscal (etapa 4c, entrega 4; docs/sped_fiscal/bloco_1.md).
-- Sem chamado: Refatoracao: migracao do Gerar SPED Fiscal para o SAX Web
-- Pode ser executado mais de uma vez. Nao altera nada usado pelo SAX desktop.
--   principal.empresa_parametros
--     sped_energia_classe   classe de consumo das contas de energia e gas da empresa (C500, COD_CONS)
--     sped_energia_ligacao  tipo de ligacao da energia da empresa (C500, TP_LIGACAO)

USE `${DB_PREFIX}_principal`;

-- ADICIONANDO CAMPO SPED_ENERGIA_CLASSE EM EMPRESA_PARAMETROS
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'sped_energia_classe');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `sped_energia_classe` ENUM(''NAO_INFORMAR'',''COMERCIAL'',''CONSUMO_PROPRIO'',''ILUMINACAO_PUBLICA'',''INDUSTRIAL'',''PODER_PUBLICO'',''RESIDENCIAL'',''RURAL'',''SERVICO_PUBLICO'') NOT NULL DEFAULT ''NAO_INFORMAR'' COMMENT ''SPED Fiscal: classe de consumo das contas de energia e gas (C500)''',
  'SELECT ''sped_energia_classe: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- ADICIONANDO CAMPO SPED_ENERGIA_LIGACAO EM EMPRESA_PARAMETROS
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'sped_energia_ligacao');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `sped_energia_ligacao` ENUM(''NAO_INFORMAR'',''MONOFASICO'',''BIFASICO'',''TRIFASICO'') NOT NULL DEFAULT ''NAO_INFORMAR'' COMMENT ''SPED Fiscal: tipo de ligacao da energia (C500)''',
  'SELECT ''sped_energia_ligacao: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
