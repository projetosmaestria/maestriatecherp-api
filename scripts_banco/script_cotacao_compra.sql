-- ==============================================================================
-- Compras > Cotações no SAX Web (029 - Cotação): tabelas da web e índices de vínculo
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- A cotação continua nas tabelas do SAX desktop (cad_cota, pro_cota, ser_cota, for_cota e valor_cota): o desktop
-- lista, altera, imprime e gera orçamentos das cotações feitas na web. O que é só da web fica em tabelas novas,
-- ligadas pela chave natural (cotação, fornecedor, produto) — nunca pelo CODIGO de valor_cota, que o desktop apaga
-- e regrava ao alterar a cotação. Sem chave estrangeira (o desktop grava 0 para "sem vínculo"; a API valida).
--
--   1. cotacao_complemento          prazo para resposta, mensagem ao fornecedor, cancelamento e encerramento
--   2. cotacao_fornecedor_resposta  link do fornecedor (hash SHA-256 do código, validade, envio, acessos, situação)
--                                   e os dados gerais da resposta (prazos de pagamento, frete, validade, contato...)
--   3. cotacao_resposta_item        resposta por item (preço, desconto, IPI %, prazo, marca, código no fornecedor);
--                                   o preço e o desconto também são copiados para valor_cota, que o desktop lê
--   4. cotacao_link_acesso          registro de cada abertura/gravação do link (usado na etapa do link)
--   5. empresa_parametros           parâmetros da tela por empresa (prazo padrão de resposta, validade máxima do
--                                   link e mensagem padrão ao fornecedor), em Empresas > Parâmetros da empresa
--   6. Índices                      solic_compra(LIG_ID_COTACAO) e ser_cota(COTACAO)
--
-- Impacto no SAX desktop: nenhum campo novo nas tabelas dele; só dois índices (consultas mais rápidas, inclusive as
-- do próprio desktop). Rodar depois do script_separacao_caixa_parametros.sql (que cria empresa_parametros).
-- Reexecutável: cada tabela, coluna e índice só é criado se ainda não existir.
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

