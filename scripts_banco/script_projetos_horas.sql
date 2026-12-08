-- ==============================================================================
-- Gestão de projetos — etapa 3: apontamento de horas (manual, cronômetro e semana), aprovação por parâmetro,
-- fechamento de mês, custo/hora do colaborador com vigência e custo de mão de obra do projeto.
-- Decisões aprovadas em 08/12/2026: api/docs/projetos/gestao_projetos_decisoes.md (4, 11, 12, 13 e 20) e
-- api/docs/projetos/gestao_projetos_levantamento.md (2.3 e 3). Depende de script_projetos_tarefas.sql (etapa 1).
--
-- Banco alvo: MySQL 5.6+ — troque ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad).
-- Reexecutável: CREATE TABLE IF NOT EXISTS.
--
-- Tabelas novas (${DB_PREFIX}_publico), usadas só pelo SAX Web:
--   projeto_apontamento      horas lançadas por colaborador num projeto (na tarefa, ou direto na atividade quando o
--                            projeto não usa tarefas): data, início/fim (opcionais) e minutos, o que foi feito,
--                            faturável, custo/hora vigente copiado no lançamento, origem e situação (aprovação)
--   projeto_cronometro       cronômetro em andamento: um por colaborador, com pausa (minutos já acumulados)
--   colaborador_custo_hora   custo/hora do colaborador com início de vigência (um valor por data)
--   projeto_periodo_fechado  meses fechados para o apontamento (lançar ou alterar só depois de reabrir)
-- Os parâmetros (aprovação e limite por dia) ficam em principal.parametros_web (script_parametros_web.sql), sem
-- estrutura nova.
--
-- Chaves estrangeiras: só a tarefa do apontamento e do cronômetro (projeto_tarefa). A do apontamento é RESTRICT —
-- tarefa com horas não é excluída (a API responde 409 antes); a do cronômetro é CASCADE. Projeto, atividade e
-- colaborador sem chave estrangeira (o desktop grava 0 como "sem vínculo"); a API confere os códigos (422).
--
-- Impacto no desktop: nenhum (só tabelas novas).
-- ==============================================================================

SET NAMES utf8mb4;

USE `${DB_PREFIX}_publico`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_publico`.`projeto_apontamento` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PROJETO_ID` int(10) NOT NULL COMMENT 'projeto.ID_PROJETO',
  `ATIVIDADE_ID` int(10) DEFAULT NULL COMMENT 'projeto_atividades.ID_ATIVIDADE (a da tarefa, ou a escolhida sem tarefa)',
  `TAREFA_ID` int(10) DEFAULT NULL COMMENT 'projeto_tarefa.ID (vazio = direto na atividade ou no projeto)',
  `COLABORADOR_ID` int(10) NOT NULL COMMENT 'cad_vend.CODIGO (quem trabalhou)',
  `DATA` date NOT NULL,
  `INICIO` time DEFAULT NULL COMMENT 'Opcional: com início e fim, a API não deixa a mesma pessoa ter horários sobrepostos',
  `FIM` time DEFAULT NULL,
  `MINUTOS` int(10) NOT NULL COMMENT 'Duração (com início e fim, é a diferença)',
  `DESCRICAO` varchar(1000) NOT NULL DEFAULT '' COMMENT 'O que foi feito',
  `FATURAVEL` char(1) NOT NULL DEFAULT 'S' COMMENT 'S/N: horas cobradas do cliente',
  `CUSTO_HORA` decimal(12,2) DEFAULT NULL COMMENT 'Custo/hora vigente na data, copiado no lançamento',
  `ORIGEM` char(1) NOT NULL DEFAULT 'M' COMMENT 'M manual, C cronômetro, S semana (timesheet), A aplicativo',
  `SITUACAO` char(1) NOT NULL DEFAULT 'L' COMMENT 'L lançado, A aprovado, R rejeitado',
  `MOTIVO_REJEICAO` varchar(500) DEFAULT NULL,
  `APROVADOR_ID` int(10) DEFAULT NULL,
  `DATA_APROVACAO` datetime DEFAULT NULL,
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Quem lançou',
  `DATA_CADASTRO` datetime NOT NULL,
  `ALTERADO_POR` int(10) DEFAULT NULL,
  `DATA_ALTERACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_PROJETO_APONTAMENTO_COLABORADOR` (`COLABORADOR_ID`, `DATA`),
  KEY `IDX_PROJETO_APONTAMENTO_PROJETO` (`PROJETO_ID`, `DATA`),
  KEY `IDX_PROJETO_APONTAMENTO_TAREFA` (`TAREFA_ID`),
  KEY `IDX_PROJETO_APONTAMENTO_ATIVIDADE` (`ATIVIDADE_ID`),
  KEY `IDX_PROJETO_APONTAMENTO_SITUACAO` (`SITUACAO`, `DATA`),
  CONSTRAINT `FK_PROJETO_APONTAMENTO_TAREFA` FOREIGN KEY (`TAREFA_ID`) REFERENCES `projeto_tarefa` (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: horas apontadas nos projetos';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_publico`.`projeto_cronometro` (
  `COLABORADOR_ID` int(10) NOT NULL COMMENT 'Um cronômetro por colaborador',
  `PROJETO_ID` int(10) NOT NULL,
  `ATIVIDADE_ID` int(10) DEFAULT NULL,
  `TAREFA_ID` int(10) DEFAULT NULL,
  `DESCRICAO` varchar(1000) NOT NULL DEFAULT '',
  `INICIADO_EM` datetime NOT NULL COMMENT 'Primeiro início (vira o início do apontamento quando não houve pausa)',
  `RETOMADO_EM` datetime DEFAULT NULL COMMENT 'Início do trecho em andamento; vazio = pausado',
  `SEGUNDOS_ACUMULADOS` int(10) NOT NULL DEFAULT '0' COMMENT 'Segundos dos trechos anteriores às pausas',
  `PAUSAS` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`COLABORADOR_ID`),
  KEY `IDX_PROJETO_CRONOMETRO_TAREFA` (`TAREFA_ID`),
  CONSTRAINT `FK_PROJETO_CRONOMETRO_TAREFA` FOREIGN KEY (`TAREFA_ID`) REFERENCES `projeto_tarefa` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: cronômetro de horas em andamento (projetos)';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_publico`.`colaborador_custo_hora` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `COLABORADOR_ID` int(10) NOT NULL COMMENT 'cad_vend.CODIGO',
  `VIGENCIA_INICIO` date NOT NULL COMMENT 'Vale desta data até a véspera da próxima vigência',
  `CUSTO_HORA` decimal(12,2) NOT NULL,
  `OBSERVACAO` varchar(255) NOT NULL DEFAULT '',
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0',
  `DATA_CADASTRO` datetime NOT NULL,
  `ALTERADO_POR` int(10) DEFAULT NULL,
  `DATA_ALTERACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_COLABORADOR_CUSTO_HORA` (`COLABORADOR_ID`, `VIGENCIA_INICIO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: custo/hora dos colaboradores com vigência';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_publico`.`projeto_periodo_fechado` (
  `MES` char(7) NOT NULL COMMENT 'AAAA-MM',
  `FECHADO_POR` int(10) NOT NULL DEFAULT '0',
  `DATA_FECHAMENTO` datetime NOT NULL,
  PRIMARY KEY (`MES`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: meses fechados para o apontamento de horas';
