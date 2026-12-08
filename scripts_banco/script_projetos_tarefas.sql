-- ==============================================================================
-- Gestão de projetos — etapa 1: tarefas do projeto (responsável, auxiliares, interessados, subtarefas, marcos e
-- dependências), linha do tempo da tarefa e permissões do módulo.
-- Levantamento e decisões aprovadas em 08/12/2026: api/docs/projetos/gestao_projetos_levantamento.md e
-- api/docs/projetos/gestao_projetos_decisoes.md (controllers/geral/projeto_tarefa.js).
--
-- Banco alvo: MySQL 5.6+ — troque ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad).
-- Reexecutável: CREATE TABLE IF NOT EXISTS e permissões com NOT EXISTS.
--
-- Tabelas novas (${DB_PREFIX}_publico, ao lado de projeto e projeto_atividades), usadas só pelo SAX Web:
--   projeto_tarefa             tarefa, subtarefa (PAI_ID, até 3 níveis) ou marco (TIPO = 'M') de um projeto
--   projeto_tarefa_pessoa      auxiliares (PAPEL = 'A', com horas alocadas) e interessados (PAPEL = 'I') da tarefa
--   projeto_tarefa_dependencia predecessoras da tarefa (TI término→início, II, TT, IT) com defasagem em dias
--   projeto_registro           linha do tempo da tarefa/projeto: eventos automáticos (criada, situação, responsável,
--                              prazo, pessoas, dependência, liberada) e, na etapa 2, comentários e anexos
-- Sem chave estrangeira para projeto, projeto_atividades e cad_vend (o desktop grava 0 para "sem vínculo"; a API
-- confere os códigos e responde 422). Chaves estrangeiras só entre as tabelas novas, com ON DELETE CASCADE.
--
-- Permissões (${DB_PREFIX}_principal), no menu Gerenciamento de Projeto > Cadastro, ao lado da 408:
--   1045 - Tarefas de projeto: 01 Consultar, 02 Novo, 03 Alterar, 04 Excluir, 05 Relatórios,
--          06 Alterar tarefas de outros, 07 Ver todos os projetos
--   1046 - Apontamento de horas: 01 Lançar as próprias, 02 Lançar para outros, 03 Aprovar, 04 Ver custo,
--          05 Reabrir período, 06 Relatórios (usadas a partir da etapa 3)
--   1047 - Custo e capacidade da equipe: 01 Consultar, 02 Alterar (usadas a partir da etapa 3)
--   1023 - Projetos (obras), funções novas no fim: 06 Modelos de projeto, 07 Linha de base, 08 Portal do cliente
-- Também no PERMISSOES.xml e no PROJETOS-TREEVIEW.TRV / FINANCEIRO-TREEVIEW.TRV do desktop (newsax).
--
-- Impacto no desktop: nenhum (só tabelas novas e catálogo de permissões).
-- ==============================================================================

SET NAMES utf8mb4;

