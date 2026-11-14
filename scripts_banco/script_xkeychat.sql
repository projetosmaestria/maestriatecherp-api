-- ==============================================================================
-- XKEYchat (WhatsApp oficial da Xkey) no SAX Web (14/11/2026)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Levantamento e decisões: api/docs/xkeychat/README.md
--
--   1. integracao_helena (principal)          configuração do XKEYchat por empresa (tabela do desktop, nome mantido):
--                                             chave única em EMPRESA_ID — só é criada quando NÃO há empresa repetida
--                                             (repetidas não são apagadas: o script deixa como está e a revisão relata)
--   2. cad_clie (publico)                     índice em HELENA_ID (id do contato no XKEYchat) e coluna nova
--                                             NAO_RECEBER_WHATSAPP (S = o cliente pediu para não receber mensagens)
--   3. parametros_cobranca_automatica         coluna nova SAXWEB_ATIVO: situação da regra enquanto a cobrança
--      (principal)                            automática da empresa é feita pelo SAX Web (o ATIVO fica 'N' para o
--                                             serviço do desktop pular a regra; ver docs/xkeychat/README.md)
--   4. pendencias_integracao (principal)      valor 'XKEYCHAT' na lista de integrações (API), acrescentado ao fim
--   5. xkeychat_configuracao (principal)      NOVA, só da web: cobrança automática pela web, horário e última execução
--   6. xkeychat_envio (principal)             NOVA, só da web: fila e histórico dos envios (situação, tentativas, erro)
--   7. xkeychat_envio_arquivo (principal)     NOVA, só da web: anexo do envio até ser enviado (PDF do boleto etc.)
--   8. xkeychat_trava (principal)             NOVA, só da web: uma execução por vez das rotinas agendadas, por base
--   9. Permissão 1032 - XKEYchat (Configurações, ao lado da 433 - Integrações SAX)
--
-- Impacto no SAX desktop: as colunas novas têm valor padrão (o desktop não precisa gravá-las); o valor 'XKEYCHAT' no
-- fim da lista de integrações não muda as que já existem. O desktop não lê as tabelas novas. Sem chave estrangeira nova.
-- Reexecutável (CREATE TABLE IF NOT EXISTS; colunas, índices e valores conferidos antes).
-- ==============================================================================

SET NAMES utf8;

-- 1. integracao_helena: uma configuração por empresa (só sem repetidas) ------------------------------------------------
USE `${DB_PREFIX}_principal`;

