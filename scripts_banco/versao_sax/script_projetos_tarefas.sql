/*** SAX WEB: script_projetos_tarefas.sql ***/

/***CRIANDO TABELA PROJETO_TAREFA***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_publico`.`projeto_tarefa` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PROJETO_ID` int(10) NOT NULL COMMENT 'publico.projeto.ID_PROJETO',
  `ATIVIDADE_ID` int(10) DEFAULT NULL COMMENT 'publico.projeto_atividades.ID_ATIVIDADE (fase), opcional',
  `PAI_ID` int(10) DEFAULT NULL COMMENT 'Tarefa-mae (subtarefa), ate 3 niveis',
  `TIPO` char(1) NOT NULL DEFAULT 'T' COMMENT 'T = tarefa, M = marco',
  `TITULO` varchar(200) NOT NULL,
  `DESCRICAO` text,
  `RESPONSAVEL_ID` int(10) DEFAULT NULL COMMENT 'publico.cad_vend.CODIGO',
  `PRIORIDADE` tinyint(1) NOT NULL DEFAULT '2' COMMENT '1 baixa, 2 normal, 3 alta, 4 urgente',
  `SITUACAO` char(1) NOT NULL DEFAULT 'A' COMMENT 'A a fazer, E em andamento, I impedida, R em revisao, C concluida, X cancelada',
  `ORDEM` int(10) NOT NULL DEFAULT '0' COMMENT 'Posicao entre as irmas',
  `INICIO_PREVISTO` date DEFAULT NULL,
  `FIM_PREVISTO` date DEFAULT NULL,
  `INICIO_REAL` date DEFAULT NULL,
  `FIM_REAL` date DEFAULT NULL,
  `HORAS_PREVISTAS` decimal(9,2) DEFAULT NULL,
  `PERCENTUAL` decimal(5,2) NOT NULL DEFAULT '0.00' COMMENT 'Concluido (%): informado na tarefa sem subtarefas, calculado nas demais',
  `VISIVEL_CLIENTE` char(1) NOT NULL DEFAULT 'N' COMMENT 'Aparece no portal do cliente (etapa 7)',
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Quem criou',
  `DATA_CADASTRO` datetime NOT NULL,
  `ALTERADO_POR` int(10) DEFAULT NULL,
  `DATA_ALTERACAO` datetime DEFAULT NULL,
  `VERSAO` int(10) NOT NULL DEFAULT '1' COMMENT 'Conferida na alteracao (gravacao simultanea)',
  PRIMARY KEY (`ID`),
  KEY `IDX_PROJETO_TAREFA_PROJETO` (`PROJETO_ID`, `PAI_ID`, `ORDEM`),
  KEY `IDX_PROJETO_TAREFA_RESPONSAVEL` (`RESPONSAVEL_ID`, `SITUACAO`),
  KEY `IDX_PROJETO_TAREFA_ATIVIDADE` (`ATIVIDADE_ID`),
  KEY `IDX_PROJETO_TAREFA_PAI` (`PAI_ID`),
  KEY `IDX_PROJETO_TAREFA_FIM` (`FIM_PREVISTO`),
  CONSTRAINT `FK_PROJETO_TAREFA_PAI` FOREIGN KEY (`PAI_ID`) REFERENCES `projeto_tarefa` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: tarefas, subtarefas e marcos dos projetos';

/***CRIANDO TABELA PROJETO_TAREFA_PESSOA***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_publico`.`projeto_tarefa_pessoa` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `TAREFA_ID` int(10) NOT NULL,
  `COLABORADOR_ID` int(10) NOT NULL COMMENT 'publico.cad_vend.CODIGO',
  `PAPEL` char(1) NOT NULL DEFAULT 'A' COMMENT 'A = auxiliar, I = interessado',
  `HORAS_ALOCADAS` decimal(9,2) DEFAULT NULL COMMENT 'So auxiliar',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PROJETO_TAREFA_PESSOA` (`TAREFA_ID`, `COLABORADOR_ID`),
  KEY `IDX_PROJETO_TAREFA_PESSOA_COLABORADOR` (`COLABORADOR_ID`, `PAPEL`),
  CONSTRAINT `FK_PROJETO_TAREFA_PESSOA_TAREFA` FOREIGN KEY (`TAREFA_ID`) REFERENCES `projeto_tarefa` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: auxiliares e interessados das tarefas dos projetos';

/***CRIANDO TABELA PROJETO_TAREFA_DEPENDENCIA***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_publico`.`projeto_tarefa_dependencia` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `TAREFA_ID` int(10) NOT NULL COMMENT 'Sucessora',
  `PREDECESSORA_ID` int(10) NOT NULL,
  `TIPO` char(2) NOT NULL DEFAULT 'TI' COMMENT 'TI termino->inicio, II inicio->inicio, TT termino->termino, IT inicio->termino',
  `DEFASAGEM_DIAS` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PROJETO_TAREFA_DEPENDENCIA` (`TAREFA_ID`, `PREDECESSORA_ID`),
  KEY `IDX_PROJETO_TAREFA_DEPENDENCIA_PRED` (`PREDECESSORA_ID`),
  CONSTRAINT `FK_PROJETO_TAREFA_DEP_TAREFA` FOREIGN KEY (`TAREFA_ID`) REFERENCES `projeto_tarefa` (`ID`) ON DELETE CASCADE,
  CONSTRAINT `FK_PROJETO_TAREFA_DEP_PRED` FOREIGN KEY (`PREDECESSORA_ID`) REFERENCES `projeto_tarefa` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: dependencias entre tarefas dos projetos';

/***CRIANDO TABELA PROJETO_REGISTRO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_publico`.`projeto_registro` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PROJETO_ID` int(10) NOT NULL,
  `TAREFA_ID` int(10) DEFAULT NULL,
  `ATIVIDADE_ID` int(10) DEFAULT NULL,
  `TIPO` char(1) NOT NULL DEFAULT 'E' COMMENT 'E = evento automatico, C = comentario',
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

/***PERMISSOES COM CODIGO DE 4 CARACTERES (FAIXA 1000 DO SAX WEB)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`permissoes_funcoes`
  MODIFY `ITEM_CODIGO` varchar(4) NOT NULL DEFAULT '0';

/***INCLUINDO A PERMISSAO 1045 - TAREFAS DE PROJETO (GERENCIAMENTO DE PROJETO, CADASTRO, AO LADO DA 408)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1045 - Tarefas de projeto'), '1045', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `banco_principal`.`permissoes_item` i
 WHERE i.opcao = '408'
   AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1045')
 LIMIT 1;

/***INCLUINDO A PERMISSAO 1046 - APONTAMENTO DE HORAS (GERENCIAMENTO DE PROJETO, CADASTRO, AO LADO DA 408)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1046 - Apontamento de horas'), '1046', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `banco_principal`.`permissoes_item` i
 WHERE i.opcao = '408'
   AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1046')
 LIMIT 1;

/***INCLUINDO A PERMISSAO 1047 - CUSTO E CAPACIDADE DA EQUIPE (GERENCIAMENTO DE PROJETO, CADASTRO, AO LADO DA 408)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1047 - Custo e capacidade da equipe'), '1047', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `banco_principal`.`permissoes_item` i
 WHERE i.opcao = '408'
   AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1047')
 LIMIT 1;

/***INCLUINDO AS FUNCOES 1045.01-07, 1046.01-06, 1047.01-02 E 1023.06-08***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT 0, f.codigo, f.nome, f.item, f.numero, CONCAT(f.codigo, '.', f.numero), NULL
  FROM (
        SELECT '1045' codigo, 'Tarefas de projeto' nome, 'Consultar' item, '01' numero
  UNION ALL SELECT '1045', 'Tarefas de projeto', 'Novo', '02'
  UNION ALL SELECT '1045', 'Tarefas de projeto', 'Alterar', '03'
  UNION ALL SELECT '1045', 'Tarefas de projeto', 'Excluir', '04'
  UNION ALL SELECT '1045', 'Tarefas de projeto', 'Relatorios', '05'
  UNION ALL SELECT '1045', 'Tarefas de projeto', 'Alterar tarefas de outros', '06'
  UNION ALL SELECT '1045', 'Tarefas de projeto', 'Ver todos os projetos', '07'
  UNION ALL SELECT '1046', 'Apontamento de horas', 'Lancar as proprias', '01'
  UNION ALL SELECT '1046', 'Apontamento de horas', 'Lancar para outros', '02'
  UNION ALL SELECT '1046', 'Apontamento de horas', 'Aprovar', '03'
  UNION ALL SELECT '1046', 'Apontamento de horas', 'Ver custo', '04'
  UNION ALL SELECT '1046', 'Apontamento de horas', 'Reabrir periodo', '05'
  UNION ALL SELECT '1046', 'Apontamento de horas', 'Relatorios', '06'
  UNION ALL SELECT '1047', 'Custo e capacidade da equipe', 'Consultar', '01'
  UNION ALL SELECT '1047', 'Custo e capacidade da equipe', 'Alterar', '02'
  UNION ALL SELECT '1023', 'Projetos (obras)', 'Modelos de projeto', '06'
  UNION ALL SELECT '1023', 'Projetos (obras)', 'Linha de base', '07'
  UNION ALL SELECT '1023', 'Projetos (obras)', 'Portal do cliente', '08'
       ) f
 WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE CONVERT(x.ITEM_IDX USING utf8mb4) = CONCAT(f.codigo, '.', f.numero));
