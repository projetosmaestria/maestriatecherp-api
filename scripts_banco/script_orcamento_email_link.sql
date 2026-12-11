-- ==============================================================================
-- Orçamentos: conta de e-mail da empresa e do colaborador, assunto do e-mail e link online do orçamento (11/12/2026)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Serviço: services/vendas/orcamento_email.js (envio) e controllers/vendas/orcamento_link*.js (link)
--
--   1. cad_vend (publico)            ENVIO_EMAIL_ORCAMENTO: de qual conta sai o e-mail do orçamento deste vendedor
--                                    P = segue o padrão da empresa (empresas.EMAIL_VENDEDOR_ORCAMENTO, como o desktop)
--                                    C = sempre a conta do colaborador (cad_vend.HOST_EMAIL...; incompleta = a da empresa)
--                                    E = sempre a conta da empresa (empresas.*_EMAIL_ORCAMENTO)
--                                    A conta do colaborador usa as colunas que o desktop já tem (TIPO_CONFIG_EMAIL,
--                                    NOME_EMAIL, HOST_EMAIL, PORTA_EMAIL, USUARIO_EMAIL, SENHA_EMAIL...): nada novo nelas.
--   2. empresa_parametros (principal) orcamento_email_assunto (assunto do e-mail, com marcadores; vazio = o do sistema)
--                                    e orcamento_validade_link_dias (validade máxima do link online, padrão 30, até 90)
--   3. orcamento_link (principal)    link online do orçamento/pedido para o cliente (sem login). O banco guarda o SHA-256
--                                    do código (TOKEN_HASH, único, usado para achar o link) e o código cifrado pela API
--                                    (TOKEN_CIFRADO, para mandar o mesmo link de novo sem invalidar o já enviado);
--                                    validade, revogação, último envio e acessos. FASE = O (orçamento em aberto: o link
--                                    encerra quando vira pedido) ou P (pedido)
--   4. orcamento_link_acesso         cada acesso (V abriu, D baixou o PDF), com IP e navegador
--
-- Chave estrangeira só entre as duas tabelas novas (apagar o link apaga os acessos). ORCAMENTO_ID sem chave estrangeira
-- (o desktop exclui orçamentos sem saber da tabela): a API confere o orçamento a cada acesso.
--
-- Impacto no SAX desktop: uma coluna nova com valor padrão em cad_vend, que o desktop ignora (no desktop vale só a regra
-- da empresa, EMAIL_VENDEDOR_ORCAMENTO). Tabelas novas usadas só pelo SAX Web. Nenhum dado existente é alterado.
-- Reexecutável (CREATE TABLE IF NOT EXISTS e cada coluna conferida antes de criar).
-- ==============================================================================

SET NAMES utf8mb4;

-- ---------------------------------------------------------------- 1. cad_vend
USE `${DB_PREFIX}_publico`;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico'
                 AND TABLE_NAME = 'cad_vend' AND COLUMN_NAME = 'ENVIO_EMAIL_ORCAMENTO') = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`cad_vend` ADD COLUMN `ENVIO_EMAIL_ORCAMENTO` CHAR(1) NULL DEFAULT ''P'' COMMENT ''SAX Web: conta do e-mail do orcamento (P padrao da empresa, C colaborador, E empresa)''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- ---------------------------------------------------------------- 2. empresa_parametros
USE `${DB_PREFIX}_principal`;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
                 AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'orcamento_email_assunto') = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `orcamento_email_assunto` VARCHAR(200) NULL COMMENT ''Orcamentos: assunto do e-mail (marcadores {tipo} {numero} {cliente} {empresa} {vendedor}); vazio = o do sistema''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
                 AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'orcamento_validade_link_dias') = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `orcamento_validade_link_dias` INT(11) NOT NULL DEFAULT ''30'' COMMENT ''Orcamentos: validade maxima do link online (dias, ate 90)''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- ---------------------------------------------------------------- 3 e 4. link online
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`orcamento_link` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `ORCAMENTO_ID` int(10) NOT NULL COMMENT 'principal.cad_orca.CODIGO',
  `FILIAL` int(10) DEFAULT NULL COMMENT 'principal.empresas.FILIAL do orcamento',
  `FASE` char(1) NOT NULL DEFAULT 'O' COMMENT 'O orcamento em aberto (encerra ao virar pedido), P pedido',
  `TOKEN_HASH` char(64) NOT NULL COMMENT 'SHA-256 do codigo do link',
  `TOKEN_CIFRADO` varchar(200) DEFAULT NULL COMMENT 'Codigo cifrado pela API (AES-256-GCM), para reenviar o mesmo link',
  `CRIADO_EM` datetime NOT NULL,
  `CRIADO_POR` int(10) NOT NULL DEFAULT '0' COMMENT 'publico.cad_vend.CODIGO',
  `EXPIRA_EM` datetime NOT NULL,
  `REVOGADO_EM` datetime DEFAULT NULL,
  `REVOGADO_POR` int(10) DEFAULT NULL,
  `ENVIADO_EM` datetime DEFAULT NULL,
  `ENVIADO_POR` int(10) DEFAULT NULL,
  `ENVIADO_CANAL` char(1) DEFAULT NULL COMMENT 'C copiado, W WhatsApp Web, X XKEYchat, E e-mail',
  `ENVIADO_PARA` varchar(255) DEFAULT NULL,
  `PRIMEIRO_ACESSO` datetime DEFAULT NULL,
  `ULTIMO_ACESSO` datetime DEFAULT NULL,
  `ACESSOS` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_ORCAMENTO_LINK_TOKEN` (`TOKEN_HASH`),
  KEY `IDX_ORCAMENTO_LINK_ORCAMENTO` (`ORCAMENTO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: link online do orcamento/pedido para o cliente';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`orcamento_link_acesso` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `LINK_ID` int(10) NOT NULL,
  `DATA_HORA` datetime NOT NULL,
  `IP` varchar(45) NOT NULL DEFAULT '',
  `NAVEGADOR` varchar(255) DEFAULT NULL,
  `ACAO` char(1) NOT NULL DEFAULT 'V' COMMENT 'V abriu, D baixou o PDF',
  PRIMARY KEY (`ID`),
  KEY `IDX_ORCAMENTO_LINK_ACESSO_LINK` (`LINK_ID`, `DATA_HORA`),
  CONSTRAINT `FK_ORCAMENTO_LINK_ACESSO_LINK` FOREIGN KEY (`LINK_ID`) REFERENCES `${DB_PREFIX}_principal`.`orcamento_link` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: acessos ao link online do orcamento';

-- conferência: ENVIO_EMAIL_ORCAMENTO, as duas colunas de empresa_parametros e as duas tabelas
SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE FROM information_schema.COLUMNS
 WHERE (TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_vend' AND COLUMN_NAME = 'ENVIO_EMAIL_ORCAMENTO')
    OR (TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME LIKE 'orcamento%');
SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME LIKE 'orcamento_link%';
