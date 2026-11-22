-- ==============================================================================
-- Vendas > Ocorrências de entrega (SAX Web): importação do arquivo OCOREN (EDI PROCEDA 3.1 e 5.0) das transportadoras
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Levantamento e decisões: api/docs/ocoren/levantamento.md e api/docs/ocoren/decisoes.md
--
--   _principal (tabelas novas, só do SAX Web)
--   1. arquivo_ocoren              um registro por arquivo importado (hash único: o mesmo arquivo não entra duas vezes),
--                                  layout, transportadora, contagens e os erros por linha (JSON)
--   2. ocorrencia_entrega          uma linha por ocorrência (registro 342 do 3.1 / 542 do 5.0), com o casamento com a
--                                  nota (NOTA_ID nulo enquanto não casar), situação (A aplicada, N nota não encontrada,
--                                  M mais de uma nota, E empresa não encontrada), redespacho/conhecimento e o
--                                  histórico gravado; chave única (emissor, série, número, código, data/hora) contra
--                                  ocorrência repetida entre arquivos
--   3. ocorrencia_entrega_codigo   configurador por código de ocorrência: efeito (ENTREGUE, COLETA, PROBLEMA, INFORMA)
--                                  e quem é avisado (vendedor do pedido, usuários, grupos de usuários). Códigos sem
--                                  linha usam o padrão da API (services/vendas/ocoren/codigos.js): nada é semeado aqui
--   _principal (tabela do SAX desktop)
--   4. historico_codigo_rastreamento: índice IDX_HCR_DATA_ARQUIVO (DATA_HORA_ARQUIVO), filtro por período dos relatórios
--   5. permissão 486 - Arquivo OCORREN: .01 Acessar (já vem do desktop = importar) + .02 Consultar ocorrências,
--      .03 Vincular/reprocessar e .04 Relatórios (também no PERMISSOES.xml do desktop)
--
-- Sem chave estrangeira nos vínculos com nota, pedido, empresa, transportadora e rastreio (o desktop grava 0 e apaga
-- registros sem avisar); a API valida ao gravar. Só ocorrencia_entrega.ARQUIVO_ID -> arquivo_ocoren (tabelas novas).
-- Órfãos: as tabelas são novas (nada a corrigir); vínculo com registro apagado é tratado como NULL pela API.
-- Impacto no SAX desktop: nenhum na lógica (tabelas novas e um índice; o desktop continua lendo e gravando
-- codigo_rastreamento/historico_codigo_rastreamento como antes).
-- Reexecutável (só cria o que falta).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- ------------------------------------------------------------------------------
-- 1. Arquivos importados
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `arquivo_ocoren` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `NOME_ARQUIVO` VARCHAR(150) NOT NULL DEFAULT '',
  `HASH` CHAR(64) NOT NULL COMMENT 'SHA-256 do conteúdo: o mesmo arquivo não é importado duas vezes',
  `LAYOUT` VARCHAR(5) NOT NULL DEFAULT '' COMMENT '3.1 ou 5.0 (detectado pelo 2º registro: 340 ou 540)',
  `INTERCAMBIO` VARCHAR(20) NOT NULL DEFAULT '' COMMENT 'Identificação do intercâmbio (registro 000)',
  `IDENTIFICACAO` VARCHAR(20) NOT NULL DEFAULT '' COMMENT 'Identificação do documento (registro 340/540)',
  `REMETENTE` VARCHAR(35) NOT NULL DEFAULT '',
  `DESTINATARIO` VARCHAR(35) NOT NULL DEFAULT '',
  `DATA_ARQUIVO` DATETIME DEFAULT NULL COMMENT 'Data/hora do registro 000',
  `TRANSPORTADORA_CNPJ` VARCHAR(14) NOT NULL DEFAULT '' COMMENT 'CNPJ do primeiro registro 341/541 (só dígitos)',
  `TRANSPORTADORA_ID` INT(10) DEFAULT NULL COMMENT 'cad_forn.CODIGO achado pelo CNPJ (sem FK)',
  `TRANSPORTADORA_NOME` VARCHAR(50) NOT NULL DEFAULT '',
  `QTD_LINHAS` INT(10) NOT NULL DEFAULT 0,
  `QTD_OCORRENCIAS` INT(10) NOT NULL DEFAULT 0,
  `QTD_APLICADAS` INT(10) NOT NULL DEFAULT 0,
  `QTD_REPETIDAS` INT(10) NOT NULL DEFAULT 0,
  `QTD_PENDENTES` INT(10) NOT NULL DEFAULT 0,
  `QTD_IGNORADAS` INT(10) NOT NULL DEFAULT 0 COMMENT 'Ocorrências de empresa não liberada ao usuário (não gravadas)',
  `QTD_ERROS` INT(10) NOT NULL DEFAULT 0,
  `ERROS` MEDIUMTEXT COMMENT 'JSON: [{linha, mensagem}] das linhas inválidas',
  `USUARIO_ID` INT(10) NOT NULL DEFAULT 0,
  `IMPORTADO_EM` DATETIME NOT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_ARQUIVO_OCOREN_HASH` (`HASH`),
  KEY `IDX_ARQUIVO_OCOREN_IMPORTADO` (`IMPORTADO_EM`),
  KEY `IDX_ARQUIVO_OCOREN_TRANSP` (`TRANSPORTADORA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SAX Web: arquivos OCOREN importados';

