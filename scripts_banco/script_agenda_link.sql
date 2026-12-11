-- ==============================================================================
-- Agenda: link de agendamento (etapa 1 da Agenda com Google e link de agendamento, 09/12/2026)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Decisões: api/docs/agenda/README.md
--
--   1. agenda (principal)                índice IDX_AGENDA_COLAB_INICIO (LIG_ID_COLABORADOR, inicio_compromisso): a
--                                        busca de horários livres e o calendário filtram por colaborador e período
--   2. agenda_link (principal)           NOVA: o link de agendamento de cada colaborador e as regras (antecedência,
--                                        dias à frente, intervalo entre reuniões e limite por dia)
--   3. agenda_link_tipo (principal)      NOVA: tipos de reunião do link (título, duração, local, confirmar sozinho)
--   4. agenda_link_horario (principal)   NOVA: horários livres por dia da semana
--   5. agenda_solicitacao (principal)    NOVA: pedidos de reunião feitos pelo link (P pendente, A aceito, R recusado,
--                                        C cancelado) com o compromisso criado ao aceitar
--   6. Permissão 578.06 - Link de agendamento (configurar o link e responder os pedidos de reunião)
--
-- Impacto no SAX desktop: nenhum na tabela agenda além do índice. O desktop não lê as tabelas novas. A chave de
-- agenda_solicitacao.AGENDA_ID para agenda usa ON DELETE SET NULL: o desktop continua excluindo compromissos
-- normalmente (o pedido fica sem o compromisso). A 578.06 também entra no PERMISSOES.xml do desktop (6ª linha da 578).
-- Reexecutável (CREATE TABLE IF NOT EXISTS; índice e função conferidos antes).
-- ==============================================================================

SET NAMES utf8;

-- 1. agenda: índice por colaborador e início ---------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'agenda' AND INDEX_NAME = 'IDX_AGENDA_COLAB_INICIO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`agenda` ADD INDEX `IDX_AGENDA_COLAB_INICIO` (`LIG_ID_COLABORADOR`, `inicio_compromisso`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 2. Link de agendamento do colaborador --------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`agenda_link` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `COLABORADOR_ID` int(10) NOT NULL COMMENT 'Dono do link (cad_vend.CODIGO): os pedidos caem na agenda dele',
  `TOKEN` varchar(64) NOT NULL COMMENT 'Código aleatório do link público (gerar um novo desliga o anterior)',
  `ATIVO` char(1) NOT NULL DEFAULT 'S' COMMENT 'N = o link não aceita pedidos',
  `TITULO` varchar(100) NOT NULL DEFAULT '' COMMENT 'Título da página (ex.: Agende uma conversa com ...)',
  `APRESENTACAO` text COMMENT 'Texto de apresentação mostrado na página',
  `ANTECEDENCIA_MIN` int(10) NOT NULL DEFAULT '240' COMMENT 'Antecedência mínima do pedido, em minutos',
  `DIAS_JANELA` int(10) NOT NULL DEFAULT '30' COMMENT 'Até quantos dias à frente aceita pedidos',
  `INTERVALO_MIN` int(10) NOT NULL DEFAULT '0' COMMENT 'Intervalo livre antes e depois de cada compromisso, em minutos',
  `LIMITE_DIA` int(10) NOT NULL DEFAULT '0' COMMENT 'Máximo de reuniões pelo link por dia (0 = sem limite)',
  `USUARIO_ID` int(10) DEFAULT NULL,
  `DATA_CADASTRO` datetime NOT NULL,
  `DATA_ALTERACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_AGENDA_LINK_COLABORADOR` (`COLABORADOR_ID`),
  UNIQUE KEY `UNQ_AGENDA_LINK_TOKEN` (`TOKEN`),
  CONSTRAINT `FK_AGENDA_LINK_COLABORADOR` FOREIGN KEY (`COLABORADOR_ID`) REFERENCES `${DB_PREFIX}_publico`.`cad_vend` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Agenda: link de agendamento de cada colaborador (SAX Web)';

