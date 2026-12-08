/*** SAX WEB: script_projetos_horas.sql ***/
/*** Gestao de projetos, etapa 3: apontamento de horas (manual, cronometro e semana), aprovacao por parametro, fechamento de mes e custo/hora do colaborador com vigencia. Depende de script_projetos_tarefas.sql. Impacto no desktop: nenhum (tabelas novas usadas so pelo SAX Web). ***/

/***CRIANDO TABELA PROJETO_APONTAMENTO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_publico`.`projeto_apontamento` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PROJETO_ID` int(10) NOT NULL COMMENT 'projeto.ID_PROJETO',
  `ATIVIDADE_ID` int(10) DEFAULT NULL COMMENT 'projeto_atividades.ID_ATIVIDADE (a da tarefa, ou a escolhida sem tarefa)',
  `TAREFA_ID` int(10) DEFAULT NULL COMMENT 'projeto_tarefa.ID (vazio = direto na atividade ou no projeto)',
  `COLABORADOR_ID` int(10) NOT NULL COMMENT 'cad_vend.CODIGO (quem trabalhou)',
  `DATA` date NOT NULL,
  `INICIO` time DEFAULT NULL COMMENT 'Opcional: com inicio e fim, a API nao deixa a mesma pessoa ter horarios sobrepostos',
  `FIM` time DEFAULT NULL,
  `MINUTOS` int(10) NOT NULL COMMENT 'Duracao (com inicio e fim, e a diferenca)',
  `DESCRICAO` varchar(1000) NOT NULL DEFAULT '' COMMENT 'O que foi feito',
  `FATURAVEL` char(1) NOT NULL DEFAULT 'S' COMMENT 'S/N: horas cobradas do cliente',
  `CUSTO_HORA` decimal(12,2) DEFAULT NULL COMMENT 'Custo/hora vigente na data, copiado no lancamento',
  `ORIGEM` char(1) NOT NULL DEFAULT 'M' COMMENT 'M manual, C cronometro, S semana (timesheet), A aplicativo',
  `SITUACAO` char(1) NOT NULL DEFAULT 'L' COMMENT 'L lancado, A aprovado, R rejeitado',
  `MOTIVO_REJEICAO` varchar(500) DEFAULT NULL,
  `APROVADOR_ID` int(10) DEFAULT NULL,
  `DATA_APROVACAO` datetime DEFAULT NULL,
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Quem lancou',
  `DATA_CADASTRO` datetime NOT NULL,
  `ALTERADO_POR` int(10) DEFAULT NULL,
  `DATA_ALTERACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_PROJETO_APONTAMENTO_COLABORADOR` (`COLABORADOR_ID`, `DATA`),
  KEY `IDX_PROJETO_APONTAMENTO_PROJETO` (`PROJETO_ID`, `DATA`),
  KEY `IDX_PROJETO_APONTAMENTO_TAREFA` (`TAREFA_ID`),
  KEY `IDX_PROJETO_APONTAMENTO_ATIVIDADE` (`ATIVIDADE_ID`),
  KEY `IDX_PROJETO_APONTAMENTO_SITUACAO` (`SITUACAO`, `DATA`),
  CONSTRAINT `FK_PROJETO_APONTAMENTO_TAREFA` FOREIGN KEY (`TAREFA_ID`) REFERENCES `banco_publico`.`projeto_tarefa` (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: horas apontadas nos projetos';

/***CRIANDO TABELA PROJETO_CRONOMETRO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_publico`.`projeto_cronometro` (
  `COLABORADOR_ID` int(10) NOT NULL COMMENT 'Um cronometro por colaborador',
  `PROJETO_ID` int(10) NOT NULL,
  `ATIVIDADE_ID` int(10) DEFAULT NULL,
  `TAREFA_ID` int(10) DEFAULT NULL,
  `DESCRICAO` varchar(1000) NOT NULL DEFAULT '',
  `INICIADO_EM` datetime NOT NULL COMMENT 'Primeiro inicio (vira o inicio do apontamento quando nao houve pausa)',
  `RETOMADO_EM` datetime DEFAULT NULL COMMENT 'Inicio do trecho em andamento, vazio = pausado',
  `SEGUNDOS_ACUMULADOS` int(10) NOT NULL DEFAULT '0' COMMENT 'Segundos dos trechos anteriores as pausas',
  `PAUSAS` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`COLABORADOR_ID`),
  KEY `IDX_PROJETO_CRONOMETRO_TAREFA` (`TAREFA_ID`),
  CONSTRAINT `FK_PROJETO_CRONOMETRO_TAREFA` FOREIGN KEY (`TAREFA_ID`) REFERENCES `banco_publico`.`projeto_tarefa` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: cronometro de horas em andamento (projetos)';

/***CRIANDO TABELA COLABORADOR_CUSTO_HORA***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_publico`.`colaborador_custo_hora` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `COLABORADOR_ID` int(10) NOT NULL COMMENT 'cad_vend.CODIGO',
  `VIGENCIA_INICIO` date NOT NULL COMMENT 'Vale desta data ate a vespera da proxima vigencia',
  `CUSTO_HORA` decimal(12,2) NOT NULL,
  `OBSERVACAO` varchar(255) NOT NULL DEFAULT '',
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0',
  `DATA_CADASTRO` datetime NOT NULL,
  `ALTERADO_POR` int(10) DEFAULT NULL,
  `DATA_ALTERACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_COLABORADOR_CUSTO_HORA` (`COLABORADOR_ID`, `VIGENCIA_INICIO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: custo/hora dos colaboradores com vigencia';

/***CRIANDO TABELA PROJETO_PERIODO_FECHADO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_publico`.`projeto_periodo_fechado` (
  `MES` char(7) NOT NULL COMMENT 'AAAA-MM',
  `FECHADO_POR` int(10) NOT NULL DEFAULT '0',
  `DATA_FECHAMENTO` datetime NOT NULL,
  PRIMARY KEY (`MES`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: meses fechados para o apontamento de horas';
