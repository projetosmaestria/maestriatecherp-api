-- ==============================================================================
-- Log da separação de pedidos por leitor (aplicação SAX Separação para Windows)
-- Banco Alvo: MySQL 5.6+ (${DB_PREFIX}_xlog) — substitua ${DB_PREFIX} pelo prefixo do cliente
--
-- separacao_sessao: uma linha por pedido aberto para separar (quem, onde, quando, como terminou e
--   quantas leituras e ocorrências teve) — base da taxa de erro por colaborador.
-- separacao_ocorrencia: uma linha por leitura recusada (código não encontrado, item fora do pedido,
--   quantidade acima do vendido, produto com lote...) — base das estatísticas dos itens que mais
--   geram separação incorreta e de quem as fez. Consultadas em SAX Web > Vendas > Relatórios
--   gerenciais > Ocorrências da separação (permissão 1017).
--
-- Gravadas pela aplicação SAX Separação (acesso direto ao banco, como o SAX desktop). Reexecutável
-- (CREATE TABLE IF NOT EXISTS). Impacto no SAX desktop: nenhum (tabelas só da aplicação nova).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_xlog`;

CREATE TABLE IF NOT EXISTS `separacao_sessao` (
  `ID` BIGINT(20) NOT NULL AUTO_INCREMENT,
  `ORCAMENTO` INT(10) NOT NULL COMMENT 'Pedido (principal.cad_orca.CODIGO)',
  `EMPRESA_ID` INT(10) NOT NULL DEFAULT 0 COMMENT 'Empresa do pedido (cad_orca.FILIAL)',
  `USUARIO_ID` INT(10) NOT NULL COMMENT 'Operador (publico.cad_vend.CODIGO)',
  `APELIDO` VARCHAR(20) NOT NULL DEFAULT '',
  `ESTACAO` VARCHAR(60) NOT NULL DEFAULT '' COMMENT 'Nome do computador',
  `ORIGEM` VARCHAR(20) NOT NULL DEFAULT 'SAX_SEPARACAO',
  `VERSAO_APP` VARCHAR(20) NOT NULL DEFAULT '',
  `INICIO` DATETIME NOT NULL,
  `FIM` DATETIME DEFAULT NULL,
  `RESULTADO` CHAR(1) NOT NULL DEFAULT 'A' COMMENT 'A = em andamento, I = separação completa, P = parcial, C = cancelada (sem gravar)',
  `LEITURAS` INT(10) NOT NULL DEFAULT 0 COMMENT 'Leituras aceitas',
  `OCORRENCIAS` INT(10) NOT NULL DEFAULT 0 COMMENT 'Leituras recusadas',
  PRIMARY KEY (`ID`),
  KEY `IDX_SEPARACAO_SESSAO_INICIO` (`INICIO`),
  KEY `IDX_SEPARACAO_SESSAO_USUARIO` (`USUARIO_ID`, `INICIO`),
  KEY `IDX_SEPARACAO_SESSAO_ORCAMENTO` (`ORCAMENTO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Sessões de separação por leitor (SAX Separação)';

CREATE TABLE IF NOT EXISTS `separacao_ocorrencia` (
  `ID` BIGINT(20) NOT NULL AUTO_INCREMENT,
  `SESSAO_ID` BIGINT(20) NOT NULL DEFAULT 0 COMMENT 'separacao_sessao.ID',
  `DATA_HORA` DATETIME NOT NULL,
  `ORCAMENTO` INT(10) NOT NULL,
  `EMPRESA_ID` INT(10) NOT NULL DEFAULT 0,
  `USUARIO_ID` INT(10) NOT NULL,
  `APELIDO` VARCHAR(20) NOT NULL DEFAULT '',
  `ESTACAO` VARCHAR(60) NOT NULL DEFAULT '',
  `TIPO` VARCHAR(30) NOT NULL COMMENT 'NAO_ENCONTRADO, FORA_DO_PEDIDO, ACIMA_DO_VENDIDO, LOTE_SERIE, PRODUTO_INATIVO, OUTRO',
  `CODIGO_LIDO` VARCHAR(60) NOT NULL DEFAULT '',
  `PRODUTO` INT(10) NOT NULL DEFAULT 0 COMMENT 'publico.cad_prod.CODIGO; 0 = código não encontrado',
  `SEQUENCIA` INT(10) NOT NULL DEFAULT 0 COMMENT 'Item do pedido (pro_orca.SEQUENCIA); 0 = fora do pedido',
  `QTDE_PEDIDO` DECIMAL(16,7) NOT NULL DEFAULT 0 COMMENT 'Quantidade vendida do item',
  `QTDE_SEPARADA` DECIMAL(16,7) NOT NULL DEFAULT 0 COMMENT 'Quantidade já separada antes da leitura',
  `FATOR_QTDE` DECIMAL(11,7) NOT NULL DEFAULT 1 COMMENT 'Fator da embalagem lida',
  `MENSAGEM` VARCHAR(255) NOT NULL DEFAULT '' COMMENT 'Mensagem mostrada ao operador',
  PRIMARY KEY (`ID`),
  KEY `IDX_SEPARACAO_OCORRENCIA_DATA` (`DATA_HORA`),
  KEY `IDX_SEPARACAO_OCORRENCIA_PRODUTO` (`PRODUTO`, `DATA_HORA`),
  KEY `IDX_SEPARACAO_OCORRENCIA_USUARIO` (`USUARIO_ID`, `DATA_HORA`),
  KEY `IDX_SEPARACAO_OCORRENCIA_ORCAMENTO` (`ORCAMENTO`),
  KEY `IDX_SEPARACAO_OCORRENCIA_SESSAO` (`SESSAO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Leituras recusadas na separação por leitor (SAX Separação)';
