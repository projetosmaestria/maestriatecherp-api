-- ==============================================================================
-- Ressarcimento de ICMS ST do Parana conforme o ADRC-ST (entrega 1; 22/12/2026)
-- Sem chamado: Refatoracao: Ressarcimento de ICMS ST no SAX Web
-- Banco Alvo: MySQL 5.6+ - substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Regras e decisoes: docs/sped_fiscal/adrc_st.md
--
--   ressarcimento_st_entrada   quantidade devolvida, item e CST do XML, guia de recolhimento e a origem VALOR_COMPRA
--   ressarcimento_st_item      quantidade devolvida, ICMS destacado e a situacao SEM_ICMS_DESTACADO
--   ressarcimento_st_arquivo   arquivos ADRC-ST gerados, com recibo e protocolo (usada a partir da entrega 2)
--   Os meses abertos do PR ficam marcados para apurar de novo, porque a regra de calculo mudou.
--
-- Rodar depois de script_ressarcimento_st.sql. Pode ser executado mais de uma vez.
-- Impacto no SAX desktop: nenhum (tabelas so do SAX Web).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- Antes da coluna nova: so na primeira execucao
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'ressarcimento_st_item' AND COLUMN_NAME = 'ICMS_DESTACADO');
SET @sql := IF(@existe = 0,
  'UPDATE `${DB_PREFIX}_principal`.`ressarcimento_st_apuracao` SET `DESATUALIZADA` = ''S'' WHERE `UF` = ''PR'' AND `SITUACAO` = ''ABERTA''',
  'SELECT ''meses do PR: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'ressarcimento_st_entrada' AND COLUMN_NAME = 'QUANTIDADE_DEVOLVIDA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`ressarcimento_st_entrada` ADD COLUMN `QUANTIDADE_DEVOLVIDA` DECIMAL(19,7) NOT NULL DEFAULT 0 COMMENT ''PR: devolvida ao fornecedor no mes da compra, na unidade base'' AFTER `QUANTIDADE`',
  'SELECT ''ressarcimento_st_entrada.QUANTIDADE_DEVOLVIDA: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'ressarcimento_st_entrada' AND COLUMN_NAME = 'NUMERO_ITEM_XML');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`ressarcimento_st_entrada` ADD COLUMN `NUMERO_ITEM_XML` INT(11) DEFAULT NULL COMMENT ''Numero do item no XML da compra (nItem)'' AFTER `ITEM`',
  'SELECT ''ressarcimento_st_entrada.NUMERO_ITEM_XML: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'ressarcimento_st_entrada' AND COLUMN_NAME = 'CST_NOTA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`ressarcimento_st_entrada` ADD COLUMN `CST_NOTA` VARCHAR(3) DEFAULT NULL COMMENT ''CST ou CSOSN do item no XML da compra'' AFTER `NUMERO_ITEM_XML`',
  'SELECT ''ressarcimento_st_entrada.CST_NOTA: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'ressarcimento_st_entrada' AND COLUMN_NAME = 'TIPO_GUIA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`ressarcimento_st_entrada` ADD COLUMN `TIPO_GUIA` ENUM(''GNRE'',''GR_PR'') DEFAULT NULL COMMENT ''Guia do ST recolhido na entrada (registro 1115 do ADRC-ST)'' AFTER `USADA_DESKTOP`',
  'SELECT ''ressarcimento_st_entrada.TIPO_GUIA: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'ressarcimento_st_entrada' AND COLUMN_NAME = 'NUMERO_GUIA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`ressarcimento_st_entrada` ADD COLUMN `NUMERO_GUIA` VARCHAR(16) DEFAULT NULL COMMENT ''Numero SEFA (GR-PR) ou numero de controle (GNRE)'' AFTER `TIPO_GUIA`',
  'SELECT ''ressarcimento_st_entrada.NUMERO_GUIA: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'ressarcimento_st_entrada' AND COLUMN_NAME = 'DATA_EMISSAO_GUIA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`ressarcimento_st_entrada` ADD COLUMN `DATA_EMISSAO_GUIA` DATE DEFAULT NULL AFTER `NUMERO_GUIA`',
  'SELECT ''ressarcimento_st_entrada.DATA_EMISSAO_GUIA: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'ressarcimento_st_entrada' AND COLUMN_NAME = 'DATA_PAGAMENTO_GUIA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`ressarcimento_st_entrada` ADD COLUMN `DATA_PAGAMENTO_GUIA` DATE DEFAULT NULL AFTER `DATA_EMISSAO_GUIA`',
  'SELECT ''ressarcimento_st_entrada.DATA_PAGAMENTO_GUIA: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'ressarcimento_st_entrada' AND COLUMN_NAME = 'CODIGO_ARRECADACAO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`ressarcimento_st_entrada` ADD COLUMN `CODIGO_ARRECADACAO` VARCHAR(6) DEFAULT NULL COMMENT ''Codigo de receita da guia'' AFTER `DATA_PAGAMENTO_GUIA`',
  'SELECT ''ressarcimento_st_entrada.CODIGO_ARRECADACAO: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'ressarcimento_st_entrada' AND COLUMN_NAME = 'VALOR_GUIA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`ressarcimento_st_entrada` ADD COLUMN `VALOR_GUIA` DECIMAL(17,2) DEFAULT NULL COMMENT ''Valor total recolhido na guia'' AFTER `CODIGO_ARRECADACAO`',
  'SELECT ''ressarcimento_st_entrada.VALOR_GUIA: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'ressarcimento_st_item' AND COLUMN_NAME = 'QUANTIDADE_DEVOLVIDA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`ressarcimento_st_item` ADD COLUMN `QUANTIDADE_DEVOLVIDA` DECIMAL(19,7) NOT NULL DEFAULT 0 COMMENT ''PR: devolvida pelo cliente no mes da venda, na unidade base'' AFTER `QUANTIDADE`',
  'SELECT ''ressarcimento_st_item.QUANTIDADE_DEVOLVIDA: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'ressarcimento_st_item' AND COLUMN_NAME = 'ICMS_DESTACADO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`ressarcimento_st_item` ADD COLUMN `ICMS_DESTACADO` DECIMAL(17,2) DEFAULT NULL COMMENT ''ICMS destacado na venda, nulo = apurado antes deste campo'' AFTER `QUANTIDADE_DEVOLVIDA`',
  'SELECT ''ressarcimento_st_item.ICMS_DESTACADO: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'ressarcimento_st_entrada' AND COLUMN_NAME = 'ORIGEM' AND COLUMN_TYPE LIKE '%VALOR_COMPRA%');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`ressarcimento_st_entrada` MODIFY COLUMN `ORIGEM` ENUM(''NOTA'',''XML'',''GUIA'',''INFORMADA'',''PENDENTE'',''VALOR_COMPRA'') NOT NULL COMMENT ''De onde veio o ST: destacado na nota, retido lido do XML, guia de recolhimento, informado pelo usuario, ainda sem valor ou, no PR, aliquota interna sobre o valor da compra''',
  'SELECT ''ressarcimento_st_entrada.ORIGEM: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'ressarcimento_st_item' AND COLUMN_NAME = 'SITUACAO' AND COLUMN_TYPE LIKE '%SEM_ICMS_DESTACADO%');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`ressarcimento_st_item` MODIFY COLUMN `SITUACAO` ENUM(''CALCULADO'',''ENTRADA_SEM_VALOR'',''SALDO_INSUFICIENTE'',''SEM_ICMS_DESTACADO'') NOT NULL COMMENT ''SEM_ICMS_DESTACADO: no PR a venda sem ICMS destacado nao da direito''',
  'SELECT ''ressarcimento_st_item.SITUACAO: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`ressarcimento_st_arquivo` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `ID_APURACAO` INT(11) NOT NULL,
  `FINALIDADE` ENUM('ORIGINAL','SUBSTITUTO') NOT NULL DEFAULT 'ORIGINAL',
  `SITUACAO` ENUM('GERADO','ENVIADO','VALIDADO','REJEITADO','SUBSTITUIDO') NOT NULL DEFAULT 'GERADO' COMMENT 'VALIDADO: com protocolo do ADRC-ST',
  `RECIBO` VARCHAR(60) DEFAULT NULL COMMENT 'Recibo de entrega do portal',
  `PROTOCOLO` VARCHAR(60) DEFAULT NULL COMMENT 'Protocolo do ADRC-ST',
  `VALOR_OUTRA_UF` DECIMAL(17,2) NOT NULL DEFAULT 0 COMMENT 'Registro 9000, campo 04: ICMS ST a recuperar das vendas para outros estados',
  `VALOR_FECOP` DECIMAL(17,2) NOT NULL DEFAULT 0 COMMENT 'Registro 9000, campo 07: Fecop a ressarcir',
  `QTD_LINHAS` INT(11) NOT NULL DEFAULT 0,
  `CONTEUDO_GZ` LONGBLOB NOT NULL COMMENT 'Arquivo gerado, compactado (gzip)',
  `ID_USUARIO` INT(11) DEFAULT NULL COMMENT 'Quem gerou (cad_vend.CODIGO)',
  `DATA_GERACAO` DATETIME NOT NULL,
  `DATA_PROTOCOLO` DATETIME DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_RESSARCIMENTO_ST_ARQUIVO_APURACAO` (`ID_APURACAO`),
  CONSTRAINT `FK_RESSARCIMENTO_ST_ARQUIVO_APURACAO` FOREIGN KEY (`ID_APURACAO`) REFERENCES `${DB_PREFIX}_principal`.`ressarcimento_st_apuracao` (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Ressarcimento de ICMS ST: arquivos ADRC-ST gerados (PR)';
