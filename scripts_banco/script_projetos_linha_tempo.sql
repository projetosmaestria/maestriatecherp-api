-- ==============================================================================
-- Gestão de projetos — etapa 2: linha do tempo da tarefa com comentários, menções, imagens e arquivos,
-- e avisos de prazo (véspera e vencida).
-- Decisões aprovadas em 08/12/2026: api/docs/projetos/gestao_projetos_decisoes.md (9, 10 e 19) e
-- api/docs/projetos/gestao_projetos_levantamento.md (2.4). Depende de script_projetos_tarefas.sql (etapa 1).
--
-- Banco alvo: MySQL 5.6+ — troque ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad).
-- Reexecutável: CREATE TABLE IF NOT EXISTS.
--
-- Tabelas novas (${DB_PREFIX}_publico), usadas só pelo SAX Web:
--   projeto_registro_mencao  colaboradores mencionados (@) num comentário da linha do tempo
--   projeto_anexo            imagens e arquivos de um comentário. O arquivo fica em disco no servidor da API
--                            (pasta da empresa, nome aleatório), nunca no banco: ARQUIVO e MINIATURA guardam o
--                            caminho relativo à pasta de arquivos da API (PROJETOS_ARQUIVOS_PASTA no .env da API)
--   projeto_tarefa_aviso     avisos de prazo já enviados (um por tarefa, evento e data prevista), para a rotina
--                            diária não repetir o aviso
-- Chaves estrangeiras só entre as tabelas novas, com ON DELETE CASCADE (apagar a tarefa apaga os registros, as
-- menções, os anexos e os avisos; os arquivos em disco são apagados pela API).
--
-- Impacto no desktop: nenhum (só tabelas novas).
-- ==============================================================================

SET NAMES utf8mb4;

USE `${DB_PREFIX}_publico`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_publico`.`projeto_registro_mencao` (
  `REGISTRO_ID` int(10) NOT NULL COMMENT 'projeto_registro.ID (comentário)',
  `COLABORADOR_ID` int(10) NOT NULL COMMENT 'principal.cad_vend.CODIGO',
  PRIMARY KEY (`REGISTRO_ID`, `COLABORADOR_ID`),
  KEY `IDX_PROJETO_MENCAO_COLABORADOR` (`COLABORADOR_ID`),
  CONSTRAINT `FK_PROJETO_MENCAO_REGISTRO` FOREIGN KEY (`REGISTRO_ID`) REFERENCES `projeto_registro` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: menções (@) nos comentários das tarefas';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_publico`.`projeto_anexo` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `REGISTRO_ID` int(10) NOT NULL COMMENT 'projeto_registro.ID (comentário)',
  `PROJETO_ID` int(10) NOT NULL,
  `TAREFA_ID` int(10) DEFAULT NULL,
  `NOME` varchar(255) NOT NULL COMMENT 'Nome original do arquivo',
  `MIME` varchar(100) NOT NULL DEFAULT '',
  `TAMANHO` int(10) NOT NULL DEFAULT '0' COMMENT 'Bytes gravados (imagens já reduzidas)',
  `ARQUIVO` varchar(255) NOT NULL COMMENT 'Caminho relativo à pasta de arquivos da API',
  `MINIATURA` varchar(255) DEFAULT NULL COMMENT 'Caminho da miniatura (só imagens)',
  `LARGURA` smallint(5) unsigned DEFAULT NULL,
  `ALTURA` smallint(5) unsigned DEFAULT NULL,
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0',
  `DATA_HORA` datetime NOT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_PROJETO_ANEXO_REGISTRO` (`REGISTRO_ID`),
  KEY `IDX_PROJETO_ANEXO_TAREFA` (`TAREFA_ID`),
  CONSTRAINT `FK_PROJETO_ANEXO_REGISTRO` FOREIGN KEY (`REGISTRO_ID`) REFERENCES `projeto_registro` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: imagens e arquivos dos comentários das tarefas (arquivo em disco)';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_publico`.`projeto_tarefa_aviso` (
  `TAREFA_ID` int(10) NOT NULL,
  `EVENTO` char(1) NOT NULL COMMENT 'V = vence amanhã, A = venceu (atrasada)',
  `REFERENCIA` date NOT NULL COMMENT 'Fim previsto da tarefa quando o aviso foi enviado',
  `DATA_HORA` datetime NOT NULL,
  PRIMARY KEY (`TAREFA_ID`, `EVENTO`, `REFERENCIA`),
  CONSTRAINT `FK_PROJETO_TAREFA_AVISO_TAREFA` FOREIGN KEY (`TAREFA_ID`) REFERENCES `projeto_tarefa` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: avisos de prazo das tarefas já enviados';