-- 1. Complemento da cotação ------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `cotacao_complemento` (
  `COTACAO` INT(10) NOT NULL COMMENT 'cad_cota.CODIGO',
  `PRAZO_RESPOSTA` DATETIME DEFAULT NULL COMMENT 'Data e hora limite para os fornecedores responderem',
  `MENSAGEM_FORNECEDOR` TEXT COMMENT 'Mensagem do comprador mostrada aos fornecedores',
  `CRIADO_POR` INT(10) NOT NULL DEFAULT 0 COMMENT 'cad_vend.CODIGO de quem criou pela web',
  `CRIADO_EM` DATETIME DEFAULT NULL,
  `ALTERADO_POR` INT(10) NOT NULL DEFAULT 0,
  `ALTERADO_EM` DATETIME DEFAULT NULL,
  `CANCELADA_EM` DATETIME DEFAULT NULL COMMENT 'Cancelamento pela web (cad_cota.SITUACAO = RE)',
  `CANCELADA_POR` INT(10) NOT NULL DEFAULT 0,
  `MOTIVO_CANCELAMENTO` VARCHAR(500) NOT NULL DEFAULT '',
  `ENCERRADA_EM` DATETIME DEFAULT NULL COMMENT 'Orçamentos gerados ou cancelada: encerra os links dos fornecedores',
  `ORIGEM_COTACAO` INT(10) NOT NULL DEFAULT 0 COMMENT 'Cotação de onde esta foi duplicada',
  PRIMARY KEY (`COTACAO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: complemento da cotação de compra (cad_cota)';

-- 2. Link e resposta de cada fornecedor da cotação -------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `cotacao_fornecedor_resposta` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `COTACAO` INT(10) NOT NULL COMMENT 'cad_cota.CODIGO',
  `FORNECEDOR` INT(10) NOT NULL COMMENT 'cad_forn.CODIGO (o mesmo de for_cota)',
  `TOKEN_HASH` CHAR(64) DEFAULT NULL COMMENT 'SHA-256 do código do link; NULL = sem link ativo',
  `LINK_CRIADO_EM` DATETIME DEFAULT NULL,
  `LINK_CRIADO_POR` INT(10) NOT NULL DEFAULT 0,
  `LINK_EXPIRA_EM` DATETIME DEFAULT NULL,
  `LINK_REVOGADO_EM` DATETIME DEFAULT NULL,
  `EMAIL_ENVIO` VARCHAR(120) NOT NULL DEFAULT '' COMMENT 'E-mail usado no envio (vazio = o do cadastro)',
  `CELULAR_ENVIO` VARCHAR(20) NOT NULL DEFAULT '' COMMENT 'Celular usado no envio (vazio = o do cadastro)',
  `ENVIADO_EM` DATETIME DEFAULT NULL,
  `ENVIADO_POR` INT(10) NOT NULL DEFAULT 0,
  `ENVIADO_CANAL` CHAR(1) DEFAULT NULL COMMENT 'W WhatsApp, E e-mail, C link copiado',
  `ENVIADO_PARA` VARCHAR(255) NOT NULL DEFAULT '',
  `SITUACAO` CHAR(1) NOT NULL DEFAULT 'N' COMMENT 'N não enviado, E enviado, V visto, R rascunho, C respondida, D recusou, X encerrado',
  `PRIMEIRO_ACESSO` DATETIME DEFAULT NULL,
  `ULTIMO_ACESSO` DATETIME DEFAULT NULL,
  `ACESSOS` INT(11) NOT NULL DEFAULT 0,
  `RESPONDIDO_EM` DATETIME DEFAULT NULL,
  `RESPONDIDO_POR` CHAR(1) DEFAULT NULL COMMENT 'F fornecedor pelo link, C comprador',
  `RESPONDIDO_USUARIO` INT(10) NOT NULL DEFAULT 0 COMMENT 'cad_vend.CODIGO quando o comprador digitou',
  `CONTATO_NOME` VARCHAR(80) NOT NULL DEFAULT '' COMMENT 'Quem respondeu pelo fornecedor',
  `CONDICAO_PAGAMENTO` VARCHAR(100) NOT NULL DEFAULT '' COMMENT 'Texto livre (complemento dos prazos)',
  `PRAZOS_DIAS` VARCHAR(60) NOT NULL DEFAULT '' COMMENT 'Prazos de pagamento em dias (ex.: 30/60/90): parcelas do orçamento gerado',
  `TIPO_FRETE` CHAR(1) NOT NULL DEFAULT '' COMMENT 'C CIF (por conta do fornecedor), F FOB (por conta do comprador)',
  `VALOR_FRETE` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `VALIDADE_PROPOSTA` DATE DEFAULT NULL,
  `PRAZO_ENTREGA_DIAS` INT(11) NOT NULL DEFAULT 0 COMMENT 'Prazo de entrega geral (dias)',
  `OBSERVACAO` VARCHAR(1000) NOT NULL DEFAULT '',
  `MOTIVO_RECUSA` VARCHAR(500) NOT NULL DEFAULT '',
  `ALTERADO_EM` DATETIME DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_COTACAO_FORNECEDOR` (`COTACAO`, `FORNECEDOR`),
  UNIQUE KEY `UK_TOKEN_HASH` (`TOKEN_HASH`),
  KEY `IX_FORNECEDOR` (`FORNECEDOR`),
  KEY `IX_SITUACAO` (`SITUACAO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: link e resposta do fornecedor na cotação de compra';

-- 3. Resposta por item -----------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `cotacao_resposta_item` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `COTACAO` INT(10) NOT NULL,
  `FORNECEDOR` INT(10) NOT NULL,
  `PROD_SERV` CHAR(1) NOT NULL DEFAULT 'P' COMMENT 'P produto, S serviço (como valor_cota)',
  `COD_PROD_SERV` INT(10) NOT NULL,
  `DISPONIVEL` CHAR(1) NOT NULL DEFAULT 'S' COMMENT 'N = o fornecedor não tem / não vai cotar o item',
  `PRECO` DECIMAL(16,7) NOT NULL DEFAULT 0 COMMENT 'Preço unitário (na unidade de compra do item)',
  `DESCONTO` DECIMAL(10,2) NOT NULL DEFAULT 0 COMMENT 'Desconto por unidade, em R$ (como valor_cota.DESCONTO)',
  `PERC_IPI` DECIMAL(5,2) NOT NULL DEFAULT 0,
  `PRAZO_ENTREGA_DIAS` INT(11) NOT NULL DEFAULT 0,
  `MARCA` VARCHAR(60) NOT NULL DEFAULT '',
  `CODIGO_FORNECEDOR` VARCHAR(60) NOT NULL DEFAULT '',
  `OBSERVACAO` VARCHAR(500) NOT NULL DEFAULT '',
  `ALTERADO_EM` DATETIME DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_ITEM` (`COTACAO`, `FORNECEDOR`, `PROD_SERV`, `COD_PROD_SERV`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: resposta do fornecedor por item da cotação de compra';

-- 4. Acessos ao link -------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `cotacao_link_acesso` (
  `ID` BIGINT(20) NOT NULL AUTO_INCREMENT,
  `RESPOSTA_ID` INT(11) NOT NULL COMMENT 'cotacao_fornecedor_resposta.ID',
  `DATA_HORA` DATETIME NOT NULL,
  `IP` VARCHAR(45) NOT NULL DEFAULT '',
  `NAVEGADOR` VARCHAR(255) NOT NULL DEFAULT '',
  `ACAO` CHAR(1) NOT NULL COMMENT 'V visto, R rascunho, E enviada, D recusa, X encerrada',
  PRIMARY KEY (`ID`),
  KEY `IX_RESPOSTA` (`RESPOSTA_ID`, `DATA_HORA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: acessos ao link da cotação de compra';

-- 5. Parâmetros da tela por empresa (empresa_parametros, tabela só do SAX Web) ----------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'cotacao_prazo_resposta_dias');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `cotacao_prazo_resposta_dias` INT(11) NOT NULL DEFAULT 3 COMMENT ''Cotações: prazo padrão para os fornecedores responderem (dias)''',
  'SELECT ''cotacao_prazo_resposta_dias já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'cotacao_validade_link_dias');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `cotacao_validade_link_dias` INT(11) NOT NULL DEFAULT 30 COMMENT ''Cotações: validade máxima do link do fornecedor (dias, até 60)''',
  'SELECT ''cotacao_validade_link_dias já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'cotacao_mensagem_padrao');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `cotacao_mensagem_padrao` TEXT COMMENT ''Cotações: mensagem padrão ao fornecedor (marcadores {fornecedor} {empresa} {cotacao} {prazo} {link}); vazio = a do sistema''',
  'SELECT ''cotacao_mensagem_padrao já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 6. Índices nas tabelas do desktop ----------------------------------------------------------------------------
-- Solicitações de compra ligadas à cotação (trazer pendentes, excluir, gerar orçamentos)
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'solic_compra' AND INDEX_NAME = 'IX_LIG_ID_COTACAO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`solic_compra` ADD INDEX `IX_LIG_ID_COTACAO` (`LIG_ID_COTACAO`)',
  'SELECT ''IX_LIG_ID_COTACAO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Serviços da cotação (ser_cota só tinha índice em SEQUENCIA e SERVICO)
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'ser_cota' AND INDEX_NAME = 'IX_COTACAO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`ser_cota` ADD INDEX `IX_COTACAO` (`COTACAO`)',
  'SELECT ''IX_COTACAO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
