-- ==============================================================================
-- Integração SAX × ProJuris (contas a receber) no SAX Web (14/11/2026)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Levantamento e decisões: api/docs/projuris/README.md
--
--   1. integracao_projuris (principal)        uma configuração por empresa (chave única em EMPRESA_ID; repetidas:
--                                             fica a de menor ID, a que o desktop já usava)
--   2. pendencias_integracao (principal)      índice por integração e empresa (fila do ProJuris)
--   3. projuris_sincronizacao (principal)     NOVA, só da web: última execução e cursor de cada rotina por empresa
--   4. ct_receb_projuris (financeiro)         JSON em MEDIUMTEXT (o maior já passa de 16 KB), um vínculo por título e
--                                             um título por parcela do ProJuris (chaves únicas; repetidos removidos,
--                                             fica o de menor ID)
--   5. projuris_titulo_erro (financeiro)      NOVA, só da web: títulos do ProJuris que não puderam ser importados, com o motivo
--   6. projuris_diferenca (financeiro)        NOVA, só da web: diferenças da conferência SAX × ProJuris, para o usuário confirmar
--   7. Índices em PROJURIS_ID nos cadastros ligados (clientes, colaboradores, centros de custo, projetos, atividades,
--      planos financeiros, tipos de recebimento e contas movimento)
--   8. Permissões 433.106, 433.107 e 433.108 no catálogo (se faltarem; a 433.112 está em script_permissoes_catalogo_desktop.sql)
--
-- Impacto no SAX desktop: nenhum no funcionamento. As colunas e tabelas do desktop mantêm nome e tipo (só o JSON
-- passa de TEXT para MEDIUMTEXT); as chaves únicas recusam vínculo repetido, que o desktop nunca grava de propósito.
-- Sem chave estrangeira nova. Reexecutável (CREATE TABLE IF NOT EXISTS; índices e colunas conferidos antes).
-- ==============================================================================

SET NAMES utf8;

-- 1. integracao_projuris: uma por empresa --------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;

DELETE i1 FROM `${DB_PREFIX}_principal`.`integracao_projuris` i1
  JOIN `${DB_PREFIX}_principal`.`integracao_projuris` i2
    ON i2.`EMPRESA_ID` = i1.`EMPRESA_ID`
   AND i2.`ID` < i1.`ID`;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_projuris' AND INDEX_NAME = 'UNQ_INTEGRACAO_PROJURIS_EMPRESA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_projuris` ADD UNIQUE KEY `UNQ_INTEGRACAO_PROJURIS_EMPRESA` (`EMPRESA_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 2. pendencias_integracao: índice da fila por integração ------------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'pendencias_integracao' AND INDEX_NAME = 'IDX_PENDENCIAS_INTEGRACAO_API');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`pendencias_integracao` ADD INDEX `IDX_PENDENCIAS_INTEGRACAO_API` (`API`, `EMPRESA_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 3. Controle das rotinas da integração (só SAX Web) ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`projuris_sincronizacao` (
  `EMPRESA_ID` int(10) NOT NULL,
  `TIPO` varchar(20) NOT NULL COMMENT 'UNIDADES, CLIENTES, TITULOS, CONFERENCIA, FILA',
  `CURSOR_DATA` datetime DEFAULT NULL COMMENT 'Até quando já foi buscado (a próxima busca recomeça daqui, com folga)',
  `CURSOR_TEXTO` varchar(100) NOT NULL DEFAULT '' COMMENT 'Posição da rotina em partes (ex.: último título conferido)',
  `ULTIMA_EXECUCAO` datetime DEFAULT NULL,
  `ULTIMO_SUCESSO` datetime DEFAULT NULL,
  `SITUACAO` char(1) NOT NULL DEFAULT 'O' COMMENT 'E = executando, O = concluída, F = falhou',
  `MENSAGEM` text,
  `PROCESSADOS` int(11) NOT NULL DEFAULT '0',
  `ERROS` int(11) NOT NULL DEFAULT '0',
  `DURACAO_MS` int(11) NOT NULL DEFAULT '0',
  PRIMARY KEY (`EMPRESA_ID`, `TIPO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='ProJuris: última execução e cursor das rotinas por empresa (SAX Web)';

-- 8. Permissões do desktop usadas pela web (433.112 em script_permissoes_catalogo_desktop.sql) -------------------------
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT 0, '433', '', 'Sincronizar Clientes ProJuris', '106', '433.106', NULL FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` WHERE ITEM_IDX = '433.106');
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT 0, '433', '', 'Sincronizar Contas a Receber ProJuris', '107', '433.107', NULL FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` WHERE ITEM_IDX = '433.107');
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT 0, '433', '', 'Dados ProJuris', '108', '433.108', NULL FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` WHERE ITEM_IDX = '433.108');

-- 7. Índices em PROJURIS_ID (principal) -----------------------------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'centro_custo' AND INDEX_NAME = 'IDX_CENTRO_CUSTO_PROJURIS');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`centro_custo` ADD INDEX `IDX_CENTRO_CUSTO_PROJURIS` (`PROJURIS_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'plano_financeiro' AND INDEX_NAME = 'IDX_PLANO_FINANCEIRO_PROJURIS');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`plano_financeiro` ADD INDEX `IDX_PLANO_FINANCEIRO_PROJURIS` (`PROJURIS_ID`(20))',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 4. ct_receb_projuris -------------------------------------------------------------------------------------------------
USE `${DB_PREFIX}_financeiro`;