SET @repetidas := (SELECT COUNT(*) FROM (SELECT EMPRESA_ID FROM `${DB_PREFIX}_principal`.`integracao_helena`
                    GROUP BY EMPRESA_ID HAVING COUNT(*) > 1) r);
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_helena' AND INDEX_NAME = 'UNQ_INTEGRACAO_HELENA_EMPRESA');
SET @sql := IF(@existe = 0 AND @repetidas = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_helena` ADD UNIQUE KEY `UNQ_INTEGRACAO_HELENA_EMPRESA` (`EMPRESA_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 3. parametros_cobranca_automatica: situação da regra enquanto a web faz a cobrança --------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'parametros_cobranca_automatica' AND COLUMN_NAME = 'SAXWEB_ATIVO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`parametros_cobranca_automatica` ADD COLUMN `SAXWEB_ATIVO` CHAR(1) DEFAULT NULL COMMENT ''SAX Web: S/N = regra ativa na web enquanto a empresa usa a cobranca automatica do SAX Web (ATIVO fica N para o desktop pular). NULL = regra do desktop''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 4. pendencias_integracao: 'XKEYCHAT' no fim da lista de integrações (mantém as que a base já tem) -----------------
SET @tipo := (SELECT COLUMN_TYPE FROM information_schema.COLUMNS
               WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'pendencias_integracao' AND COLUMN_NAME = 'API');
SET @sql := IF(@tipo IS NOT NULL AND @tipo NOT LIKE '%''XKEYCHAT''%',
  CONCAT('ALTER TABLE `${DB_PREFIX}_principal`.`pendencias_integracao` MODIFY `API` ', LEFT(@tipo, LENGTH(@tipo) - 1), ',''XKEYCHAT'') DEFAULT ''XKEY'''),
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 5. Configuração do XKEYchat que só a web usa ------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`xkeychat_configuracao` (
  `EMPRESA_ID` int(10) NOT NULL,
  `COBRANCA_AUTOMATICA` char(1) NOT NULL DEFAULT 'N' COMMENT 'S = a cobrança automática da empresa é feita pelo SAX Web (o desktop deixa de enviar)',
  `HORA_INICIO` time NOT NULL DEFAULT '09:00:00' COMMENT 'Início da janela de envio da cobrança automática',
  `HORA_FIM` time NOT NULL DEFAULT '18:00:00' COMMENT 'Fim da janela de envio',
  `ULTIMA_COBRANCA` date DEFAULT NULL COMMENT 'Dia da última cobrança automática concluída',
  `ULTIMA_EXECUCAO` datetime DEFAULT NULL,
  `ULTIMA_MENSAGEM` text,
  `USUARIO_ID` int(10) DEFAULT NULL,
  `DATA_ALTERACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='XKEYchat: configurações só do SAX Web, por empresa';

-- 6. Fila e histórico dos envios ---------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`xkeychat_envio` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Empresa do documento (título, nota, pedido...), não a do usuário',
  `ORIGEM` varchar(30) NOT NULL DEFAULT '' COMMENT 'cobranca_carta, cobranca_boleto, cobranca_automatica, link_pagamento, pedido, orcamento, nfe, mensagem, aniversario, cotacao',
  `REGISTRO_TABELA` varchar(40) NOT NULL DEFAULT '' COMMENT 'Tabela do documento (ct_receb, cad_nf, pedido...)',
  `REGISTRO_ID` int(11) NOT NULL DEFAULT '0',
  `CLIENTE_ID` int(11) DEFAULT NULL,
  `FORNECEDOR_ID` int(11) DEFAULT NULL,
  `DESTINATARIO` varchar(150) NOT NULL DEFAULT '' COMMENT 'Nome de quem recebe (como estava no envio)',
  `TELEFONE` varchar(20) NOT NULL DEFAULT '' COMMENT '55 + DDD + número',
  `TIPO` varchar(10) NOT NULL DEFAULT 'TEXTO' COMMENT 'TEXTO, MODELO (template aprovado) ou ARQUIVO',
  `TEXTO` mediumtext,
  `MODELO_ID` varchar(64) DEFAULT NULL COMMENT 'Template do XKEYchat',
  `PARAMETROS` text COMMENT 'Variáveis do template (JSON)',
  `ARQUIVO_NOME` varchar(150) DEFAULT NULL,
  `ARQUIVO_TIPO` varchar(80) DEFAULT NULL,
  `CANAL` varchar(20) DEFAULT NULL COMMENT 'Telefone do canal que envia (vazio = canal padrão)',
  `OPCOES` text COMMENT 'Atendente, equipe, robô e carteira (JSON)',
  `CARTA_COBRANCA_ID` int(10) DEFAULT NULL,
  `REGRA_COBRANCA_ID` int(10) DEFAULT NULL,
  `LOTE` varchar(36) DEFAULT NULL COMMENT 'Envios feitos juntos (mesmo clique ou mesma execução)',
  `SITUACAO` varchar(12) NOT NULL DEFAULT 'PENDENTE' COMMENT 'PENDENTE, ENVIANDO, ENVIADO, ENTREGUE, LIDO, FALHA, CANCELADO, BLOQUEADO',
  `TENTATIVAS` tinyint(3) NOT NULL DEFAULT '0',
  `PROXIMA_TENTATIVA` datetime DEFAULT NULL,
  `MENSAGEM_ID` varchar(64) DEFAULT NULL COMMENT 'Id da mensagem no XKEYchat',
  `SESSAO_ID` varchar(64) DEFAULT NULL,
  `ERRO` text,
  `USUARIO_ID` int(10) DEFAULT NULL,
  `DATA_CADASTRO` datetime NOT NULL,
  `DATA_ENVIO` datetime DEFAULT NULL,
  `DATA_SITUACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_XKEYCHAT_ENVIO_FILA` (`SITUACAO`, `PROXIMA_TENTATIVA`),
  KEY `IDX_XKEYCHAT_ENVIO_MENSAGEM` (`MENSAGEM_ID`),
  KEY `IDX_XKEYCHAT_ENVIO_REGISTRO` (`REGISTRO_TABELA`, `REGISTRO_ID`),
  KEY `IDX_XKEYCHAT_ENVIO_CLIENTE` (`CLIENTE_ID`),
  KEY `IDX_XKEYCHAT_ENVIO_DATA` (`EMPRESA_ID`, `DATA_CADASTRO`),
  KEY `IDX_XKEYCHAT_ENVIO_LOTE` (`LOTE`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='XKEYchat: fila e histórico dos envios de WhatsApp (SAX Web)';

-- 7. Anexo do envio (apagado depois de enviado) ------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`xkeychat_envio_arquivo` (
  `ENVIO_ID` int(11) NOT NULL,
  `CONTEUDO` mediumblob NOT NULL,
  PRIMARY KEY (`ENVIO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='XKEYchat: anexo do envio até ser enviado (SAX Web)';

-- 8. Trava das rotinas (uma execução por vez, por base) -----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`xkeychat_trava` (
  `NOME` varchar(40) NOT NULL COMMENT 'fila, cobranca_automatica',
  `DONO` varchar(60) NOT NULL DEFAULT '',
  `ATE` datetime NOT NULL COMMENT 'Vale até (depois disso outra execução pode assumir)',
  PRIMARY KEY (`NOME`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='XKEYchat: trava das rotinas agendadas (SAX Web)';

-- 9. Permissão 1032 - XKEYchat (Configurações, depois da 433 - Integrações SAX) ----------------------------------------
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1032 - XKEYchat'), '1032', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao IN ('433', '1014', '315')
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1032')
 ORDER BY FIELD(i.opcao, '433', '1014', '315')
 LIMIT 1;

INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1032', 'XKEYchat', 'Consultar envios', '01', '1032.01', NULL),
  (0, '1032', 'XKEYchat', 'Configurar a integração', '02', '1032.02', NULL),
  (0, '1032', 'XKEYchat', 'Enviar mensagens', '03', '1032.03', NULL),
  (0, '1032', 'XKEYchat', 'Reenviar e cancelar envios', '04', '1032.04', NULL),
  (0, '1032', 'XKEYchat', 'Relatórios', '05', '1032.05', NULL),
  (0, '1032', 'XKEYchat', 'Configurar a cobrança automática', '06', '1032.06', NULL);

-- 2. cad_clie: índice do contato no XKEYchat e "não receber mensagens por WhatsApp" -----------------------------------
USE `${DB_PREFIX}_publico`;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_clie' AND INDEX_NAME = 'IDX_CAD_CLIE_HELENA_ID');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`cad_clie` ADD INDEX `IDX_CAD_CLIE_HELENA_ID` (`HELENA_ID`(40))',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_clie' AND COLUMN_NAME = 'NAO_RECEBER_WHATSAPP');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`cad_clie` ADD COLUMN `NAO_RECEBER_WHATSAPP` CHAR(1) NOT NULL DEFAULT ''N'' COMMENT ''S = o cliente pediu para nao receber mensagens por WhatsApp (respeitado pelo SAX Web)''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
