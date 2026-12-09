/*** SAX WEB: script_projetos_gantt.sql ***/
/*** Gestao de projetos, etapa 4: cronograma (Gantt) com linha de base e capacidade da equipe (jornada e ausencias). Depende de script_projetos_tarefas.sql. Impacto no desktop: nenhum (tabelas novas usadas so pelo SAX Web). ***/

/***CRIANDO TABELA PROJETO_LINHA_BASE***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_publico`.`projeto_linha_base` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PROJETO_ID` int(10) NOT NULL COMMENT 'projeto.ID_PROJETO',
  `NUMERO` int(10) NOT NULL COMMENT 'Sequencia por projeto (1, 2, 3...)',
  `DESCRICAO` varchar(200) NOT NULL DEFAULT '' COMMENT 'Ex.: plano aprovado pelo cliente',
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Quem gravou',
  `DATA_CADASTRO` datetime NOT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PROJETO_LINHA_BASE` (`PROJETO_ID`, `NUMERO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: linhas de base (fotos do cronograma) dos projetos';

/***CRIANDO TABELA PROJETO_LINHA_BASE_TAREFA***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_publico`.`projeto_linha_base_tarefa` (
  `LINHA_BASE_ID` int(10) NOT NULL,
  `TAREFA_ID` int(10) NOT NULL,
  `TIPO` char(1) NOT NULL DEFAULT 'T' COMMENT 'T tarefa, M marco (na data da foto)',
  `INICIO_PREVISTO` date DEFAULT NULL,
  `FIM_PREVISTO` date DEFAULT NULL,
  `HORAS_PREVISTAS` decimal(9,2) DEFAULT NULL,
  PRIMARY KEY (`LINHA_BASE_ID`, `TAREFA_ID`),
  KEY `IDX_PROJETO_LINHA_BASE_TAREFA_TAREFA` (`TAREFA_ID`),
  CONSTRAINT `FK_PROJETO_LINHA_BASE_TAREFA_LB` FOREIGN KEY (`LINHA_BASE_ID`) REFERENCES `banco_publico`.`projeto_linha_base` (`ID`) ON DELETE CASCADE,
  CONSTRAINT `FK_PROJETO_LINHA_BASE_TAREFA_TAREFA` FOREIGN KEY (`TAREFA_ID`) REFERENCES `banco_publico`.`projeto_tarefa` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: prazos de cada tarefa na linha de base';

/***CRIANDO TABELA COLABORADOR_JORNADA***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_publico`.`colaborador_jornada` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `COLABORADOR_ID` int(10) NOT NULL COMMENT 'cad_vend.CODIGO (uma jornada por colaborador)',
  `MINUTOS_SEG` int(10) NOT NULL DEFAULT '0' COMMENT 'Minutos de trabalho na segunda-feira',
  `MINUTOS_TER` int(10) NOT NULL DEFAULT '0',
  `MINUTOS_QUA` int(10) NOT NULL DEFAULT '0',
  `MINUTOS_QUI` int(10) NOT NULL DEFAULT '0',
  `MINUTOS_SEX` int(10) NOT NULL DEFAULT '0',
  `MINUTOS_SAB` int(10) NOT NULL DEFAULT '0',
  `MINUTOS_DOM` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_FERIADOS` int(10) DEFAULT NULL COMMENT 'empresas.FILIAL cujos feriados valem para a pessoa (vazio = todas as empresas)',
  `OBSERVACAO` varchar(255) NOT NULL DEFAULT '',
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0',
  `DATA_CADASTRO` datetime NOT NULL,
  `ALTERADO_POR` int(10) DEFAULT NULL,
  `DATA_ALTERACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_COLABORADOR_JORNADA` (`COLABORADOR_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: jornada semanal do colaborador (capacidade da equipe)';

/***CRIANDO TABELA COLABORADOR_AUSENCIA***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_publico`.`colaborador_ausencia` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `COLABORADOR_ID` int(10) NOT NULL COMMENT 'cad_vend.CODIGO',
  `INICIO` date NOT NULL,
  `FIM` date NOT NULL,
  `TIPO` char(1) NOT NULL DEFAULT 'F' COMMENT 'F folga, A atestado, T treinamento, O outro',
  `MINUTOS_DIA` int(10) DEFAULT NULL COMMENT 'Vazio = dia inteiro, senao, minutos ausentes em cada dia do periodo',
  `MOTIVO` varchar(255) NOT NULL DEFAULT '',
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0',
  `DATA_CADASTRO` datetime NOT NULL,
  `ALTERADO_POR` int(10) DEFAULT NULL,
  `DATA_ALTERACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_COLABORADOR_AUSENCIA` (`COLABORADOR_ID`, `INICIO`),
  KEY `IDX_COLABORADOR_AUSENCIA_PERIODO` (`INICIO`, `FIM`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: ausencias do colaborador (capacidade da equipe)';
