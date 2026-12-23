-- ==============================================================================
-- SPED PIS/COFINS (EFD-Contribuicoes): apuracao, blocos M, F e 1 (etapa 5, entrega 2; 23/12/2026)
-- Sem chamado: Refatoracao: migracao do Gerar SPED PIS/COFINS para o SAX Web
-- Banco Alvo: MySQL 5.6+ - substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Regras e decisoes: docs/sped_contribuicoes/03_apuracao.md
--
--   sped_contrib_conta             conta contabil dos registros por empresa e CFOP (CFOP vazio = conta geral)
--   sped_contrib_lancamento        o que e digitado: outras receitas e creditos, depreciacao, imobilizado, retencoes,
--                                  deducoes, ajustes e uso do credito fora do desconto
--   sped_contrib_natureza_receita  natureza das receitas sem tributacao por CST e NCM (NCM vazio = todas do CST)
--   sped_contrib_credito           saldo dos creditos por mes de origem, um retrato por arquivo gerado
--
-- As quatro valem para a pessoa juridica inteira: a chave e a raiz do CNPJ (8 caracteres), porque o arquivo e um so.
-- Rodar junto com o script_sped_contrib_leiaute.sql novo (registros dos blocos F, M e 1) e ANTES de publicar a API.
--
-- Impacto no SAX desktop: nenhum (tabelas novas, lidas so pela API; a sped_contribuicoes do desktop nao e lida nem
-- alterada). Reexecutavel. Sem chave estrangeira para o plano contabil: a API confere a conta ao gravar.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`sped_contrib_conta` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `RAIZ_CNPJ` CHAR(8) NOT NULL COMMENT 'Primeiros 8 caracteres do CNPJ',
  `TIPO` ENUM('RECEITA','CREDITO') NOT NULL COMMENT 'RECEITA = saidas, CREDITO = compras e despesas',
  `CFOP` CHAR(4) NOT NULL DEFAULT '' COMMENT 'Vazio = conta geral do tipo',
  `CONTA` INT(11) NOT NULL COMMENT 'Conta analitica (plano_contabil.CODIGO)',
  `ID_USUARIO` INT(11) DEFAULT NULL COMMENT 'Quem gravou por ultimo (cad_vend.CODIGO)',
  `DATA_INCLUSAO` DATETIME NOT NULL,
  `DATA_ALTERACAO` DATETIME DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_SPED_CONTRIB_CONTA` (`RAIZ_CNPJ`, `TIPO`, `CFOP`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SPED PIS/COFINS: conta contabil por empresa e CFOP';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`sped_contrib_lancamento` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `RAIZ_CNPJ` CHAR(8) NOT NULL COMMENT 'Primeiros 8 caracteres do CNPJ',
  `FILIAL` INT(11) NOT NULL COMMENT 'Estabelecimento do lancamento (empresas.FILIAL)',
  `TIPO` ENUM('OUTRA_OPERACAO','DEPRECIACAO','AQUISICAO_IMOBILIZADO','RETENCAO','DEDUCAO','AJUSTE_CREDITO','AJUSTE_CONTRIBUICAO','USO_CREDITO') NOT NULL COMMENT 'F100, F120, F130, F600, F700, M110/M510, M220/M620 e 1100/1500',
  `COMPETENCIA` DATE NOT NULL COMMENT 'Primeiro dia do mes em que vale',
  `COMPETENCIA_FIM` DATE DEFAULT NULL COMMENT 'Repete todo mes ate este, nulo = so um mes',
  `DATA_OPERACAO` DATE DEFAULT NULL COMMENT 'Nulo = ultimo dia do mes',
  `PARTICIPANTE_TIPO` ENUM('CLIENTE','FORNECEDOR') DEFAULT NULL,
  `PARTICIPANTE` INT(11) DEFAULT NULL COMMENT 'cad_clie.CODIGO ou cad_forn.CODIGO',
  `CNPJ` CHAR(14) DEFAULT NULL COMMENT 'Fonte pagadora da retencao ou empresa da deducao',
  `DESCRICAO` VARCHAR(255) NOT NULL,
  `DOCUMENTO` VARCHAR(60) DEFAULT NULL COMMENT 'Documento ou processo do ajuste',
  `VALOR` DECIMAL(15,2) NOT NULL DEFAULT 0.00 COMMENT 'Valor da operacao, do encargo, do bem ou base da retencao',
  `VALOR_EXCLUIDO` DECIMAL(15,2) NOT NULL DEFAULT 0.00 COMMENT 'Parte sem direito a credito',
  `CST` CHAR(2) DEFAULT NULL COMMENT 'CST do PIS e da COFINS',
  `BASE_PIS` DECIMAL(15,2) NOT NULL DEFAULT 0.00,
  `ALIQUOTA_PIS` DECIMAL(8,4) NOT NULL DEFAULT 0.0000,
  `VALOR_PIS` DECIMAL(15,2) NOT NULL DEFAULT 0.00,
  `BASE_COFINS` DECIMAL(15,2) NOT NULL DEFAULT 0.00,
  `ALIQUOTA_COFINS` DECIMAL(8,4) NOT NULL DEFAULT 0.0000,
  `VALOR_COFINS` DECIMAL(15,2) NOT NULL DEFAULT 0.00,
  `NATUREZA_CREDITO` CHAR(2) DEFAULT NULL COMMENT 'Tabela 4.3.7',
  `NATUREZA_RECEITA` CHAR(3) DEFAULT NULL COMMENT 'Tabelas 4.3.10 a 4.3.16, nas receitas sem tributacao',
  `RECEITA_BRUTA` ENUM('N','S') NOT NULL DEFAULT 'N' COMMENT 'S = entra no rateio dos creditos (0111)',
  `CUMULATIVO` ENUM('N','S') NOT NULL DEFAULT 'N' COMMENT 'Retencao, deducao ou ajuste do regime cumulativo',
  `IMPORTADO` ENUM('N','S') NOT NULL DEFAULT 'N',
  `BEM` ENUM('EDIFICACAO_PROPRIA','EDIFICACAO_DE_TERCEIROS','INSTALACAO','MAQUINA','EQUIPAMENTO','VEICULO','OUTRO') DEFAULT NULL,
  `UTILIZACAO` ENUM('PRODUCAO','PRESTACAO_DE_SERVICO','LOCACAO','OUTRA') DEFAULT NULL,
  `MES_AQUISICAO` DATE DEFAULT NULL COMMENT 'Primeiro dia do mes da compra do bem',
  `PARCELAS` SMALLINT(6) DEFAULT NULL COMMENT 'Quantidade de meses do credito sobre a aquisicao',
  `NATUREZA_RETENCAO` ENUM('ORGAO_FEDERAL','ADMINISTRACAO_PUBLICA_FEDERAL','EMPRESA_PRIVADA','FABRICANTE_DE_VEICULOS','OUTRA') DEFAULT NULL,
  `CODIGO_RECEITA` CHAR(4) DEFAULT NULL COMMENT 'Codigo do DARF da retencao',
  `ORIGEM_DEDUCAO` ENUM('MEDICAMENTOS','BEBIDAS_FRIAS','SUBSTITUTO_ZFM','SUBSTITUICAO_SEM_FATO_GERADOR','OUTRA') DEFAULT NULL,
  `SINAL` ENUM('ACRESCIMO','REDUCAO') DEFAULT NULL COMMENT 'So nos ajustes',
  `CODIGO_AJUSTE` CHAR(2) DEFAULT NULL COMMENT 'Tabela 4.3.8',
  `CODIGO_APURACAO` CHAR(3) DEFAULT NULL COMMENT 'Tipo do credito (4.3.6) ou da contribuicao (4.3.5) do ajuste ou do uso',
  `COMPETENCIA_CREDITO` DATE DEFAULT NULL COMMENT 'Mes de origem do credito usado',
  `FORMA_USO` ENUM('RESSARCIMENTO','COMPENSACAO','OUTRA_FORMA') DEFAULT NULL COMMENT 'So no uso do credito',
  `CONTA` INT(11) DEFAULT NULL COMMENT 'plano_contabil.CODIGO, nulo = conta geral da sped_contrib_conta',
  `ID_USUARIO` INT(11) DEFAULT NULL COMMENT 'Quem gravou por ultimo (cad_vend.CODIGO)',
  `DATA_INCLUSAO` DATETIME NOT NULL,
  `DATA_ALTERACAO` DATETIME DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_SPED_CONTRIB_LANCAMENTO_MES` (`RAIZ_CNPJ`, `COMPETENCIA`, `COMPETENCIA_FIM`),
  KEY `IDX_SPED_CONTRIB_LANCAMENTO_FILIAL` (`FILIAL`, `TIPO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SPED PIS/COFINS: lancamentos digitados (blocos F, M e 1)';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`sped_contrib_natureza_receita` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `RAIZ_CNPJ` CHAR(8) NOT NULL COMMENT 'Primeiros 8 caracteres do CNPJ',
  `CST` CHAR(2) NOT NULL COMMENT '04, 06, 07, 08 ou 09',
  `NCM` VARCHAR(8) NOT NULL DEFAULT '' COMMENT 'NCM ou o inicio dele, vazio = qualquer produto ou servico do CST',
  `NATUREZA` CHAR(3) NOT NULL COMMENT 'Tabelas 4.3.10 a 4.3.16',
  `DESCRICAO` VARCHAR(120) DEFAULT NULL,
  `ID_USUARIO` INT(11) DEFAULT NULL COMMENT 'Quem gravou por ultimo (cad_vend.CODIGO)',
  `DATA_INCLUSAO` DATETIME NOT NULL,
  `DATA_ALTERACAO` DATETIME DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_SPED_CONTRIB_NATUREZA` (`RAIZ_CNPJ`, `CST`, `NCM`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SPED PIS/COFINS: natureza da receita sem tributacao por CST e NCM';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`sped_contrib_credito` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `RAIZ_CNPJ` CHAR(8) NOT NULL COMMENT 'Primeiros 8 caracteres do CNPJ',
  `COMPETENCIA_ARQUIVO` DATE NOT NULL COMMENT 'Mes do arquivo em que o saldo foi fechado (primeiro dia)',
  `COMPETENCIA_ORIGEM` DATE NOT NULL COMMENT 'Mes em que o credito foi apurado (primeiro dia)',
  `TRIBUTO` ENUM('PIS','COFINS') NOT NULL,
  `CODIGO_CREDITO` CHAR(3) NOT NULL COMMENT 'Tabela 4.3.6',
  `ORIGEM` ENUM('SALDO_INICIAL','ARQUIVO') NOT NULL COMMENT 'SALDO_INICIAL = digitado antes do primeiro arquivo',
  `VALOR_APURADO` DECIMAL(15,2) NOT NULL DEFAULT 0.00,
  `VALOR_DESCONTADO` DECIMAL(15,2) NOT NULL DEFAULT 0.00 COMMENT 'Acumulado desde a origem',
  `VALOR_RESSARCIDO` DECIMAL(15,2) NOT NULL DEFAULT 0.00 COMMENT 'Acumulado desde a origem',
  `VALOR_COMPENSADO` DECIMAL(15,2) NOT NULL DEFAULT 0.00 COMMENT 'Acumulado desde a origem',
  `VALOR_OUTROS_USOS` DECIMAL(15,2) NOT NULL DEFAULT 0.00 COMMENT 'Acumulado desde a origem',
  `SALDO` DECIMAL(15,2) NOT NULL DEFAULT 0.00 COMMENT 'Fica para os meses seguintes',
  `ID_GERACAO` INT(11) DEFAULT NULL COMMENT 'Arquivo que gravou o saldo (historico das geracoes)',
  `ID_USUARIO` INT(11) DEFAULT NULL COMMENT 'cad_vend.CODIGO',
  `DATA_INCLUSAO` DATETIME NOT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_SPED_CONTRIB_CREDITO` (`RAIZ_CNPJ`, `COMPETENCIA_ARQUIVO`, `TRIBUTO`, `COMPETENCIA_ORIGEM`, `CODIGO_CREDITO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SPED PIS/COFINS: saldo de creditos por mes de origem';