-- ------------------------------------------------------------------------------
-- 2. Ocorrências
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `ocorrencia_entrega` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `ARQUIVO_ID` INT(11) NOT NULL,
  `LINHA` INT(10) NOT NULL DEFAULT 0 COMMENT 'Linha do arquivo',
  `FILIAL` INT(10) DEFAULT NULL COMMENT 'empresas.FILIAL achada pelo CNPJ do emissor (NULL = não é empresa do sistema)',
  `CNPJ_EMISSOR` VARCHAR(14) NOT NULL DEFAULT '',
  `SERIE` VARCHAR(3) NOT NULL DEFAULT '' COMMENT 'Série fiscal informada no arquivo',
  `NUMERO_NF` BIGINT(20) NOT NULL DEFAULT 0,
  `TRANSPORTADORA_CNPJ` VARCHAR(14) NOT NULL DEFAULT '' COMMENT 'CNPJ do bloco 341/541 da ocorrência',
  `TRANSPORTADORA_ID` INT(10) DEFAULT NULL,
  `NOTA_ID` INT(10) DEFAULT NULL COMMENT 'cad_nf.CODIGO (NULL enquanto não casar)',
  `PEDIDO_ID` INT(10) DEFAULT NULL COMMENT 'cad_orca.CODIGO da nota',
  `RASTREAMENTO_ID` INT(10) DEFAULT NULL COMMENT 'codigo_rastreamento.CODIGO atualizado',
  `HISTORICO_ID` INT(10) DEFAULT NULL COMMENT 'historico_codigo_rastreamento.ID gravado',
  `CODIGO` VARCHAR(3) NOT NULL DEFAULT '' COMMENT 'Código PROCEDA (00-99, 100+ só no 5.0)',
  `DESCRICAO` VARCHAR(100) NOT NULL DEFAULT '',
  `EFEITO` VARCHAR(10) NOT NULL DEFAULT 'INFORMA' COMMENT 'Efeito do configurador no momento da aplicação',
  `CODIGO_OBSERVACAO` CHAR(2) NOT NULL DEFAULT '' COMMENT '01 devolução total, 02 parcial, 03 aceite/acordo (5.0: 04, 05)',
  `TEXTO_LIVRE` VARCHAR(255) NOT NULL DEFAULT '',
  `DATA_HORA` DATETIME NOT NULL COMMENT 'Data/hora da ocorrência',
  `SITUACAO` CHAR(1) NOT NULL DEFAULT 'N' COMMENT 'A aplicada, N nota não encontrada, M mais de uma nota, E empresa não encontrada',
  `MENSAGEM` VARCHAR(255) NOT NULL DEFAULT '' COMMENT 'Motivo da pendência ou aviso (ex.: transportadora diferente da nota)',
  `CT_FILIAL` VARCHAR(10) NOT NULL DEFAULT '' COMMENT 'Conhecimento: filial emissora (343 / 542 / 545)',
  `CT_SERIE` VARCHAR(5) NOT NULL DEFAULT '',
  `CT_NUMERO` VARCHAR(12) NOT NULL DEFAULT '',
  `REDESPACHO_CNPJ` VARCHAR(14) NOT NULL DEFAULT '' COMMENT 'Contratante do frete (343/545)',
  `REDESPACHO_TEXTO` VARCHAR(80) NOT NULL DEFAULT '' COMMENT 'Recebedor / texto livre do 343',
  `USUARIO_ID` INT(10) NOT NULL DEFAULT 0 COMMENT 'Quem importou ou vinculou',
  `CRIADO_EM` DATETIME NOT NULL,
  `APLICADO_EM` DATETIME DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_OCORRENCIA_ENTREGA` (`CNPJ_EMISSOR`, `SERIE`, `NUMERO_NF`, `CODIGO`, `DATA_HORA`),
  KEY `IDX_OE_ARQUIVO` (`ARQUIVO_ID`),
  KEY `IDX_OE_NOTA` (`NOTA_ID`),
  KEY `IDX_OE_PEDIDO` (`PEDIDO_ID`),
  KEY `IDX_OE_DATA` (`DATA_HORA`),
  KEY `IDX_OE_SITUACAO` (`SITUACAO`),
  KEY `IDX_OE_FILIAL_NUMERO` (`FILIAL`, `NUMERO_NF`),
  CONSTRAINT `FK_OE_ARQUIVO` FOREIGN KEY (`ARQUIVO_ID`) REFERENCES `arquivo_ocoren` (`ID`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SAX Web: ocorrências de entrega lidas do OCOREN';

-- ------------------------------------------------------------------------------
-- 3. Configurador por código de ocorrência
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `ocorrencia_entrega_codigo` (
  `CODIGO` VARCHAR(3) NOT NULL COMMENT 'Código PROCEDA (00-99, 100+ do 5.0)',
  `DESCRICAO` VARCHAR(100) NOT NULL DEFAULT '',
  `EFEITO` VARCHAR(10) NOT NULL DEFAULT 'INFORMA' COMMENT 'ENTREGUE (preenche a entrega), COLETA (preenche a coleta), PROBLEMA, INFORMA',
  `AVISAR_VENDEDOR` CHAR(1) NOT NULL DEFAULT 'N' COMMENT 'S = avisa o vendedor do pedido pelo sino',
  `AVISAR_USUARIOS` VARCHAR(255) NOT NULL DEFAULT '' COMMENT 'Códigos de cad_vend separados por vírgula',
  `AVISAR_GRUPOS` VARCHAR(255) NOT NULL DEFAULT '' COMMENT 'Códigos de grupo_usuario separados por vírgula',
  `USUARIO_ID` INT(10) NOT NULL DEFAULT 0,
  `ATUALIZADO_EM` DATETIME DEFAULT NULL,
  PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SAX Web: efeito e avisos de cada código de ocorrência de entrega';

-- ------------------------------------------------------------------------------
-- 4. Índice no histórico do rastreio (período dos relatórios)
-- ------------------------------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'historico_codigo_rastreamento' AND INDEX_NAME = 'IDX_HCR_DATA_ARQUIVO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`historico_codigo_rastreamento` ADD KEY `IDX_HCR_DATA_ARQUIVO` (`DATA_HORA_ARQUIVO`)',
  'SELECT ''IDX_HCR_DATA_ARQUIVO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- ------------------------------------------------------------------------------
-- 5. Permissão 486 - Arquivo OCORREN (Vendas > Compra > Arquivos Transportadora no desktop)
--    .01 vem do arquivo do desktop (entra aqui só se faltar); .02 a .05 são novas (NUMERO_LINHA_ARQUIVO nulo).
--    Ninguém recebe a permissão: os supervisores liberam em Colaboradores > Permissões.
-- ------------------------------------------------------------------------------
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '486', 'Arquivo OCORREN', 'Acessar', '01', '486.01', NULL),
  (0, '486', 'Arquivo OCORREN', 'Consultar ocorrências', '02', '486.02', NULL),
  (0, '486', 'Arquivo OCORREN', 'Vincular/reprocessar', '03', '486.03', NULL),
  (0, '486', 'Arquivo OCORREN', 'Relatórios', '04', '486.04', NULL),
  (0, '486', 'Arquivo OCORREN', 'Configurar ocorrências', '05', '486.05', NULL);