-- 3. Tipos de reunião do link ------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`agenda_link_tipo` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `LINK_ID` int(11) NOT NULL,
  `TITULO` varchar(100) NOT NULL DEFAULT '',
  `DESCRICAO` varchar(500) NOT NULL DEFAULT '',
  `DURACAO_MIN` smallint(5) NOT NULL DEFAULT '30',
  `LOCAL` varchar(100) NOT NULL DEFAULT '' COMMENT 'Ex.: Online, Escritório, Por telefone',
  `CONFIRMAR_AUTOMATICO` char(1) NOT NULL DEFAULT 'N' COMMENT 'S = o pedido vira compromisso sem esperar a resposta do colaborador',
  `ATIVO` char(1) NOT NULL DEFAULT 'S',
  `ORDEM` smallint(5) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`),
  KEY `IDX_AGENDA_LINK_TIPO_LINK` (`LINK_ID`, `ORDEM`),
  CONSTRAINT `FK_AGENDA_LINK_TIPO_LINK` FOREIGN KEY (`LINK_ID`) REFERENCES `agenda_link` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Agenda: tipos de reunião do link de agendamento (SAX Web)';

-- 4. Horários livres por dia da semana ---------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`agenda_link_horario` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `LINK_ID` int(11) NOT NULL,
  `DIA_SEMANA` tinyint(1) NOT NULL COMMENT '0 = domingo ... 6 = sábado',
  `HORA_INICIO` time NOT NULL,
  `HORA_FIM` time NOT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_AGENDA_LINK_HORARIO_LINK` (`LINK_ID`, `DIA_SEMANA`),
  CONSTRAINT `FK_AGENDA_LINK_HORARIO_LINK` FOREIGN KEY (`LINK_ID`) REFERENCES `agenda_link` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Agenda: horários livres do link de agendamento (SAX Web)';

-- 5. Pedidos de reunião ------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`agenda_solicitacao` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `LINK_ID` int(11) NOT NULL,
  `TIPO_ID` int(11) DEFAULT NULL,
  `COLABORADOR_ID` int(10) NOT NULL COMMENT 'Dono do link no momento do pedido',
  `TIPO_TITULO` varchar(100) NOT NULL DEFAULT '' COMMENT 'Tipo de reunião como estava no pedido',
  `LOCAL` varchar(100) NOT NULL DEFAULT '',
  `INICIO` datetime NOT NULL COMMENT 'Horário de Brasília',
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
  `TOKEN_CANCELAR` varchar(64) NOT NULL COMMENT 'Código do link de cancelamento enviado por e-mail',
  `PAGINA` varchar(1000) NOT NULL DEFAULT '' COMMENT 'Endereço da página do link (para montar o link de cancelamento)',
  `IP` varchar(45) NOT NULL DEFAULT '',
  `NAVEGADOR` varchar(255) NOT NULL DEFAULT '',
  `EMAIL_SITUACAO` varchar(255) NOT NULL DEFAULT '' COMMENT 'Resultado do último e-mail a quem pediu (vazio = enviado)',
  `USUARIO_RESPOSTA` int(10) DEFAULT NULL,
  `DATA_CADASTRO` datetime NOT NULL,
  `DATA_RESPOSTA` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_AGENDA_SOLICITACAO_CANCELAR` (`TOKEN_CANCELAR`),
  KEY `IDX_AGENDA_SOLICITACAO_COLAB` (`COLABORADOR_ID`, `SITUACAO`, `INICIO`),
  KEY `IDX_AGENDA_SOLICITACAO_LINK` (`LINK_ID`, `INICIO`),
  KEY `IDX_AGENDA_SOLICITACAO_AGENDA` (`AGENDA_ID`),
  CONSTRAINT `FK_AGENDA_SOLICITACAO_LINK` FOREIGN KEY (`LINK_ID`) REFERENCES `agenda_link` (`ID`),
  CONSTRAINT `FK_AGENDA_SOLICITACAO_AGENDA` FOREIGN KEY (`AGENDA_ID`) REFERENCES `agenda` (`ID_AGENDA`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Agenda: pedidos de reunião feitos pelo link de agendamento (SAX Web)';

-- 6. Permissão 578.06 - Link de agendamento ----------------------------------------------------------------------------
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT COALESCE((SELECT f.PERMISSOES_ITEM_ID FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` f WHERE CONVERT(f.ITEM_IDX USING utf8mb4) = '578.01' LIMIT 1), 0),
       '578', 'Agenda - Vendas > Utilitários', 'Link de agendamento', '06', '578.06', NULL
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE CONVERT(x.ITEM_IDX USING utf8mb4) = '578.06');
