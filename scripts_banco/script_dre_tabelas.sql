-- ==============================================================================
-- DRE Gerencial: modelos, blocos e variáveis (tabelas usadas só pelo SAX Web)
-- Tabelas: dre_variavel, dre_modelo, dre_modelo_bloco, dre_modelo_bloco_conta,
--          dre_modelo_bloco_formula (${DB_PREFIX}_financeiro)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Estrutura conforme os models da API (models/financeiro/dre_*.js). Executar uma única vez por
-- cliente: as tabelas são criadas só se ainda não existirem.
--
-- Vínculos:
--   - blocos pertencem ao modelo e contas/fórmulas pertencem ao bloco: excluídos junto (CASCADE),
--     a API regrava os blocos ao salvar o modelo e exclui o modelo contando com essa regra;
--   - a variável usada em um bloco não pode ser excluída (RESTRICT): a API responde 409 e o
--     caminho é inativá-la;
--   - o SAX desktop não grava nessas tabelas, então as chaves estrangeiras não conflitam com
--     o "0 = sem vínculo" do desktop.
-- COD_CONTABIL guarda o código do plano financeiro (${DB_PREFIX}_principal.plano_financeiro), que
-- fica em outro banco: sem chave estrangeira, a API valida ao gravar.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_financeiro`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_financeiro`.`dre_variavel` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `NOME` varchar(100) NOT NULL,
  `IDENTIFICADOR` varchar(50) NOT NULL COMMENT 'Nome usado nas fórmulas (ex.: cmv)',
  `DESCRICAO` text,
  `ATIVO` enum('S','N') NOT NULL DEFAULT 'S',
  `DATA_CADASTRO` datetime NOT NULL,
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `UNQ_DRE_VARIAVEL_IDENTIFICADOR` (`IDENTIFICADOR`),
  KEY `IDX_DRE_VARIAVEL_NOME` (`NOME`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_financeiro`.`dre_modelo` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `NOME` varchar(150) NOT NULL,
  `DESCRICAO` text,
  `ATIVO` enum('S','N') NOT NULL DEFAULT 'S',
  `DATA_CADASTRO` datetime NOT NULL,
  PRIMARY KEY (`CODIGO`),
  KEY `IDX_DRE_MODELO_NOME` (`NOME`),
  KEY `IDX_DRE_MODELO_ATIVO` (`ATIVO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_financeiro`.`dre_modelo_bloco` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `DRE_MODELO_ID` int(11) NOT NULL,
  `ORDEM` int(11) NOT NULL DEFAULT '1',
  `NOME` varchar(150) NOT NULL,
  `TIPO` varchar(20) NOT NULL COMMENT 'contas, variavel ou formula',
  `SINAL` char(1) NOT NULL DEFAULT '+',
  `DESTAQUE` char(1) NOT NULL DEFAULT 'N',
  `VARIAVEL_ID` int(11) DEFAULT NULL,
  `CONTAS` text COMMENT 'Cópia em JSON das contas (dre_modelo_bloco_conta)',
  `FORMULA` text COMMENT 'Cópia em JSON da fórmula (dre_modelo_bloco_formula)',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `UNQ_DRE_BLOCO_MODELO_ORDEM` (`DRE_MODELO_ID`, `ORDEM`),
  KEY `IDX_DRE_BLOCO_VARIAVEL` (`VARIAVEL_ID`),
  CONSTRAINT `FK_DRE_BLOCO_MODELO` FOREIGN KEY (`DRE_MODELO_ID`)
      REFERENCES `dre_modelo` (`CODIGO`) ON DELETE CASCADE,
  CONSTRAINT `FK_DRE_BLOCO_VARIAVEL` FOREIGN KEY (`VARIAVEL_ID`)
      REFERENCES `dre_variavel` (`CODIGO`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_financeiro`.`dre_modelo_bloco_conta` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `BLOCO_ID` int(11) NOT NULL,
  `COD_CONTABIL` varchar(50) NOT NULL COMMENT 'Código do plano financeiro',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `UNQ_DRE_BLOCO_CONTA` (`BLOCO_ID`, `COD_CONTABIL`),
  KEY `IDX_DRE_BLOCO_CONTA_COD` (`COD_CONTABIL`),
  CONSTRAINT `FK_DRE_BLOCO_CONTA_BLOCO` FOREIGN KEY (`BLOCO_ID`)
      REFERENCES `dre_modelo_bloco` (`CODIGO`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_financeiro`.`dre_modelo_bloco_formula` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `BLOCO_ID` int(11) NOT NULL,
  `BLOCO_ORDEM` int(11) NOT NULL COMMENT 'Ordem do bloco referenciado no mesmo modelo',
  `OPERADOR` char(1) NOT NULL DEFAULT '+',
  PRIMARY KEY (`CODIGO`),
  KEY `IDX_DRE_BLOCO_FORMULA_BLOCO` (`BLOCO_ID`),
  CONSTRAINT `FK_DRE_BLOCO_FORMULA_BLOCO` FOREIGN KEY (`BLOCO_ID`)
      REFERENCES `dre_modelo_bloco` (`CODIGO`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8;

-- Variável calculada pela API (GET /dre_variavel/cmv): a tela de variáveis é só de consulta
INSERT INTO `${DB_PREFIX}_financeiro`.`dre_variavel` (NOME, IDENTIFICADOR, DESCRICAO, ATIVO, DATA_CADASTRO)
SELECT 'CMV - Custo da mercadoria vendida', 'cmv',
       'Soma de quantidade x custo médio dos produtos das notas de venda do período (transações com plano financeiro que totaliza no resultado).',
       'S', NOW()
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`dre_variavel` WHERE IDENTIFICADOR = 'cmv');
