-- ==============================================================================
-- Loja de integrações por empresa (SAX Web) e permissões 1013/1014
-- Tabelas: integracao_empresa (nova), permissoes_item, permissoes_funcoes (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Reexecutável. Rodar depois do script_motoristas_caixas_permissoes.sql (ITEM_CODIGO com 4 caracteres).
--
-- 1) Tabela integracao_empresa: integrações ativadas na Loja de integrações, por empresa (uma linha por
--    empresa e integração; desativar só marca ATIVO = 'N'). Ativar na loja só registra, para a integração
--    aparecer no menu Integrações; ligar de verdade continua na flag de cada integração (ex.:
--    integracao_conciliadora.ATIVO), na tela de configuração dela. INTEGRACAO é a chave do catálogo da API
--    (utils/integracoes_catalogo.js). Sem chave estrangeira (o desktop grava 0 para "sem vínculo" e as
--    empresas podem ser apagadas pelo suporte); a API valida a empresa e a chave ao gravar.
-- 2) Carga inicial: toda integração com a flag do desktop ligada entra como ativada (INSERT IGNORE: não
--    mexe no que já foi registrado). Só empresas que existem em empresas (registros órfãos ficam de fora).
-- 3) Permissões novas na faixa do SAX Web, ao lado de "315 - Cadastro/parâmetros de empresas"
--    (Aba Venda e Faturamento > Supervisor):
--      1013 - Loja de integrações:          .01 Consultar, .02 Ativar/desativar
--      1014 - Parâmetros das integrações:   .01 Consultar, .03 Alterar, .06 Testar conexão
--    Na transição, a tela da Conciliadora aceita também a 315 (.01 para consultar, .03 para alterar e testar).
-- Impacto no desktop: nenhum (tabela nova, só lida pelo SAX Web; o catálogo de permissões não é recarregado
-- pelo desktop).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- 1) Tabela -------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`integracao_empresa` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL,
  `INTEGRACAO` varchar(40) NOT NULL,
  `ATIVO` enum('S','N') NOT NULL DEFAULT 'S',
  `DATA_ATIVACAO` datetime DEFAULT NULL,
  `USUARIO_ATIVACAO_ID` int(10) DEFAULT NULL,
  `DATA_DESATIVACAO` datetime DEFAULT NULL,
  `USUARIO_DESATIVACAO_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_INTEGRACAO_EMPRESA` (`EMPRESA_ID`, `INTEGRACAO`),
  KEY `IDX_INTEGRACAO_EMPRESA_ATIVO` (`INTEGRACAO`, `ATIVO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Loja de integrações do SAX Web: integrações ativadas por empresa';

-- 2) Carga inicial: integrações ligadas no desktop --------------------------------
-- (gerada a partir de utils/integracoes_catalogo.js; cada bloco só roda se a tabela/coluna existir no cliente)

-- Tray: integracao_tray.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_tray' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''tray'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_tray` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Tray Corp: integracao_traycorp.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_traycorp' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''traycorp'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_traycorp` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Loja Integrada: integracao_lojaintegrada.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_lojaintegrada' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''lojaintegrada'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_lojaintegrada` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Magento 1: empresas.INTEGRACAO_MAGENTO_ATIVA
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresas' AND COLUMN_NAME IN ('INTEGRACAO_MAGENTO_ATIVA', 'FILIAL')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`FILIAL`, ''magento1'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`empresas` t WHERE t.`INTEGRACAO_MAGENTO_ATIVA` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Magento 2: integracao_magento2.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_magento2' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''magento2'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_magento2` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- VTEX: integracao_vtex.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_vtex' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''vtex'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_vtex` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Wapstore: integracao_wapstore.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_wapstore' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''wapstore'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_wapstore` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Commerce Plus: integracao_commerceplus.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_commerceplus' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''commerceplus'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_commerceplus` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- SIS eCommerce: integracao_sisecommerce.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_sisecommerce' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''sisecommerce'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_sisecommerce` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- GDPLACE: integracao_gdplace.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_gdplace' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''gdplace'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_gdplace` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- VirtueMart: empresas.INTEGRACAO_VIRTUEMART_ATIVA
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresas' AND COLUMN_NAME IN ('INTEGRACAO_VIRTUEMART_ATIVA', 'FILIAL')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`FILIAL`, ''virtuemart'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`empresas` t WHERE t.`INTEGRACAO_VIRTUEMART_ATIVA` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Site SAX: integracao_saxweb.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_saxweb' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''saxweb_site'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_saxweb` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Site SAX: empresas.INTEGRASAXWEB
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresas' AND COLUMN_NAME IN ('INTEGRASAXWEB', 'FILIAL')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`FILIAL`, ''saxweb_site'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`empresas` t WHERE t.`INTEGRASAXWEB` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- API Distribuidor: integracao_distribuidor.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_distribuidor' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''distribuidor'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_distribuidor` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Mercado Livre: integracao_mercadolivre.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_mercadolivre' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''mercadolivre'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_mercadolivre` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Xkey Marketplace: integracao_plug4market.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_plug4market' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''plug4market'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_plug4market` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- AnyMarket: integracao_anymarket.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_anymarket' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''anymarket'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_anymarket` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- SkyHub: integracao_skyhub.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_skyhub' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''skyhub'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_skyhub` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Integra Commerce: integracao_integracommerce.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_integracommerce' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''integracommerce'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_integracommerce` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Webcontinental: integracao_webcontinental.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_webcontinental' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''webcontinental'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_webcontinental` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Precode: empresas.INTEGRACAO_PRECODE
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresas' AND COLUMN_NAME IN ('INTEGRACAO_PRECODE', 'FILIAL')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`FILIAL`, ''precode'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`empresas` t WHERE t.`INTEGRACAO_PRECODE` IN (''ATIVO'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- MKX: empresas.INTEGRACAO_MKX
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresas' AND COLUMN_NAME IN ('INTEGRACAO_MKX', 'FILIAL')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`FILIAL`, ''mkx'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`empresas` t WHERE t.`INTEGRACAO_MKX` IN (''ATIVO'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Mercos: integracao_mercos.INTEGRACAO_MERCOS
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_mercos' AND COLUMN_NAME IN ('INTEGRACAO_MERCOS', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''mercos'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_mercos` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`INTEGRACAO_MERCOS` IN (''ATIVO'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Demander: integracao_demander.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_demander' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''demander'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_demander` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Solumobi: empresas.INTEGRACAO_SOLUMOBI
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresas' AND COLUMN_NAME IN ('INTEGRACAO_SOLUMOBI', 'FILIAL')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`FILIAL`, ''solumobi'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`empresas` t WHERE t.`INTEGRACAO_SOLUMOBI` IN (''ATIVO'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Conciliadora (cartões): integracao_conciliadora.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_conciliadora' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''conciliadora'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_conciliadora` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- BB Pay: integracao_bbpay.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_bbpay' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''bbpay'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_bbpay` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- XKEY Pagamentos: integracao_increazy.ATIVOECOMMERCE
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_increazy' AND COLUMN_NAME IN ('ATIVOECOMMERCE', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''increazy'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_increazy` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVOECOMMERCE` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- XKEY Pagamentos: integracao_increazy.ATIVOPAYMENT
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_increazy' AND COLUMN_NAME IN ('ATIVOPAYMENT', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''increazy'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_increazy` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVOPAYMENT` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- XKEY Pagamentos: integracao_increazy.ATIVOCONNECT
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_increazy' AND COLUMN_NAME IN ('ATIVOCONNECT', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''increazy'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_increazy` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVOCONNECT` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Pagar.me: integracao_pagarme.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_pagarme' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''pagarme'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_pagarme` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Mercado Pago: integracao_mercadopago.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_mercadopago' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''mercadopago'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_mercadopago` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- RT Solution: integracao_rtsolution.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_rtsolution' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''rtsolution'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_rtsolution` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Correios: empresas.CORREIO_ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresas' AND COLUMN_NAME IN ('CORREIO_ATIVO', 'FILIAL')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`FILIAL`, ''correios'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`empresas` t WHERE t.`CORREIO_ATIVO` IN (1)',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- ViPP: integracao_vipp.ATIVA
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_vipp' AND COLUMN_NAME IN ('ATIVA', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''vipp'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_vipp` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVA` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- ViPP: empresas.INTEGRACAO_VIPP_ATIVA
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresas' AND COLUMN_NAME IN ('INTEGRACAO_VIPP_ATIVA', 'FILIAL')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`FILIAL`, ''vipp'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`empresas` t WHERE t.`INTEGRACAO_VIPP_ATIVA` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Intelipost: integracao_intelipost.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_intelipost' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''intelipost'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_intelipost` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Frenet: integracao_frenet.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_frenet' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''frenet'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_frenet` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Datafrete: integracao_datafrete.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_datafrete' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''datafrete'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_datafrete` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Loggi: integracao_loggi.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_loggi' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''loggi'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_loggi` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- SSW: integracao_ssw.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_ssw' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''ssw'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_ssw` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Estoca: integracao_estoca.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_estoca' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''estoca'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_estoca` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Total Express: empresas.INTEGRACAO_TEX_ATIVA
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresas' AND COLUMN_NAME IN ('INTEGRACAO_TEX_ATIVA', 'FILIAL')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`FILIAL`, ''totalexpress'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`empresas` t WHERE t.`INTEGRACAO_TEX_ATIVA` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Qive: integracao_qive.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_qive' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''qive'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_qive` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- SIEG: integracao_sieg.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_sieg' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''sieg'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_sieg` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Onvio: integracao_onvio.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_onvio' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''onvio'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_onvio` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Questor: integracao_questor.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_questor' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''questor'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_questor` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- XKEYchat: integracao_helena.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_helena' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''xkeychat'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_helena` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- XKEYchat V2: integracao_xkeychat_v2.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_xkeychat_v2' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''xkeychat_v2'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_xkeychat_v2` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- XKEYchat v1: integracao_xkeychat.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_xkeychat' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''xkeychat_v1'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_xkeychat` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- MKTZAP: integracao_mktzap.INTEGRACAO_ATIVA
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_mktzap' AND COLUMN_NAME IN ('INTEGRACAO_ATIVA', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''mktzap'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_mktzap` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`INTEGRACAO_ATIVA` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- RD Station: integracao_rdstation.INTEGRACAO_ATIVA
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_rdstation' AND COLUMN_NAME IN ('INTEGRACAO_ATIVA', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''rdstation'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_rdstation` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`INTEGRACAO_ATIVA` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- BonifiQ: integracao_bonifiq.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_bonifiq' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''bonifiq'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_bonifiq` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Protheus WMS: integracao_protheuswms.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_protheuswms' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''protheuswms'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_protheuswms` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- CorpEM: integracao_corpem.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_corpem' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''corpem'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_corpem` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Coletor Pró: integracao_coletorpro.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_coletorpro' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''coletorpro'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_coletorpro` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- XKEY PDV: integracao_poscontrole.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_poscontrole' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''poscontrole'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_poscontrole` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Balança: balancas.INTEGRACAO_ATIVA (a "Integração ativa" da empresa; integracao_balanca é o vínculo de cada produto)
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'balancas' AND COLUMN_NAME IN ('INTEGRACAO_ATIVA', 'FILIAL')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`FILIAL`, ''balanca'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`balancas` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`FILIAL` WHERE t.`INTEGRACAO_ATIVA` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Nextop: integracao_nextop.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_nextop' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''nextop'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_nextop` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- ProJuris: integracao_projuris.INTEGRACAO_ATIVA
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_projuris' AND COLUMN_NAME IN ('INTEGRACAO_ATIVA', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''projuris'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_projuris` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`INTEGRACAO_ATIVA` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- XKEY Assinatura: integracao_assinaturaeletronica.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_assinaturaeletronica' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''assinatura_xkey'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_assinaturaeletronica` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- D4Sign: integracao_assinaturaeletronicad4sign.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_assinaturaeletronicad4sign' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''d4sign'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_assinaturaeletronicad4sign` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- ZapSign: integracao_zapsignassinaturaeletronica.ATIVO
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_zapsignassinaturaeletronica' AND COLUMN_NAME IN ('ATIVO', 'EMPRESA_ID')) = 2,
  'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`integracao_empresa` (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO) SELECT DISTINCT t.`EMPRESA_ID`, ''zapsign'', ''S'', NOW() FROM `${DB_PREFIX}_principal`.`integracao_zapsignassinaturaeletronica` t JOIN `${DB_PREFIX}_principal`.`empresas` e ON e.`FILIAL` = t.`EMPRESA_ID` WHERE t.`ATIVO` IN (''S'')',
  'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 3) Permissões 1013 e 1014, ao lado do 315 (mesmo pai e mesmo recuo do nome) ------------
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1013 - Loja de integrações'), '1013', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '315' AND i.modulo_id = 1
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1013')
 LIMIT 1;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1014 - Parâmetros das integrações'), '1014', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '315' AND i.modulo_id = 1
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1014')
 LIMIT 1;

-- Funções concedíveis (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web, não vêm do arquivo do desktop)
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1013', 'Loja de integrações', 'Consultar', '01', '1013.01', NULL),
  (0, '1013', 'Loja de integrações', 'Ativar/desativar', '02', '1013.02', NULL),
  (0, '1014', 'Parâmetros das integrações', 'Consultar', '01', '1014.01', NULL),
  (0, '1014', 'Parâmetros das integrações', 'Alterar', '03', '1014.03', NULL),
  (0, '1014', 'Parâmetros das integrações', 'Testar conexão', '06', '1014.06', NULL);