USE `${DB_PREFIX}_publico`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_publico`.`projeto_tarefa` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PROJETO_ID` int(10) NOT NULL COMMENT 'publico.projeto.ID_PROJETO',
  `ATIVIDADE_ID` int(10) DEFAULT NULL COMMENT 'publico.projeto_atividades.ID_ATIVIDADE (fase), opcional',
  `PAI_ID` int(10) DEFAULT NULL COMMENT 'Tarefa-mãe (subtarefa), até 3 níveis',
  `TIPO` char(1) NOT NULL DEFAULT 'T' COMMENT 'T = tarefa, M = marco',
  `TITULO` varchar(200) NOT NULL,
  `DESCRICAO` text,
  `RESPONSAVEL_ID` int(10) DEFAULT NULL COMMENT 'publico.cad_vend.CODIGO',
  `PRIORIDADE` tinyint(1) NOT NULL DEFAULT '2' COMMENT '1 baixa, 2 normal, 3 alta, 4 urgente',
  `SITUACAO` char(1) NOT NULL DEFAULT 'A' COMMENT 'A a fazer, E em andamento, I impedida, R em revisão, C concluída, X cancelada',
  `ORDEM` int(10) NOT NULL DEFAULT '0' COMMENT 'Posição entre as irmãs',
  `INICIO_PREVISTO` date DEFAULT NULL,
  `FIM_PREVISTO` date DEFAULT NULL,
  `INICIO_REAL` date DEFAULT NULL,
  `FIM_REAL` date DEFAULT NULL,
  `HORAS_PREVISTAS` decimal(9,2) DEFAULT NULL,
  `PERCENTUAL` decimal(5,2) NOT NULL DEFAULT '0.00' COMMENT 'Concluído (%): informado na tarefa sem subtarefas, calculado nas demais',
  `VISIVEL_CLIENTE` char(1) NOT NULL DEFAULT 'N' COMMENT 'Aparece no portal do cliente (etapa 7)',
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Quem criou',
  `DATA_CADASTRO` datetime NOT NULL,
  `ALTERADO_POR` int(10) DEFAULT NULL,
  `DATA_ALTERACAO` datetime DEFAULT NULL,
  `VERSAO` int(10) NOT NULL DEFAULT '1' COMMENT 'Conferida na alteração (gravação simultânea)',
  PRIMARY KEY (`ID`),
  KEY `IDX_PROJETO_TAREFA_PROJETO` (`PROJETO_ID`, `PAI_ID`, `ORDEM`),
  KEY `IDX_PROJETO_TAREFA_RESPONSAVEL` (`RESPONSAVEL_ID`, `SITUACAO`),
  KEY `IDX_PROJETO_TAREFA_ATIVIDADE` (`ATIVIDADE_ID`),
  KEY `IDX_PROJETO_TAREFA_PAI` (`PAI_ID`),
  KEY `IDX_PROJETO_TAREFA_FIM` (`FIM_PREVISTO`),
  CONSTRAINT `FK_PROJETO_TAREFA_PAI` FOREIGN KEY (`PAI_ID`) REFERENCES `projeto_tarefa` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: tarefas, subtarefas e marcos dos projetos';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_publico`.`projeto_tarefa_pessoa` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `TAREFA_ID` int(10) NOT NULL,
  `COLABORADOR_ID` int(10) NOT NULL COMMENT 'publico.cad_vend.CODIGO',
  `PAPEL` char(1) NOT NULL DEFAULT 'A' COMMENT 'A = auxiliar, I = interessado',
  `HORAS_ALOCADAS` decimal(9,2) DEFAULT NULL COMMENT 'Só auxiliar',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PROJETO_TAREFA_PESSOA` (`TAREFA_ID`, `COLABORADOR_ID`),
  KEY `IDX_PROJETO_TAREFA_PESSOA_COLABORADOR` (`COLABORADOR_ID`, `PAPEL`),
  CONSTRAINT `FK_PROJETO_TAREFA_PESSOA_TAREFA` FOREIGN KEY (`TAREFA_ID`) REFERENCES `projeto_tarefa` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: auxiliares e interessados das tarefas dos projetos';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_publico`.`projeto_tarefa_dependencia` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `TAREFA_ID` int(10) NOT NULL COMMENT 'Sucessora',
  `PREDECESSORA_ID` int(10) NOT NULL,
  `TIPO` char(2) NOT NULL DEFAULT 'TI' COMMENT 'TI término→início, II início→início, TT término→término, IT início→término',
  `DEFASAGEM_DIAS` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PROJETO_TAREFA_DEPENDENCIA` (`TAREFA_ID`, `PREDECESSORA_ID`),
  KEY `IDX_PROJETO_TAREFA_DEPENDENCIA_PRED` (`PREDECESSORA_ID`),
  CONSTRAINT `FK_PROJETO_TAREFA_DEP_TAREFA` FOREIGN KEY (`TAREFA_ID`) REFERENCES `projeto_tarefa` (`ID`) ON DELETE CASCADE,
  CONSTRAINT `FK_PROJETO_TAREFA_DEP_PRED` FOREIGN KEY (`PREDECESSORA_ID`) REFERENCES `projeto_tarefa` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: dependências entre tarefas dos projetos';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_publico`.`projeto_registro` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PROJETO_ID` int(10) NOT NULL,
  `TAREFA_ID` int(10) DEFAULT NULL,
  `ATIVIDADE_ID` int(10) DEFAULT NULL,
  `TIPO` char(1) NOT NULL DEFAULT 'E' COMMENT 'E = evento automático, C = comentário',
  `EVENTO` varchar(30) NOT NULL DEFAULT '' COMMENT 'criada, situacao, responsavel, prazo, pessoas, dependencia, liberada...',
  `TEXTO` text,
  `DADOS` text COMMENT 'JSON do evento (antes/depois)',
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0',
  `DATA_HORA` datetime NOT NULL,
  `EDITADO_EM` datetime DEFAULT NULL,
  `APAGADO` char(1) NOT NULL DEFAULT 'N',
  PRIMARY KEY (`ID`),
  KEY `IDX_PROJETO_REGISTRO_TAREFA` (`TAREFA_ID`, `DATA_HORA`),
  KEY `IDX_PROJETO_REGISTRO_PROJETO` (`PROJETO_ID`, `DATA_HORA`),
  CONSTRAINT `FK_PROJETO_REGISTRO_TAREFA` FOREIGN KEY (`TAREFA_ID`) REFERENCES `projeto_tarefa` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: linha do tempo das tarefas e dos projetos';

-- ------------------------------------------------------------------------------
-- Permissões
-- ------------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;

ALTER TABLE `${DB_PREFIX}_principal`.`permissoes_funcoes`
  MODIFY `ITEM_CODIGO` varchar(4) NOT NULL DEFAULT '0';

-- Itens no menu Gerenciamento de Projeto > Cadastro, copiando o lugar da 408 - Repasse Financeiro de Projetos
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1045 - Tarefas de projeto'), '1045', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '408'
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1045')
 LIMIT 1;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1046 - Apontamento de horas'), '1046', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '408'
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1046')
 LIMIT 1;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1047 - Custo e capacidade da equipe'), '1047', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '408'
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1047')
 LIMIT 1;

-- Funções concedíveis (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web, não vêm do arquivo do desktop)
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT 0, f.codigo, f.nome, f.item, f.numero, CONCAT(f.codigo, '.', f.numero), NULL
  FROM (
        SELECT '1045' codigo, 'Tarefas de projeto' nome, 'Consultar' item, '01' numero
  UNION ALL SELECT '1045', 'Tarefas de projeto', 'Novo', '02'
  UNION ALL SELECT '1045', 'Tarefas de projeto', 'Alterar', '03'
  UNION ALL SELECT '1045', 'Tarefas de projeto', 'Excluir', '04'
  UNION ALL SELECT '1045', 'Tarefas de projeto', 'Relatórios', '05'
  UNION ALL SELECT '1045', 'Tarefas de projeto', 'Alterar tarefas de outros', '06'
  UNION ALL SELECT '1045', 'Tarefas de projeto', 'Ver todos os projetos', '07'
  UNION ALL SELECT '1046', 'Apontamento de horas', 'Lançar as próprias', '01'
  UNION ALL SELECT '1046', 'Apontamento de horas', 'Lançar para outros', '02'
  UNION ALL SELECT '1046', 'Apontamento de horas', 'Aprovar', '03'
  UNION ALL SELECT '1046', 'Apontamento de horas', 'Ver custo', '04'
  UNION ALL SELECT '1046', 'Apontamento de horas', 'Reabrir período', '05'
  UNION ALL SELECT '1046', 'Apontamento de horas', 'Relatórios', '06'
  UNION ALL SELECT '1047', 'Custo e capacidade da equipe', 'Consultar', '01'
  UNION ALL SELECT '1047', 'Custo e capacidade da equipe', 'Alterar', '02'
  UNION ALL SELECT '1023', 'Projetos (obras)', 'Modelos de projeto', '06'
  UNION ALL SELECT '1023', 'Projetos (obras)', 'Linha de base', '07'
  UNION ALL SELECT '1023', 'Projetos (obras)', 'Portal do cliente', '08'
       ) f
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE CONVERT(x.ITEM_IDX USING utf8mb4) = CONCAT(f.codigo, '.', f.numero));
