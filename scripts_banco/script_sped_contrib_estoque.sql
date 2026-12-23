-- ==============================================================================
-- SPED PIS/COFINS (EFD-Contribuicoes): estoque de abertura da CBS, registro F150 (etapa 5, entrega 4; 23/12/2026)
-- Sem chamado: Refatoracao: migracao do Gerar SPED PIS/COFINS para o SAX Web
-- Banco Alvo: MySQL 5.6+ - substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Regras e decisoes: docs/sped_contribuicoes/05_estoque_abertura.md
--
--   sped_contrib_estoque         um por pessoa juridica (raiz do CNPJ): regime, mes do arquivo e situacao
--   sped_contrib_estoque_filial  inventario usado em cada empresa
--   sped_contrib_estoque_item    memoria de calculo, um por empresa, produto e origem da compra
--
-- As chaves estrangeiras sao so entre as tres. Inventario, produto e nota ficam sem chave (o desktop grava neles) e os
-- valores ficam copiados: a memoria de calculo precisa durar 5 anos.
-- Rodar ANTES de publicar a API. Reexecutavel. Impacto no SAX desktop: nenhum (tabelas novas, lidas so pela API).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`sped_contrib_estoque` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `RAIZ_CNPJ` CHAR(8) NOT NULL COMMENT 'Primeiros 8 caracteres do CNPJ',
  `FILIAL` INT(11) NOT NULL COMMENT 'Matriz (empresas.FILIAL)',
  `DATA_ESTOQUE` DATE NOT NULL COMMENT 'Data final dos inventarios',
  `REGIME` ENUM('CUMULATIVO','NAO_CUMULATIVO','MISTO') NOT NULL COMMENT 'Regime do PIS e da COFINS na data do estoque',
  `COMPETENCIA_ARQUIVO` DATE DEFAULT NULL COMMENT 'Primeiro dia do mes da EFD que leva o F150, de janeiro a junho de 2027',
  `SITUACAO` ENUM('ABERTO','FECHADO') NOT NULL DEFAULT 'ABERTO',
  `AVISOS` MEDIUMTEXT COMMENT 'Avisos do ultimo calculo (JSON)',
  `DATA_CALCULO` DATETIME DEFAULT NULL,
  `DATA_FECHAMENTO` DATETIME DEFAULT NULL,
  `USUARIO_FECHAMENTO` INT(11) DEFAULT NULL COMMENT 'cad_vend.CODIGO',
  `DATA_TRANSMISSAO` DATE DEFAULT NULL COMMENT 'Preenchida quando o arquivo com o F150 e marcado como transmitido, nao reabre mais',
  `ID_USUARIO` INT(11) DEFAULT NULL COMMENT 'Quem calculou por ultimo (cad_vend.CODIGO)',
  `DATA_INCLUSAO` DATETIME NOT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_SPED_CONTRIB_ESTOQUE` (`RAIZ_CNPJ`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SPED PIS/COFINS: estoque de abertura da CBS (F150)';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`sped_contrib_estoque_filial` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `ID_ESTOQUE` INT(11) NOT NULL,
  `FILIAL` INT(11) NOT NULL COMMENT 'empresas.FILIAL',
  `INVENTARIO` INT(11) NOT NULL COMMENT 'inventarios.CODIGO da empresa',
  `VALOR` DECIMAL(15,2) NOT NULL DEFAULT 0.00 COMMENT 'Total do inventario no calculo',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_SPED_CONTRIB_ESTOQUE_FILIAL` (`ID_ESTOQUE`, `FILIAL`),
  CONSTRAINT `FK_SPED_CONTRIB_ESTOQUE_FILIAL` FOREIGN KEY (`ID_ESTOQUE`) REFERENCES `sped_contrib_estoque` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SPED PIS/COFINS: inventario usado no estoque de abertura';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`sped_contrib_estoque_item` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `ID_ESTOQUE` INT(11) NOT NULL,
  `FILIAL` INT(11) NOT NULL COMMENT 'empresas.FILIAL',
  `PRODUTO` INT(11) NOT NULL COMMENT 'cad_prod.CODIGO',
  `ORIGEM_COMPRA` ENUM('MERCADO_INTERNO','IMPORTACAO') NOT NULL DEFAULT 'MERCADO_INTERNO',
  `NCM` VARCHAR(8) NOT NULL DEFAULT '' COMMENT 'NCM no dia do calculo',
  `TIPO_PRODUTO` TINYINT(4) NOT NULL DEFAULT 0 COMMENT 'cad_prod.TIPO no dia do calculo',
  `QUANTIDADE` DECIMAL(19,7) NOT NULL DEFAULT 0 COMMENT 'Do inventario, na unidade base',
  `CUSTO` DECIMAL(16,7) NOT NULL DEFAULT 0 COMMENT 'Custo digitado do inventario',
  `CUSTO_INSUMOS` DECIMAL(16,7) DEFAULT NULL COMMENT 'Produto acabado: materia-prima e embalagem por unidade',
  `VALOR_INVENTARIO` DECIMAL(15,2) NOT NULL DEFAULT 0.00,
  `VALOR_ESTOQUE` DECIMAL(15,2) NOT NULL DEFAULT 0.00 COMMENT 'F150, campo 03: igual ao do inventario, menos no produto acabado',
  `VALOR_SEM_DIREITO` DECIMAL(15,2) NOT NULL DEFAULT 0.00 COMMENT 'F150, campo 04, sem as devolucoes',
  `VALOR_DEVOLVIDO` DECIMAL(15,2) NOT NULL DEFAULT 0.00 COMMENT 'F150, campo 04: devolvido ao fornecedor desde 01/01/2027',
  `VALOR_BASE` DECIMAL(15,2) NOT NULL DEFAULT 0.00 COMMENT 'F150, campo 05',
  `DESCRICAO_ESTOQUE` ENUM('CUMULATIVO_NACIONAL','CUMULATIVO_IMPORTADO','MISTO_NACIONAL','MISTO_IMPORTADO','MEDICAMENTOS','VEICULOS_AUTOPECAS_PNEUS','MOTOCICLETAS','CIGARROS') DEFAULT NULL COMMENT 'F150, campo 13, nulo = fora do arquivo',
  `MOTIVO` ENUM('TIPO_DO_PRODUTO','SEM_COMPRA','SEM_PROVA_TRIBUTACAO','PESSOA_FISICA','USO_CONSUMO_OU_ATIVO','ALIQUOTA_ZERO','ISENCAO','SUSPENSAO','NAO_INCIDENCIA','CREDITO_NORMAL','MONOFASICO_SEM_PREVISAO','SEM_CODIGO_NA_TABELA','IMPORTACAO_SEM_VALOR','INFORMAR_INSUMOS','OUTRO') DEFAULT NULL COMMENT 'Por que o valor ficou sem direito (o maior)',
  `ALIQUOTA_PIS` DECIMAL(8,4) NOT NULL DEFAULT 0.0000,
  `ALIQUOTA_COFINS` DECIMAL(8,4) NOT NULL DEFAULT 0.0000,
  `VALOR_PIS` DECIMAL(15,2) NOT NULL DEFAULT 0.00 COMMENT 'Nacional: base x aliquota, importado: o que foi pago',
  `VALOR_COFINS` DECIMAL(15,2) NOT NULL DEFAULT 0.00 COMMENT 'Nacional: base x aliquota, importado: pago sem o adicional',
  `COMPRAS` MEDIUMTEXT COMMENT 'Notas de compra que cobrem a quantidade (JSON)',
  `SITUACAO` ENUM('CONFERIR','SUGERIDO','CONFERIDO') NOT NULL DEFAULT 'CONFERIR' COMMENT 'CONFERIR = duvida, SUGERIDO = calculado, CONFERIDO = decidido pelo usuario',
  `OBSERVACAO` VARCHAR(255) DEFAULT NULL,
  `ID_USUARIO` INT(11) DEFAULT NULL COMMENT 'Quem conferiu (cad_vend.CODIGO)',
  `DATA_ALTERACAO` DATETIME DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_SPED_CONTRIB_ESTOQUE_ITEM` (`ID_ESTOQUE`, `FILIAL`, `PRODUTO`, `ORIGEM_COMPRA`),
  KEY `IDX_SPED_CONTRIB_ESTOQUE_ITEM_SIT` (`ID_ESTOQUE`, `SITUACAO`),
  KEY `IDX_SPED_CONTRIB_ESTOQUE_ITEM_DESC` (`ID_ESTOQUE`, `DESCRICAO_ESTOQUE`),
  KEY `IDX_SPED_CONTRIB_ESTOQUE_ITEM_PROD` (`PRODUTO`),
  CONSTRAINT `FK_SPED_CONTRIB_ESTOQUE_ITEM` FOREIGN KEY (`ID_ESTOQUE`) REFERENCES `sped_contrib_estoque` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SPED PIS/COFINS: memoria de calculo do estoque de abertura';
