-- ==============================================================================
-- Novidades do SAX Web (modal ao entrar num módulo) — SAX Web
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Funcionalidade ou tela nova aparece em um modal quando o usuário entra no módulo dela, com descrição, link da wiki
-- e de 1 a 3 prints, de DATA_INICIO até DATA_FIM (no dia seguinte ao fim já não aparece). Correções não entram.
-- Origem M = cadastrada em Parâmetros e Configurações > Novidades (só desta empresa); X = Xkey, copiada pela API
-- da pasta novidades/ do repositório (todas as empresas). Regras em services/geral/novidade.js.
--
--   1. novidade               a novidade (título, descrição, link da wiki, módulo do menu do SAX Web, período)
--   2. novidade_imagem        os prints (1 a 3, MEDIUMBLOB, até 2 MB cada, na ordem de exibição)
--   3. novidade_visualizacao  quem já viu (o modal mostra só o que o usuário ainda não viu)
--
-- As chaves estrangeiras são só entre essas tabelas (o desktop não grava nelas): excluir a novidade exclui os prints
-- e os vistos. USUARIO_ID (cad_vend) fica sem chave, como no resto do sistema.
-- Impacto no SAX desktop: nenhum (tabelas novas, só do SAX Web). A API cria as mesmas tabelas sozinha na primeira
-- abertura de cada empresa (services/geral/novidade.js, DDL): mantenha os dois iguais.
-- Reexecutável: cada tabela só é criada se ainda não existir.
-- Versão do desktop: versao_sax/script_novidades.sql.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_publico`;

-- 1. Novidade ----------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `novidade` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `ORIGEM` CHAR(1) NOT NULL DEFAULT 'M' COMMENT 'M = cadastrada na tela Novidades, X = Xkey (pasta novidades da API)',
  `CHAVE` VARCHAR(100) NULL DEFAULT NULL COMMENT 'Pasta da novidade da Xkey (ORIGEM X)',
  `VERSAO_CATALOGO` CHAR(32) NOT NULL DEFAULT '' COMMENT 'MD5 dos arquivos da novidade da Xkey (regravada quando muda)',
  `TITULO` VARCHAR(120) NOT NULL,
  `DESCRICAO` TEXT NOT NULL,
  `LINK_WIKI` VARCHAR(255) NOT NULL DEFAULT '',
  `MODULO` INT(11) NOT NULL DEFAULT 0 COMMENT 'Modulo do menu do SAX Web (0 = todos)',
  `DATA_INICIO` DATE NOT NULL COMMENT 'Primeiro dia em que aparece',
  `DATA_FIM` DATE NOT NULL COMMENT 'Ultimo dia em que aparece',
  `ATIVO` CHAR(1) NOT NULL DEFAULT 'S',
  `CRIADO_POR` INT(10) NOT NULL DEFAULT 0,
  `CRIADO_EM` DATETIME NULL DEFAULT NULL,
  `ALTERADO_POR` INT(10) NOT NULL DEFAULT 0,
  `ALTERADO_EM` DATETIME NULL DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_NOVIDADE_CHAVE` (`CHAVE`),
  KEY `IDX_NOVIDADE_PERIODO` (`DATA_INICIO`, `DATA_FIM`),
  KEY `IDX_NOVIDADE_MODULO` (`MODULO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: novidades mostradas ao entrar no modulo';

-- 2. Prints ------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `novidade_imagem` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `NOVIDADE_ID` INT(11) NOT NULL,
  `ORDEM` TINYINT(4) NOT NULL DEFAULT 1,
  `NOME` VARCHAR(150) NOT NULL DEFAULT '',
  `TIPO` VARCHAR(40) NOT NULL DEFAULT '' COMMENT 'image/png, image/jpeg, image/webp ou image/gif',
  `TAMANHO` INT(11) NOT NULL DEFAULT 0 COMMENT 'Bytes',
  `CONTEUDO` MEDIUMBLOB NOT NULL COMMENT 'Print (ate 2 MB, conferido pela API)',
  PRIMARY KEY (`ID`),
  KEY `IDX_NOVIDADE_IMAGEM` (`NOVIDADE_ID`, `ORDEM`),
  CONSTRAINT `FK_NOVIDADE_IMAGEM` FOREIGN KEY (`NOVIDADE_ID`) REFERENCES `novidade` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: prints das novidades (1 a 3)';

-- 3. Quem já viu -------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `novidade_visualizacao` (
  `NOVIDADE_ID` INT(11) NOT NULL,
  `USUARIO_ID` INT(10) NOT NULL COMMENT 'cad_vend.CODIGO',
  `VISTO_EM` DATETIME NOT NULL,
  PRIMARY KEY (`USUARIO_ID`, `NOVIDADE_ID`),
  KEY `IDX_NOVIDADE_VISUALIZACAO` (`NOVIDADE_ID`),
  CONSTRAINT `FK_NOVIDADE_VISUALIZACAO` FOREIGN KEY (`NOVIDADE_ID`) REFERENCES `novidade` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: quem ja viu cada novidade';