SET @tipo := (SELECT DATA_TYPE FROM information_schema.COLUMNS
               WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'ct_receb_projuris' AND COLUMN_NAME = 'JSON');
SET @sql := IF(@tipo = 'text',
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`ct_receb_projuris` MODIFY `JSON` MEDIUMTEXT NULL COMMENT ''Título como veio do ProJuris (receita-despesa)''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

DELETE p1 FROM `${DB_PREFIX}_financeiro`.`ct_receb_projuris` p1
  JOIN `${DB_PREFIX}_financeiro`.`ct_receb_projuris` p2
    ON p2.`CONTA_RECEBER_ID` = p1.`CONTA_RECEBER_ID`
   AND p2.`ID` < p1.`ID`;

DELETE p1 FROM `${DB_PREFIX}_financeiro`.`ct_receb_projuris` p1
  JOIN `${DB_PREFIX}_financeiro`.`ct_receb_projuris` p2
    ON p2.`PROJURIS_ID` = p1.`PROJURIS_ID`
   AND p2.`PARCELA_PROJURIS_ID` = p1.`PARCELA_PROJURIS_ID`
   AND p2.`ID` < p1.`ID`;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'ct_receb_projuris' AND INDEX_NAME = 'UNQ_CT_RECEB_PROJURIS_CONTA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`ct_receb_projuris` ADD UNIQUE KEY `UNQ_CT_RECEB_PROJURIS_CONTA` (`CONTA_RECEBER_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'ct_receb_projuris' AND INDEX_NAME = 'UNQ_CT_RECEB_PROJURIS_PARCELA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`ct_receb_projuris` ADD UNIQUE KEY `UNQ_CT_RECEB_PROJURIS_PARCELA` (`PROJURIS_ID`, `PARCELA_PROJURIS_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 5. Títulos do ProJuris que não puderam ser importados (só SAX Web) --------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_financeiro`.`projuris_titulo_erro` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Empresa da integração que buscou o título',
  `PROJURIS_ID` int(11) NOT NULL COMMENT 'codigoReceitaDespesa',
  `PARCELA_PROJURIS_ID` int(11) NOT NULL DEFAULT '0' COMMENT 'codigoPagamento (0 = o título inteiro)',
  `IDENTIFICADOR` varchar(60) NOT NULL DEFAULT '',
  `VALOR` decimal(15,2) NOT NULL DEFAULT '0.00',
  `VENCIMENTO` date DEFAULT NULL,
  `MOTIVO` text,
  `TENTATIVAS` int(11) NOT NULL DEFAULT '1',
  `PRIMEIRA_OCORRENCIA` datetime DEFAULT NULL,
  `ULTIMA_OCORRENCIA` datetime DEFAULT NULL,
  `SITUACAO` char(1) NOT NULL DEFAULT 'P' COMMENT 'P = pendente, R = resolvido (importado depois)',
  `RESOLVIDO_EM` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PROJURIS_TITULO_ERRO` (`PROJURIS_ID`, `PARCELA_PROJURIS_ID`),
  KEY `IDX_PROJURIS_TITULO_ERRO_SITUACAO` (`SITUACAO`, `ULTIMA_OCORRENCIA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='ProJuris: títulos que a importação não conseguiu gravar e o motivo (SAX Web)';

-- 6. Diferenças da conferência SAX × ProJuris (só SAX Web; nada é excluído do SAX) -----------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_financeiro`.`projuris_diferenca` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `CONTA_RECEBER_ID` int(10) NOT NULL,
  `PROJURIS_ID` int(11) NOT NULL DEFAULT '0',
  `PARCELA_PROJURIS_ID` int(11) NOT NULL DEFAULT '0',
  `TIPO` varchar(30) NOT NULL COMMENT 'NAO_ENCONTRADO, PARCELA_REMOVIDA, BAIXADO_PROJURIS, VALOR, VENCIMENTO',
  `VALOR_SAX` decimal(15,2) DEFAULT NULL,
  `VALOR_PROJURIS` decimal(15,2) DEFAULT NULL,
  `VENCIMENTO_SAX` date DEFAULT NULL,
  `VENCIMENTO_PROJURIS` date DEFAULT NULL,
  `DETALHE` varchar(500) NOT NULL DEFAULT '',
  `SITUACAO` char(1) NOT NULL DEFAULT 'P' COMMENT 'P = a conferir, C = confirmada pelo usuário, R = resolvida (sumiu na conferência seguinte)',
  `DETECTADA_EM` datetime DEFAULT NULL,
  `ATUALIZADA_EM` datetime DEFAULT NULL,
  `CONFIRMADA_EM` datetime DEFAULT NULL,
  `CONFIRMADA_POR` int(10) DEFAULT NULL,
  `OBSERVACAO` varchar(500) NOT NULL DEFAULT '',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PROJURIS_DIFERENCA` (`CONTA_RECEBER_ID`, `TIPO`),
  KEY `IDX_PROJURIS_DIFERENCA_SITUACAO` (`SITUACAO`, `EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='ProJuris: diferenças da conferência dos títulos, para o usuário confirmar (SAX Web)';

-- 7. Índices em PROJURIS_ID (financeiro) ----------------------------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'tip_rece' AND INDEX_NAME = 'IDX_TIP_RECE_PROJURIS');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`tip_rece` ADD INDEX `IDX_TIP_RECE_PROJURIS` (`PROJURIS_ID`(30))',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'ct_mvto' AND INDEX_NAME = 'IDX_CT_MVTO_PROJURIS');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`ct_mvto` ADD INDEX `IDX_CT_MVTO_PROJURIS` (`PROJURIS_ID`(20))',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 7. Índices em PROJURIS_ID (publico) -------------------------------------------------------------------------------
USE `${DB_PREFIX}_publico`;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_clie' AND INDEX_NAME = 'IDX_CAD_CLIE_PROJURIS');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`cad_clie` ADD INDEX `IDX_CAD_CLIE_PROJURIS` (`PROJURIS_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_vend' AND INDEX_NAME = 'IDX_CAD_VEND_PROJURIS');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`cad_vend` ADD INDEX `IDX_CAD_VEND_PROJURIS` (`PROJURIS_ID`(20))',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'projeto' AND INDEX_NAME = 'IDX_PROJETO_PROJURIS');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`projeto` ADD INDEX `IDX_PROJETO_PROJURIS` (`PROJURIS_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'projeto_atividades' AND INDEX_NAME = 'IDX_PROJETO_ATIVIDADES_PROJURIS');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`projeto_atividades` ADD INDEX `IDX_PROJETO_ATIVIDADES_PROJURIS` (`PROJURIS_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
