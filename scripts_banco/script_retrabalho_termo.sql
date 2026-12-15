-- ==============================================================================
-- PPCP > Retrabalhos: termo de entrega (SAX Web) — docs/retrabalhos/termo_entrega.md
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Termo de entrega do item refeito: PDF para imprimir e colher a assinatura na obra e, com o XKEYchat ativo na
-- empresa do retrabalho, pedido de confirmação pelo WhatsApp ao responsável na obra (SIM confirma e o retrabalho
-- passa para resolvido; NÃO ou outra resposta deixa o termo "com problema" e avisa no sino).
--
--   1. retrabalho_termo           os termos gerados/enviados (vários por retrabalho: reenvio, novo responsável).
--                                 Some junto com o retrabalho (ON DELETE CASCADE: tabela só do SAX Web). ENVIO_ID
--                                 aponta para a mensagem na fila do XKEYchat (xkeychat_envio.ID; sem chave
--                                 estrangeira: a fila pode ser limpa) e ANEXO_ID para o termo assinado anexado
--                                 (retrabalho_anexo.ID; ON DELETE SET NULL)
--   2. empresa_parametros.retrabalho_termo_texto / retrabalho_termo_mensagem
--                                 texto da declaração do PDF e da mensagem do WhatsApp (vazio = texto padrão da API).
--                                 Parâmetros e Configurações > Empresas > Parâmetros da empresa > Regras das telas
--   3. Permissão 1048.09 - Termo de entrega (gerar, enviar, reenviar e anexar o termo assinado)
--      Também no PERMISSOES.xml do desktop (9ª linha da chave 1048, depois da 08 Alterar situação). Ninguém recebe a permissão: os supervisores liberam.
--
-- Impacto no SAX desktop: nenhum (tabela nova; as colunas novas de empresa_parametros são só do SAX Web).
-- Reexecutável: tabela, colunas e permissão só são criadas se ainda não existirem.
-- Rodar depois do script_retrabalhos.sql e do script_retrabalho_situacao_permissao.sql (1048.08).
-- ==============================================================================

SET NAMES utf8mb4;

USE `${DB_PREFIX}_principal`;

-- 1. Termos de entrega --------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `retrabalho_termo` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `RETRABALHO` INT(11) NOT NULL COMMENT 'retrabalho.CODIGO',
  `FILIAL` INT(10) NOT NULL DEFAULT 0 COMMENT 'empresas.FILIAL do retrabalho no momento do termo',
  `DATA_ENTREGA` DATE NOT NULL,
  `HORA_ENTREGA` TIME DEFAULT NULL,
  `RESPONSAVEL` VARCHAR(100) NOT NULL DEFAULT '' COMMENT 'Responsável na obra que recebe',
  `DOCUMENTO` VARCHAR(30) NOT NULL DEFAULT '' COMMENT 'Documento do responsável (opcional)',
  `OBSERVACAO` VARCHAR(1000) NOT NULL DEFAULT '',
  `FORMA` CHAR(1) NOT NULL DEFAULT 'P' COMMENT 'P só PDF (assinatura no papel), X XKEYchat, W WhatsApp Web',
  `CELULAR` VARCHAR(20) NOT NULL DEFAULT '' COMMENT '55 + DDD + número (X e W)',
  `SITUACAO` CHAR(1) NOT NULL DEFAULT 'G' COMMENT 'G gerado (aguardando assinatura), A aguardando resposta, C confirmado, D com problema',
  `ENVIO_ID` INT(11) DEFAULT NULL COMMENT 'xkeychat_envio.ID da mensagem de confirmação',
  `DATA_ENVIO` DATETIME DEFAULT NULL,
  `RESPOSTA` VARCHAR(1000) DEFAULT NULL COMMENT 'Texto respondido no WhatsApp',
  `RESPOSTA_MENSAGEM_ID` VARCHAR(64) DEFAULT NULL,
  `DATA_RESPOSTA` DATETIME DEFAULT NULL,
  `CONFIRMADO_POR` CHAR(1) DEFAULT NULL COMMENT 'W resposta no WhatsApp, A termo assinado anexado, M manual',
  `ANEXO_ID` INT(11) DEFAULT NULL COMMENT 'retrabalho_anexo.ID do termo assinado',
  `CRIADO_POR` INT(10) NOT NULL DEFAULT 0,
  `CRIADO_EM` DATETIME DEFAULT NULL,
  `ALTERADO_POR` INT(10) NOT NULL DEFAULT 0,
  `ALTERADO_EM` DATETIME DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IX_RETRABALHO_TERMO_RETRABALHO` (`RETRABALHO`),
  KEY `IX_RETRABALHO_TERMO_SITUACAO` (`FILIAL`, `SITUACAO`, `DATA_ENVIO`),
  KEY `IX_RETRABALHO_TERMO_ENVIO` (`ENVIO_ID`),
  KEY `IX_RETRABALHO_TERMO_ANEXO` (`ANEXO_ID`),
  CONSTRAINT `FK_RETRABALHO_TERMO_RETRABALHO` FOREIGN KEY (`RETRABALHO`)
    REFERENCES `retrabalho` (`CODIGO`) ON DELETE CASCADE,
  CONSTRAINT `FK_RETRABALHO_TERMO_ANEXO` FOREIGN KEY (`ANEXO_ID`)
    REFERENCES `retrabalho_anexo` (`ID`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: termos de entrega dos retrabalhos (PPCP > Retrabalhos)';

-- 2. Parâmetros da empresa: textos do termo ---------------------------------------------------------------------
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros');

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'retrabalho_termo_texto');
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `retrabalho_termo_texto` TEXT NULL COMMENT ''Retrabalhos: declaração do termo de entrega em PDF (vazio = padrão)''',
  'SELECT ''retrabalho_termo_texto já existe (ou empresa_parametros não existe)'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'retrabalho_termo_mensagem');
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `retrabalho_termo_mensagem` TEXT NULL COMMENT ''Retrabalhos: mensagem do WhatsApp que pede a confirmação do termo (vazio = padrão)''',
  'SELECT ''retrabalho_termo_mensagem já existe (ou empresa_parametros não existe)'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 3. Permissão 1048.09 - Termo de entrega ------------------------------------------------------------------------
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT 0, '1048', 'Retrabalhos', 'Termo de entrega', '09', '1048.09', NULL
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1048.09');
