-- ==============================================================================
-- Fechamento do mês fiscal (docs/contador/01_decisoes.md, etapa 5, entrega 2)
-- Banco alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad). Reexecutável.
--
-- Tabelas novas em ${DB_PREFIX}_principal:
--   fiscal_fechamento            um registro por empresa e mês, ABERTO ou FECHADO;
--   fiscal_fechamento_evento     cada fechamento e reabertura, com o motivo e as pendências confirmadas;
--   fiscal_fechamento_documento  foto das notas e dos CT-e do mês no último fechamento.
-- FILIAL e DOCUMENTO sem chave estrangeira: a foto precisa continuar existindo depois que a nota é excluída.
--
-- Permissão 1074 - Fechamento do mês fiscal (01 Consultar, 02 Fechar, 03 Reabrir), ao lado da 383. Os grupos prontos do contador
-- recebem Consultar, e o "Contador (fiscal)" também Fechar. Reabrir ninguém recebe: fica com o supervisor até ser liberada.
-- Quem já é contador recebe pelos grupos: em Colaboradores > Permissões de acesso, aplique o grupo de novo.
--
-- Ordem: depois do script_motoristas_caixas_permissoes.sql e do script_acesso_contador.sql.
-- Impacto no SAX desktop: nenhum. Ele não lê as tabelas e continua gravando nota em mês fechado; a tela mostra o que mudou.
-- Sem o script, nenhum mês fica fechado e tudo funciona como antes.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

CREATE TABLE IF NOT EXISTS `fiscal_fechamento` (
  `ID` INT(10) NOT NULL AUTO_INCREMENT,
  `FILIAL` INT(10) NOT NULL COMMENT 'empresas.FILIAL',
  `COMPETENCIA` DATE NOT NULL COMMENT 'Primeiro dia do mes',
  `SITUACAO` ENUM('ABERTO','FECHADO') NOT NULL DEFAULT 'ABERTO',
  `USUARIO_ID` INT(10) NULL DEFAULT NULL COMMENT 'Quem fechou por ultimo (cad_vend.CODIGO)',
  `DATA_FECHAMENTO` DATETIME NULL DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_FISCAL_FECHAMENTO` (`FILIAL`, `COMPETENCIA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SAX Web: mes fiscal fechado por empresa';

CREATE TABLE IF NOT EXISTS `fiscal_fechamento_evento` (
  `ID` INT(10) NOT NULL AUTO_INCREMENT,
  `FECHAMENTO_ID` INT(10) NOT NULL,
  `TIPO` ENUM('FECHAMENTO','REABERTURA') NOT NULL,
  `USUARIO_ID` INT(10) NULL DEFAULT NULL COMMENT 'cad_vend.CODIGO',
  `DATA_EVENTO` DATETIME NOT NULL,
  `MOTIVO` VARCHAR(500) NULL DEFAULT NULL COMMENT 'Motivo da reabertura',
  `DETALHES` TEXT NULL COMMENT 'JSON: pendencias confirmadas ao fechar, SPED ja transmitido ao reabrir',
  PRIMARY KEY (`ID`),
  KEY `IDX_FECHAMENTO_EVENTO` (`FECHAMENTO_ID`),
  CONSTRAINT `FK_FECHAMENTO_EVENTO` FOREIGN KEY (`FECHAMENTO_ID`) REFERENCES `fiscal_fechamento` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SAX Web: fechamentos e reaberturas do mes fiscal';

CREATE TABLE IF NOT EXISTS `fiscal_fechamento_documento` (
  `FECHAMENTO_ID` INT(10) NOT NULL,
  `ORIGEM` ENUM('NOTA','CTE') NOT NULL,
  `DOCUMENTO` INT(10) UNSIGNED NOT NULL COMMENT 'cad_nf.CODIGO ou cad_cte.ID_CTE, conforme a ORIGEM',
  `NUMERO` INT(10) NOT NULL,
  `SERIE` VARCHAR(10) NOT NULL DEFAULT '',
  `DATA_SAIDA_ENTRADA` DATE NOT NULL,
  `CANCELADO` ENUM('N','S') NOT NULL DEFAULT 'N',
  `TOTAL` DECIMAL(15,2) NOT NULL DEFAULT '0.00',
  `ICMS` DECIMAL(15,2) NOT NULL DEFAULT '0.00',
  `ICMS_ST` DECIMAL(15,2) NOT NULL DEFAULT '0.00',
  `IPI` DECIMAL(15,2) NOT NULL DEFAULT '0.00',
  `ITENS` INT(10) NOT NULL DEFAULT '0' COMMENT 'Quantidade de produtos e servicos',
  `RESUMO_ITENS` BIGINT(20) NOT NULL DEFAULT '0' COMMENT 'Soma do CRC32 de produto, quantidade, CFOP, CST e tributos de cada item',
  PRIMARY KEY (`FECHAMENTO_ID`, `ORIGEM`, `DOCUMENTO`),
  CONSTRAINT `FK_FECHAMENTO_DOCUMENTO` FOREIGN KEY (`FECHAMENTO_ID`) REFERENCES `fiscal_fechamento` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SAX Web: notas e CT-e do mes no ultimo fechamento';

-- Permissão 1074 - Fechamento do mês fiscal
ALTER TABLE `${DB_PREFIX}_principal`.`permissoes_funcoes` MODIFY `ITEM_CODIGO` varchar(4) NOT NULL DEFAULT '0';

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1074 - Fechamento do mês fiscal'), '1074', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '383'
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1074')
 LIMIT 1;

-- NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web, não vêm do arquivo do desktop
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT 0, '1074', 'Fechamento do mês fiscal', 'Consultar', '01', '1074.01', NULL FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1074.01');

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT 0, '1074', 'Fechamento do mês fiscal', 'Fechar', '02', '1074.02', NULL FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1074.02');

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT 0, '1074', 'Fechamento do mês fiscal', 'Reabrir', '03', '1074.03', NULL FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1074.03');

-- Grupos prontos do contador (script_acesso_contador.sql)
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_grupo_usuario` (GRUPO_USUARIO_ID, OPCOES)
SELECT g.ID, f.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`grupo_usuario` g
  JOIN `${DB_PREFIX}_principal`.`permissoes_funcoes` f
    ON f.ITEM_IDX = '1074.01' OR (f.ITEM_IDX = '1074.02' AND LOWER(TRIM(g.DESCRICAO)) = 'contador (fiscal)')
 WHERE LOWER(TRIM(g.DESCRICAO)) IN ('contador (consulta)', 'contador (fiscal)')
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_grupo_usuario` p WHERE p.GRUPO_USUARIO_ID = g.ID AND p.OPCOES = f.ITEM_IDX);

-- Conferência
SELECT f.ITEM_IDX, f.ITEM, COUNT(p.OPCOES) grupos
  FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` f LEFT JOIN `${DB_PREFIX}_principal`.`permissoes_grupo_usuario` p ON p.OPCOES = f.ITEM_IDX
 WHERE f.ITEM_CODIGO = '1074' GROUP BY f.ITEM_IDX, f.ITEM ORDER BY f.ITEM_IDX;
