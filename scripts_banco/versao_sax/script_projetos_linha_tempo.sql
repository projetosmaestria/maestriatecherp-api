/*** SAX WEB: script_projetos_linha_tempo.sql ***/
/*** Gestao de projetos, etapa 2: comentarios com mencoes, imagens e arquivos na linha do tempo das tarefas e avisos de prazo. Depende de script_projetos_tarefas.sql. Impacto no desktop: nenhum (tabelas novas usadas so pelo SAX Web). ***/

/***CRIANDO TABELA PROJETO_REGISTRO_MENCAO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_publico`.`projeto_registro_mencao` (
  `REGISTRO_ID` int(10) NOT NULL COMMENT 'projeto_registro.ID (comentario)',
  `COLABORADOR_ID` int(10) NOT NULL COMMENT 'cad_vend.CODIGO',
  PRIMARY KEY (`REGISTRO_ID`, `COLABORADOR_ID`),
  KEY `IDX_PROJETO_MENCAO_COLABORADOR` (`COLABORADOR_ID`),
  CONSTRAINT `FK_PROJETO_MENCAO_REGISTRO` FOREIGN KEY (`REGISTRO_ID`) REFERENCES `banco_publico`.`projeto_registro` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: mencoes nos comentarios das tarefas';

/***CRIANDO TABELA PROJETO_ANEXO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_publico`.`projeto_anexo` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `REGISTRO_ID` int(10) NOT NULL COMMENT 'projeto_registro.ID (comentario)',
  `PROJETO_ID` int(10) NOT NULL,
  `TAREFA_ID` int(10) DEFAULT NULL,
  `NOME` varchar(255) NOT NULL COMMENT 'Nome original do arquivo',
  `MIME` varchar(100) NOT NULL DEFAULT '',
  `TAMANHO` int(10) NOT NULL DEFAULT '0' COMMENT 'Bytes gravados (imagens ja reduzidas)',
  `ARQUIVO` varchar(255) NOT NULL COMMENT 'Caminho relativo a pasta de arquivos da API',
  `MINIATURA` varchar(255) DEFAULT NULL COMMENT 'Caminho da miniatura (so imagens)',
  `LARGURA` smallint(5) unsigned DEFAULT NULL,
  `ALTURA` smallint(5) unsigned DEFAULT NULL,
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0',
  `DATA_HORA` datetime NOT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_PROJETO_ANEXO_REGISTRO` (`REGISTRO_ID`),
  KEY `IDX_PROJETO_ANEXO_TAREFA` (`TAREFA_ID`),
  CONSTRAINT `FK_PROJETO_ANEXO_REGISTRO` FOREIGN KEY (`REGISTRO_ID`) REFERENCES `banco_publico`.`projeto_registro` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: imagens e arquivos dos comentarios das tarefas (arquivo em disco)';

/***CRIANDO TABELA PROJETO_TAREFA_AVISO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_publico`.`projeto_tarefa_aviso` (
  `TAREFA_ID` int(10) NOT NULL,
  `EVENTO` char(1) NOT NULL COMMENT 'V = vence amanha, A = venceu (atrasada)',
  `REFERENCIA` date NOT NULL COMMENT 'Fim previsto da tarefa quando o aviso foi enviado',
  `DATA_HORA` datetime NOT NULL,
  PRIMARY KEY (`TAREFA_ID`, `EVENTO`, `REFERENCIA`),
  CONSTRAINT `FK_PROJETO_TAREFA_AVISO_TAREFA` FOREIGN KEY (`TAREFA_ID`) REFERENCES `banco_publico`.`projeto_tarefa` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: avisos de prazo das tarefas ja enviados';
