-- ==============================================================================
-- Contábil e Escrita > Relatórios gerenciais > Painel da CBS (services/fiscal/painel_cbs): semáforo por empresa com os
-- motivos, blocos das buscas, débitos, créditos, DARF e pagamentos, e os alertas da CBS (credencial recusada, nova
-- tentativa das buscas, crédito travado, formato novo da Receita, fechamento do período e resumo diário de atenção).
-- Decisões aprovadas em 22/12/2026 (docs/fiscal/painel_cbs.md).
--
-- Banco alvo: MySQL 5.6+ — troque ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad).
-- Reexecutável: CREATE TABLE IF NOT EXISTS, colunas conferidas no information_schema, permissões com NOT EXISTS.
--
-- Depende de script_creditos_ibscbs.sql (credito_ibscbs_configuracao) e script_pagamentos_cbs.sql (permissão 1063), já
-- aplicados.
--
-- O que faz (${DB_PREFIX}_principal):
--   1. colunas da credencial recusada em credito_ibscbs_configuracao: CREDENCIAL_RECUSADA_EM, CREDENCIAL_RECUSA_MENSAGEM e
--      CREDENCIAL_RECUSA_AVISADA_EM (um aviso por recusa; limpas quando a credencial é regravada ou volta a funcionar);
--   2. tabela cbs_alerta_resumo: o último resumo diário enviado a cada usuário, por motivo (quantidade e valor), para
--      mandar o próximo só quando houver novidade; USUARIO_ID 0 guarda o controle das rotinas (aviso de fechamento do
--      período já enviado, por empresa e período);
--   3. tabela cbs_formato_novo: campo, origem ou situação da Receita que o SAX não conhece (por API e caminho), com a
--      primeira vez, quantas vezes apareceu e quando os supervisores foram avisados;
--   4. parâmetros da empresa (empresa_parametros): cbs_alerta_dias_credito_travado (padrão 30) e
--      cbs_alerta_dia_fechamento (padrão 10);
--   5. permissão 1064 - Painel da CBS (01 Consultar), ao lado da 1063. Ninguém recebe a função.
--
-- Impacto no SAX desktop: nenhum. O desktop não lê as tabelas nem as colunas novas (todas aceitam nulo ou têm valor
-- padrão). As novas tentativas automáticas usam as tabelas de busca que já existem (ORIGEM = 'AUTOMATICA'). A permissão
-- entra no PERMISSOES.xml e na CONTABIL-TREEVIEW.TRV do newsax.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- 1. Credencial recusada pela Receita (por raiz de CNPJ)
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'credito_ibscbs_configuracao');

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'credito_ibscbs_configuracao' AND COLUMN_NAME = 'CREDENCIAL_RECUSADA_EM');
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`credito_ibscbs_configuracao` ADD COLUMN `CREDENCIAL_RECUSADA_EM` datetime DEFAULT NULL COMMENT ''Quando a Receita negou o token (ClientId/ClientSecret recusados), nulo = credencial aceita'' AFTER `CREDENCIAL_POR`',
  'SELECT ''credito_ibscbs_configuracao.CREDENCIAL_RECUSADA_EM já existe (ou a tabela não existe)'' AS aviso');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'credito_ibscbs_configuracao' AND COLUMN_NAME = 'CREDENCIAL_RECUSA_MENSAGEM');
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`credito_ibscbs_configuracao` ADD COLUMN `CREDENCIAL_RECUSA_MENSAGEM` varchar(255) DEFAULT NULL COMMENT ''Mensagem da recusa (sem o segredo)'' AFTER `CREDENCIAL_RECUSADA_EM`',
  'SELECT ''credito_ibscbs_configuracao.CREDENCIAL_RECUSA_MENSAGEM já existe (ou a tabela não existe)'' AS aviso');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'credito_ibscbs_configuracao' AND COLUMN_NAME = 'CREDENCIAL_RECUSA_AVISADA_EM');
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`credito_ibscbs_configuracao` ADD COLUMN `CREDENCIAL_RECUSA_AVISADA_EM` datetime DEFAULT NULL COMMENT ''Quando quem configura a credencial (1052.06) foi avisado da recusa (um aviso por recusa)'' AFTER `CREDENCIAL_RECUSA_MENSAGEM`',
  'SELECT ''credito_ibscbs_configuracao.CREDENCIAL_RECUSA_AVISADA_EM já existe (ou a tabela não existe)'' AS aviso');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- 2. Resumo diário de atenção por usuário e motivo
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`cbs_alerta_resumo` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `USUARIO_ID` int(10) NOT NULL COMMENT 'cad_vend.CODIGO (0 = controle das rotinas, ex.: fechamento do período já avisado)',
  `MOTIVO` varchar(80) NOT NULL COMMENT 'Bloco e motivo (ex.: DEBITOS:VALOR_DIFERENTE, CREDITOS:TRAVADO, FECHAMENTO:1:2026-11)',
  `QUANTIDADE` int(10) NOT NULL DEFAULT '0',
  `VALOR` decimal(18,2) NOT NULL DEFAULT '0.00',
  `ENVIADO_EM` datetime NOT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_CBS_ALERTA_RESUMO` (`USUARIO_ID`,`MOTIVO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SAX Web: painel da CBS - último resumo de atenção enviado por usuário e motivo';

