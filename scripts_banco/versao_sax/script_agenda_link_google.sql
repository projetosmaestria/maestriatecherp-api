/*** SAX WEB: script_agenda_link.sql e script_agenda_google.sql ***/

/***CRIANDO INDICE IDX_AGENDA_COLAB_INICIO EM AGENDA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`agenda` ADD INDEX `IDX_AGENDA_COLAB_INICIO` (`LIG_ID_COLABORADOR`, `inicio_compromisso`);

/***CRIANDO TABELA AGENDA_LINK***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`agenda_link` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `COLABORADOR_ID` int(10) NOT NULL COMMENT 'Dono do link (cad_vend.CODIGO): os pedidos caem na agenda dele',
  `TOKEN` varchar(64) NOT NULL COMMENT 'Codigo aleatorio do link publico (gerar um novo desliga o anterior)',
  `ATIVO` char(1) NOT NULL DEFAULT 'S' COMMENT 'N = o link nao aceita pedidos',
  `TITULO` varchar(100) NOT NULL DEFAULT '' COMMENT 'Titulo da pagina',
  `APRESENTACAO` text COMMENT 'Texto de apresentacao mostrado na pagina',
  `ANTECEDENCIA_MIN` int(10) NOT NULL DEFAULT '240' COMMENT 'Antecedencia minima do pedido, em minutos',
  `DIAS_JANELA` int(10) NOT NULL DEFAULT '30' COMMENT 'Ate quantos dias a frente aceita pedidos',
  `INTERVALO_MIN` int(10) NOT NULL DEFAULT '0' COMMENT 'Intervalo livre antes e depois de cada compromisso, em minutos',
  `LIMITE_DIA` int(10) NOT NULL DEFAULT '0' COMMENT 'Maximo de reunioes pelo link por dia (0 = sem limite)',
  `USUARIO_ID` int(10) DEFAULT NULL,
  `DATA_CADASTRO` datetime NOT NULL,
  `DATA_ALTERACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_AGENDA_LINK_COLABORADOR` (`COLABORADOR_ID`),
  UNIQUE KEY `UNQ_AGENDA_LINK_TOKEN` (`TOKEN`),
  CONSTRAINT `FK_AGENDA_LINK_COLABORADOR` FOREIGN KEY (`COLABORADOR_ID`) REFERENCES `banco_publico`.`cad_vend` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Agenda: link de agendamento de cada colaborador (SAX Web)';

/***CRIANDO TABELA AGENDA_LINK_TIPO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`agenda_link_tipo` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `LINK_ID` int(11) NOT NULL,
  `TITULO` varchar(100) NOT NULL DEFAULT '',
  `DESCRICAO` varchar(500) NOT NULL DEFAULT '',
  `DURACAO_MIN` smallint(5) NOT NULL DEFAULT '30',
  `LOCAL` varchar(100) NOT NULL DEFAULT '' COMMENT 'Ex.: Online, Escritorio, Por telefone',
  `CONFIRMAR_AUTOMATICO` char(1) NOT NULL DEFAULT 'N' COMMENT 'S = o pedido vira compromisso sem esperar a resposta do colaborador',
  `ATIVO` char(1) NOT NULL DEFAULT 'S',
  `ORDEM` smallint(5) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`),
  KEY `IDX_AGENDA_LINK_TIPO_LINK` (`LINK_ID`, `ORDEM`),
  CONSTRAINT `FK_AGENDA_LINK_TIPO_LINK` FOREIGN KEY (`LINK_ID`) REFERENCES `banco_principal`.`agenda_link` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Agenda: tipos de reuniao do link de agendamento (SAX Web)';

/***CRIANDO TABELA AGENDA_LINK_HORARIO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`agenda_link_horario` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `LINK_ID` int(11) NOT NULL,
  `DIA_SEMANA` tinyint(1) NOT NULL COMMENT '0 = domingo ... 6 = sabado',
  `HORA_INICIO` time NOT NULL,
  `HORA_FIM` time NOT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_AGENDA_LINK_HORARIO_LINK` (`LINK_ID`, `DIA_SEMANA`),
  CONSTRAINT `FK_AGENDA_LINK_HORARIO_LINK` FOREIGN KEY (`LINK_ID`) REFERENCES `banco_principal`.`agenda_link` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Agenda: horarios livres do link de agendamento (SAX Web)';

/***CRIANDO TABELA AGENDA_SOLICITACAO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`agenda_solicitacao` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `LINK_ID` int(11) NOT NULL,
  `TIPO_ID` int(11) DEFAULT NULL,
  `COLABORADOR_ID` int(10) NOT NULL COMMENT 'Dono do link no momento do pedido',
  `TIPO_TITULO` varchar(100) NOT NULL DEFAULT '' COMMENT 'Tipo de reuniao como estava no pedido',
  `LOCAL` varchar(100) NOT NULL DEFAULT '',
  `INICIO` datetime NOT NULL COMMENT 'Horario de Brasilia',
  `FIM` datetime NOT NULL,
  `NOME` varchar(150) NOT NULL DEFAULT '',
  `EMAIL` varchar(150) NOT NULL DEFAULT '',
  `TELEFONE` varchar(30) NOT NULL DEFAULT '',
  `EMPRESA` varchar(150) NOT NULL DEFAULT '',
  `ASSUNTO` varchar(100) NOT NULL DEFAULT '',
  `MENSAGEM` text,
  `SITUACAO` char(1) NOT NULL DEFAULT 'P' COMMENT 'P pendente, A aceito, R recusado, C cancelado',
  `MOTIVO` varchar(500) NOT NULL DEFAULT '' COMMENT 'Motivo da recusa ou do cancelamento',
  `CANCELADO_POR` char(1) DEFAULT NULL COMMENT 'S = quem pediu (pelo link do e-mail), C = o colaborador',
  `AGENDA_ID` int(10) DEFAULT NULL COMMENT 'Compromisso criado ao aceitar (o principal do grupo)',
  `LEAD_ID` int(11) DEFAULT NULL COMMENT 'Lead com o mesmo e-mail, ligado ao compromisso',
  `TOKEN_CANCELAR` varchar(64) NOT NULL COMMENT 'Codigo do link de cancelamento enviado por e-mail',
  `PAGINA` varchar(1000) NOT NULL DEFAULT '' COMMENT 'Endereco da pagina do link (para montar o link de cancelamento)',
  `IP` varchar(45) NOT NULL DEFAULT '',
  `NAVEGADOR` varchar(255) NOT NULL DEFAULT '',
  `EMAIL_SITUACAO` varchar(255) NOT NULL DEFAULT '' COMMENT 'Resultado do ultimo e-mail a quem pediu (vazio = enviado)',
  `USUARIO_RESPOSTA` int(10) DEFAULT NULL,
  `DATA_CADASTRO` datetime NOT NULL,
  `DATA_RESPOSTA` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_AGENDA_SOLICITACAO_CANCELAR` (`TOKEN_CANCELAR`),
  KEY `IDX_AGENDA_SOLICITACAO_COLAB` (`COLABORADOR_ID`, `SITUACAO`, `INICIO`),
  KEY `IDX_AGENDA_SOLICITACAO_LINK` (`LINK_ID`, `INICIO`),
  KEY `IDX_AGENDA_SOLICITACAO_AGENDA` (`AGENDA_ID`),
  CONSTRAINT `FK_AGENDA_SOLICITACAO_LINK` FOREIGN KEY (`LINK_ID`) REFERENCES `banco_principal`.`agenda_link` (`ID`),
  CONSTRAINT `FK_AGENDA_SOLICITACAO_AGENDA` FOREIGN KEY (`AGENDA_ID`) REFERENCES `banco_principal`.`agenda` (`ID_AGENDA`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Agenda: pedidos de reuniao feitos pelo link de agendamento (SAX Web)';

/***INCLUINDO A PERMISSAO 578.06 - LINK DE AGENDAMENTO***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT f.PERMISSOES_ITEM_ID, '578', f.ITEM_NOME, 'Link de agendamento', '06', '578.06', NULL
  FROM `banco_principal`.`permissoes_funcoes` f
 WHERE f.ITEM_IDX = '578.01'
   AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '578.06')
 LIMIT 1;

/***CRIANDO TABELA AGENDA_GOOGLE_CONTA***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`agenda_google_conta` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `COLABORADOR_ID` int(10) NOT NULL COMMENT 'Colaborador (cad_vend.CODIGO) dono da agenda ligada ao Google',
  `EMAIL` varchar(150) NOT NULL DEFAULT '' COMMENT 'Conta Google autorizada',
  `ACESSO_CIFRADO` text COMMENT 'Access token cifrado (AES-256-GCM, chave fora do banco)',
  `RENOVACAO_CIFRADA` text COMMENT 'Refresh token cifrado (AES-256-GCM, chave fora do banco)',
  `EXPIRA_EM` datetime DEFAULT NULL COMMENT 'Vencimento do access token (horario de Brasilia)',
  `ESCOPOS` varchar(500) NOT NULL DEFAULT '' COMMENT 'Permissoes concedidas no Google',
  `SITUACAO` char(1) NOT NULL DEFAULT 'C' COMMENT 'C conectada, E conectar de novo (autorizacao expirada ou revogada), D desconectada',
  `ERRO` varchar(500) DEFAULT NULL COMMENT 'Ultimo erro da sincronizacao',
  `ULTIMA_SINCRONIZACAO` datetime DEFAULT NULL,
  `USUARIO_ID` int(10) DEFAULT NULL,
  `DATA_CADASTRO` datetime NOT NULL,
  `DATA_ALTERACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_AGENDA_GOOGLE_CONTA_COLABORADOR` (`COLABORADOR_ID`),
  KEY `IDX_AGENDA_GOOGLE_CONTA_SITUACAO` (`SITUACAO`),
  CONSTRAINT `FK_AGENDA_GOOGLE_CONTA_COLABORADOR` FOREIGN KEY (`COLABORADOR_ID`) REFERENCES `banco_publico`.`cad_vend` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Agenda: conta Google de cada colaborador (SAX Web)';

/***CRIANDO TABELA AGENDA_GOOGLE_EVENTO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`agenda_google_evento` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `CONTA_ID` int(11) NOT NULL COMMENT 'agenda_google_conta.ID',
  `AGENDA_ID` int(11) NOT NULL COMMENT 'Linha da agenda (agenda.ID_AGENDA) do colaborador, sem chave estrangeira (o desktop exclui sem avisar)',
  `GOOGLE_ID` varchar(1024) NOT NULL COMMENT 'Id do evento no calendario principal do Google',
  `ASSINATURA` char(64) NOT NULL DEFAULT '' COMMENT 'SHA-256 do que foi enviado (so regrava quando muda)',
  `MEET` varchar(255) DEFAULT NULL COMMENT 'Link do Google Meet criado para a reuniao (pedidos aceitos pelo link)',
  `DATA_SINCRONIZACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_AGENDA_GOOGLE_EVENTO` (`CONTA_ID`, `AGENDA_ID`),
  KEY `IDX_AGENDA_GOOGLE_EVENTO_AGENDA` (`AGENDA_ID`),
  CONSTRAINT `FK_AGENDA_GOOGLE_EVENTO_CONTA` FOREIGN KEY (`CONTA_ID`) REFERENCES `banco_principal`.`agenda_google_conta` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Agenda: compromissos do SAX enviados ao Google Agenda (SAX Web)';
