-- ==============================================================================
-- Log dos movimentos de estoque gravados pela API do SAX Web (rotina única de estoque)
-- Banco Alvo: MySQL 5.6+ (${DB_PREFIX}_xlog) — substitua ${DB_PREFIX} pelo prefixo do cliente
--
-- Cada linha registra uma alteração de saldo feita por services/estoque/movimento.js:
--   GRAVAR            movimento gravado (mvto_produtos + prod_setor)
--   ESTORNAR          movimento apagado e saldo devolvido (exclusão de nota, estorno do PPCP...)
--   DEFINIR_SALDO     saldo informado (acerto/balanço), gravado como movimento da diferença
--   CONVERTER_UNIDADE saldo convertido pela troca da unidade padrão de entrada do produto
--                     (sem movimento: a quantidade física não muda, só a unidade em que é contada)
-- com quem (usuário de cad_vend), quando, de onde (WEB/APP/API), o documento de origem, o produto,
-- o setor, a quantidade convertida para o setor e o saldo antes/depois. Serve para achar a origem
-- de diferenças de estoque apontadas pelo usuário, inclusive de movimentos já apagados por estorno.
--
-- A rotina exige esta tabela: sem ela a gravação de estoque falha e nada é gravado (a transação é
-- desfeita). Reexecutável (CREATE TABLE IF NOT EXISTS).
-- Impacto no SAX desktop: nenhum (tabela só do SAX Web).
-- ==============================================================================

USE `${DB_PREFIX}_xlog`;

CREATE TABLE IF NOT EXISTS `log_estoque` (
  `ID` BIGINT(20) NOT NULL AUTO_INCREMENT,
  `DATA_HORA` DATETIME NOT NULL,
  `USUARIO_ID` INT(10) NOT NULL DEFAULT 0 COMMENT 'Código do usuário (cad_vend.CODIGO); 0 = rotina automática',
  `APELIDO` VARCHAR(20) NOT NULL DEFAULT '',
  `ORIGEM` VARCHAR(10) NOT NULL DEFAULT 'WEB' COMMENT 'WEB, APP ou API (rotina sem usuário)',
  `IP` VARCHAR(45) DEFAULT NULL,
  `OPERACAO` ENUM('GRAVAR','ESTORNAR','DEFINIR_SALDO','CONVERTER_UNIDADE') NOT NULL,
  `DOC_TIPO` VARCHAR(30) NOT NULL DEFAULT '' COMMENT 'Documento de origem: NOTA, PPCP, LOTE_MONTAGEM, RETALHO, PRODUTO...',
  `DOC_CHAVE` VARCHAR(50) NOT NULL DEFAULT '' COMMENT 'Código do documento (nota, ordem, lote...)',
  `DOC_ITEM` INT(10) NOT NULL DEFAULT 0,
  `MVTO_CODIGO` INT(10) DEFAULT NULL COMMENT 'mvto_produtos.CODIGO (apagado no estorno)',
  `MVTO_TIPO` VARCHAR(6) NOT NULL DEFAULT '' COMMENT 'mvto_produtos.TIPO (F, P, PU, A...)',
  `ENT_SAI` CHAR(1) NOT NULL DEFAULT '' COMMENT 'E, S ou X (só movimento)',
  `PRODUTO` INT(10) NOT NULL DEFAULT 0,
  `SETOR` INT(10) NOT NULL DEFAULT 0,
  `REFERENCIA` INT(10) NOT NULL DEFAULT 0,
  `QUANTIDADE` DECIMAL(19,7) NOT NULL DEFAULT 0 COMMENT 'Quantidade na unidade do movimento',
  `FATOR_QTDE` DECIMAL(11,7) NOT NULL DEFAULT 1 COMMENT 'Fator da unidade do movimento',
  `QUANTIDADE_SETOR` DECIMAL(19,7) NOT NULL DEFAULT 0 COMMENT 'Quantidade aplicada ao saldo do setor (com sinal)',
  `SALDO_ANTES` DECIMAL(19,7) NOT NULL DEFAULT 0,
  `SALDO_DEPOIS` DECIMAL(19,7) NOT NULL DEFAULT 0,
  `LOTES` TEXT COMMENT 'JSON: [{"lote_serie","quantidade","quantidade_setor"}]',
  `OBSERVACAO` VARCHAR(255) NOT NULL DEFAULT '',
  PRIMARY KEY (`ID`),
  KEY `IDX_LOG_ESTOQUE_PRODUTO` (`PRODUTO`, `SETOR`, `DATA_HORA`),
  KEY `IDX_LOG_ESTOQUE_DOCUMENTO` (`DOC_TIPO`, `DOC_CHAVE`),
  KEY `IDX_LOG_ESTOQUE_MVTO` (`MVTO_CODIGO`),
  KEY `IDX_LOG_ESTOQUE_DATA` (`DATA_HORA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Log dos movimentos de estoque gravados pelo SAX Web';