-- 3. Formato novo da Receita (campo, origem ou situação desconhecida)
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`cbs_formato_novo` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `API` enum('CREDITOS','DEBITOS','PAGAMENTOS','RECOLHIMENTOS','SITUACAO') NOT NULL COMMENT 'Arquivo em que a novidade apareceu (SITUACAO = situação do tíquete)',
  `CAMINHO` varchar(255) NOT NULL COMMENT 'Caminho do campo (ex.: apuracao[].creditos[].cbs.novoCampo) ou campo=valor desconhecido',
  `EXEMPLO` varchar(255) DEFAULT NULL COMMENT 'Valor de exemplo (cortado, sem dados sigilosos)',
  `PRIMEIRA_VEZ` datetime NOT NULL,
  `ULTIMA_VEZ` datetime NOT NULL,
  `VEZES` int(10) NOT NULL DEFAULT '1' COMMENT 'Em quantos arquivos apareceu',
  `AVISADO_EM` datetime DEFAULT NULL COMMENT 'Quando os supervisores foram avisados (uma vez por API e caminho)',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_CBS_FORMATO_NOVO` (`API`,`CAMINHO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SAX Web: painel da CBS - campos e valores da Receita que o SAX ainda não conhece';

-- 4. Parâmetros da empresa (Empresas > Parâmetros da empresa > Contábil: alertas da CBS)
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros');

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'cbs_alerta_dias_credito_travado');
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `cbs_alerta_dias_credito_travado` int(10) DEFAULT NULL COMMENT ''Alertas da CBS: dias em Aguardando o fornecedor para o crédito contar como travado (nulo = 30)''',
  'SELECT ''cbs_alerta_dias_credito_travado já existe (ou empresa_parametros não existe)'' AS aviso');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'cbs_alerta_dia_fechamento');
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `cbs_alerta_dia_fechamento` int(10) DEFAULT NULL COMMENT ''Alertas da CBS: dia do mês do aviso de fechamento do período anterior (nulo = 10)''',
  'SELECT ''cbs_alerta_dia_fechamento já existe (ou empresa_parametros não existe)'' AS aviso');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- 5. Permissão 1064 (ao lado da 1063, no mesmo grupo; sem a 1063, ao lado da 1060)
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1064 - Painel da CBS'), '1064', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao IN ('1063', '1060')
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1064')
 ORDER BY i.opcao DESC
 LIMIT 1;

-- Função concedível (NUMERO_LINHA_ARQUIVO nulo: criada pelo SAX Web, não vem do arquivo do desktop)
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT 0, '1064', 'Painel da CBS', 'Consultar', '01', '1064.01', NULL FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1064.01');
