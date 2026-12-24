-- ==============================================================================
-- Gerador de relatórios do SAX Web (Meus relatórios) - 24/12/2026
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Análise e decisões: api/docs/gerador_relatorios/01_analise.md
--
--   principal.relatorio_personalizado            tabela nova: relatórios montados pelos usuários
--   principal.relatorio_personalizado_execucao   tabela nova: execuções (duração, linhas e situação), apagadas em 90 dias
--   permissão 1071 - Meus relatórios: 01 Consultar, 02 Novo, 03 Alterar, 04 Excluir, 05 Exportar, 06 Compartilhar com
--   todos, 07 Agendar envio (etapa 3), ao lado da 065 em cada módulo que a tem. Ninguém recebe a permissão: supervisores
--   já têm acesso total. O relatório exige também a permissão da tela de origem dos dados.
--
-- DEFINICAO guarda chaves do catálogo da API (fonte, colunas, filtros, grupos, totais e ordem) em JSON, nunca SQL.
-- USUARIO_ID = cad_vend.CODIGO (banco público): sem chave estrangeira entre bancos; a API valida.
-- Impacto no SAX desktop: nenhum (ele não lê estas tabelas; publico.relatorio, dos modelos FastReport, é outra).
-- Reexecutável. Rodar depois do script_motoristas_caixas_permissoes.sql.
-- ==============================================================================

SET NAMES utf8;
USE `${DB_PREFIX}_principal`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`relatorio_personalizado` (
  `ID` INT(10) NOT NULL AUTO_INCREMENT,
  `NOME` VARCHAR(80) NOT NULL,
  `DESCRICAO` VARCHAR(250) NULL DEFAULT NULL,
  `FONTE` VARCHAR(40) NOT NULL COMMENT 'Fonte de dados na API (ex.: contas_receber)',
  `DEFINICAO` MEDIUMTEXT NOT NULL COMMENT 'Colunas, filtros, grupos, totais e ordem em JSON',
  `COMPARTILHADO` ENUM('N','S') NOT NULL DEFAULT 'N' COMMENT 'S = para todos os usuarios',
  `ATIVO` ENUM('S','N') NOT NULL DEFAULT 'S',
  `USUARIO_ID` INT(10) NOT NULL COMMENT 'Dono (cad_vend.CODIGO)',
  `DATA_CADASTRO` DATETIME NOT NULL,
  `DATA_ALTERACAO` DATETIME NOT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_RELATORIO_PERSONALIZADO_NOME` (`USUARIO_ID`, `NOME`),
  KEY `IDX_RELATORIO_PERSONALIZADO_COMPARTILHADO` (`COMPARTILHADO`, `ATIVO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Gerador de relatorios do SAX Web: relatorios dos usuarios';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`relatorio_personalizado_execucao` (
  `ID` INT(10) NOT NULL AUTO_INCREMENT,
  `RELATORIO_ID` INT(10) NULL DEFAULT NULL COMMENT 'Nulo = nao salvo ou excluido',
  `FONTE` VARCHAR(40) NOT NULL,
  `USUARIO_ID` INT(10) NOT NULL COMMENT 'cad_vend.CODIGO',
  `INICIO` DATETIME NOT NULL,
  `DURACAO_MS` INT(10) NOT NULL DEFAULT 0,
  `LINHAS` INT(10) NOT NULL DEFAULT 0,
  `ORIGEM` ENUM('TELA','EXPORTACAO','AGENDAMENTO') NOT NULL DEFAULT 'TELA',
  `SITUACAO` ENUM('CONCLUIDA','CANCELADA_POR_TEMPO','ERRO') NOT NULL DEFAULT 'CONCLUIDA',
  PRIMARY KEY (`ID`),
  KEY `IDX_RELATORIO_EXECUCAO_RELATORIO` (`RELATORIO_ID`),
  KEY `IDX_RELATORIO_EXECUCAO_INICIO` (`INICIO`),
  CONSTRAINT `FK_RELATORIO_EXECUCAO_RELATORIO` FOREIGN KEY (`RELATORIO_ID`)
    REFERENCES `relatorio_personalizado` (`ID`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Gerador de relatorios do SAX Web: execucoes';

-- PERMISSÃO 1071 - Meus relatórios (em cada módulo que tem a 065 - Monitoramento de usuários)
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1071 - Meus relatórios'), '1071', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '065'
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1071' AND x.modulo_id = i.modulo_id)
 GROUP BY i.modulo_id;
-- Um comando por função: comparar com uma lista em UNION mistura latin1 e utf8 e o MySQL recusa
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1071', 'Meus relatórios', 'Consultar', '01', '1071.01', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1071.01');
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1071', 'Meus relatórios', 'Novo', '02', '1071.02', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1071.02');
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1071', 'Meus relatórios', 'Alterar', '03', '1071.03', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1071.03');
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1071', 'Meus relatórios', 'Excluir', '04', '1071.04', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1071.04');
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1071', 'Meus relatórios', 'Exportar', '05', '1071.05', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1071.05');
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1071', 'Meus relatórios', 'Compartilhar com todos', '06', '1071.06', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1071.06');
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1071', 'Meus relatórios', 'Agendar envio', '07', '1071.07', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1071.07');
