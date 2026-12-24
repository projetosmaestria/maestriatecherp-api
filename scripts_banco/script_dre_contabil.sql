-- ==============================================================================
-- Contábil > DRE contábil no SAX Web (24/12/2026)
-- Tabelas: ${DB_PREFIX}_principal.contabil_dre_linha e contabil_dre_conta (novas)
--          ${DB_PREFIX}_principal.permissoes_funcoes (funções 167.05 e 167.06)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- As linhas do DRE são configuradas pelo cliente e valem para todas as empresas. Uma conta só pode estar em uma linha
-- (chave única). Sem chave estrangeira para o plano contábil: a API confere as contas ao gravar.
-- Nenhuma linha é criada aqui: a tela oferece o modelo pronto (art. 187 da Lei 6.404/1976).
--
-- Permissões: as mesmas linhas precisam estar no PERMISSOES.xml do desktop, depois de "Balanço patrimonial" (167.04).
-- Rode depois de script_balanco_patrimonial_permissao.sql.
-- Impacto no SAX desktop: nenhum; ele não lê estas tabelas.
-- Reexecutável: CREATE TABLE IF NOT EXISTS e INSERT IGNORE pela chave única ITEM_IDX.
-- ==============================================================================

SET NAMES utf8;
USE `${DB_PREFIX}_principal`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`contabil_dre_linha` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `SEQUENCIA` int(11) NOT NULL DEFAULT '0' COMMENT 'Ordem da linha no DRE',
  `TIPO` enum('CONTAS','SUBTOTAL') NOT NULL DEFAULT 'CONTAS' COMMENT 'CONTAS soma as contas da linha, SUBTOTAL soma as linhas de contas acima',
  `NOME` varchar(120) NOT NULL DEFAULT '' COMMENT 'Nome da linha',
  `DATA_CADASTRO` datetime DEFAULT NULL,
  `DATA_ALTERACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_DRE_LINHA_SEQUENCIA` (`SEQUENCIA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Contabil: linhas do DRE contabil (SAX Web)';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`contabil_dre_conta` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `ID_LINHA` int(11) DEFAULT NULL COMMENT 'contabil_dre_linha.ID',
  `ID_CONTA` int(11) DEFAULT NULL COMMENT 'plano_contabil.CODIGO (reduzido)',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_DRE_CONTA` (`ID_CONTA`),
  KEY `IDX_DRE_CONTA_LINHA` (`ID_LINHA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Contabil: contas de cada linha do DRE contabil (SAX Web)';

INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes`
    (`PERMISSOES_ITEM_ID`, `ITEM_CODIGO`, `ITEM_NOME`, `ITEM`, `ITEM_NUMERO`, `ITEM_IDX`, `NUMERO_LINHA_ARQUIVO`)
VALUES
    (0, '167', 'Relatório Balancete', 'DRE contábil', '05', '167.05', NULL),
    (0, '167', 'Relatório Balancete', 'Configurar o DRE contábil', '06', '167.06', NULL);

SELECT `ITEM_IDX`, `ITEM` FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` WHERE `ITEM_CODIGO` = '167' ORDER BY `ITEM_NUMERO`;
