-- ==============================================================================
-- Contábil > Demonstrativo anual no SAX Web (12/12/2026)
-- Tabelas: ${DB_PREFIX}_principal.contabil_demonstrativo_linha e contabil_demonstrativo_conta (novas)
--          ${DB_PREFIX}_principal.permissoes_funcoes (função 169.03)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- O desktop (CONTABIL/forms_relatorio/u_relDemonstrativoAnualCondominio.pas, feito para o ALAC) fixava no código as
-- contas e as linhas de líquido e subtotal do demonstrativo. No SAX Web as linhas são configuradas pelo cliente em
-- Contábil > Linhas do demonstrativo anual:
--   contabil_demonstrativo_linha  — uma linha por registro, na ordem de SEQUENCIA:
--                                   TIPO C contas, L líquido (soma das QTDE_LINHAS linhas de contas acima),
--                                   S subtotal (acumulado), I informativa (depois do total, fora dele)
--   contabil_demonstrativo_conta  — as contas do plano contábil (plano_contabil.CODIGO) das linhas C e I;
--                                   uma conta só pode estar em uma linha (chave única em ID_CONTA)
-- Nenhuma linha é criada: os códigos das contas do desktop só valiam na base do ALAC.
--
-- Permissão: função 169.03 (Configurar o demonstrativo anual) no fim do item 169 (Previsão e Realização de receitas e
-- despesas), que já tem 169.01 (Lançamentos) e 169.02 (Relatórios, que também emite o demonstrativo). A mesma linha
-- foi incluída no Resources/Permissoes/PERMISSOES.xml do desktop (newsax), na ordem do número.
--
-- Impacto no SAX desktop: nenhum; ele não lê as tabelas novas e continua com o relatório próprio.
-- Reexecutável: CREATE TABLE IF NOT EXISTS e INSERT IGNORE pela chave única ITEM_IDX.
-- ==============================================================================

SET NAMES utf8;
USE `${DB_PREFIX}_principal`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`contabil_demonstrativo_linha` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `SEQUENCIA` int(11) NOT NULL DEFAULT '0' COMMENT 'Ordem da linha no demonstrativo',
  `TIPO` char(1) NOT NULL DEFAULT 'C' COMMENT 'C contas, L liquido das linhas acima, S subtotal acumulado, I informativa (fora do total)',
  `NOME` varchar(80) DEFAULT NULL COMMENT 'Nome da linha (vazio nas linhas de contas = nome da primeira conta)',
  `QTDE_LINHAS` int(11) DEFAULT NULL COMMENT 'So no liquido: quantas linhas de contas acima ele soma',
  `DATA_CADASTRO` datetime DEFAULT NULL,
  `DATA_ALTERACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_DEMONSTRATIVO_LINHA_SEQUENCIA` (`SEQUENCIA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Contabil: linhas do demonstrativo anual (SAX Web)';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`contabil_demonstrativo_conta` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `ID_LINHA` int(11) DEFAULT NULL COMMENT 'contabil_demonstrativo_linha.ID',
  `ID_CONTA` int(11) DEFAULT NULL COMMENT 'plano_contabil.CODIGO (reduzido)',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_DEMONSTRATIVO_CONTA` (`ID_CONTA`),
  KEY `IDX_DEMONSTRATIVO_CONTA_LINHA` (`ID_LINHA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Contabil: contas de cada linha do demonstrativo anual (SAX Web)';

INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes`
    (`PERMISSOES_ITEM_ID`, `ITEM_CODIGO`, `ITEM_NOME`, `ITEM`, `ITEM_NUMERO`, `ITEM_IDX`, `NUMERO_LINHA_ARQUIVO`)
VALUES
    (0, '169', 'Previsão e Realização de receitas e despesas', 'Configurar o demonstrativo anual', '03', '169.03', NULL);

SELECT `ITEM_IDX`, `ITEM` FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` WHERE `ITEM_CODIGO` = '169' ORDER BY `ITEM_NUMERO`;
