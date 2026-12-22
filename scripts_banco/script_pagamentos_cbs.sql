-- ==============================================================================
-- Contábil e Escrita > Relatórios gerenciais > Pagamentos de CBS (services/fiscal/pagamento_cbs): os pagamentos e os
-- recolhimentos da CBS que a Receita informa (APIs "pagamentos" e "recolhimentos" da Apuração Assistida), ligados ao
-- DARF e ao título a pagar do SAX. Decisões aprovadas em 22/12/2026 (docs/fiscal/pagamentos_cbs.md).
--
-- Banco alvo: MySQL 5.6+ — troque ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad).
-- Reexecutável: CREATE TABLE IF NOT EXISTS, coluna e índice conferidos no information_schema, permissões com NOT EXISTS.
--
-- Depende de script_creditos_ibscbs.sql (credencial), script_debitos_cbs.sql (permissão 1060) e script_darf_cbs.sql
-- (tabela cbs_darf), já aplicados.
--
-- O que faz (${DB_PREFIX}_principal):
--   1. tabelas novas cbs_pagamento_consulta (buscas na Receita, por API), cbs_pagamento (um registro por número de DARF
--      pago), cbs_pagamento_item (a composição: período, chave da nota e valores) e cbs_pagamento_historico (a versão
--      anterior quando uma busca seguinte muda os valores);
--   2. coluna cbs_darf.NUMERO_DARF (número do DARF gerado, para ligar o pagamento), com índice;
--   3. permissão 1063 - Pagamentos de CBS (01 Consultar, 02 Buscar na Receita, 03 Ligar e desligar título,
--      04 Relatórios), ao lado da 1060. Ninguém recebe as funções.
--
-- Impacto no SAX desktop: nenhum. O desktop não lê as tabelas; a coluna nova de cbs_darf aceita nulo. DARF_ID, PAGAR_ID,
-- NOTA e os documentos dos débitos e créditos ficam sem chave estrangeira (o desktop exclui títulos e notas; os
-- vínculos órfãos viram NULL). A permissão entra no PERMISSOES.xml e na CONTABIL-TREEVIEW.TRV do newsax.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- 1. Tabelas
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`cbs_pagamento_consulta` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CNPJ_BASE` char(8) NOT NULL COMMENT 'Raiz do CNPJ',
  `API` enum('PAGAMENTOS','RECOLHIMENTOS') NOT NULL COMMENT 'PAGAMENTOS = o que quita a CBS da empresa (PCONT e RAD dos clientes), RECOLHIMENTOS = o que a empresa recolheu como compradora',
  `ORIGEM` enum('USUARIO','AUTOMATICA') NOT NULL DEFAULT 'USUARIO',
  `SITUACAO` enum('PENDENTE','EM_PROCESSAMENTO','CONCLUIDA','ERRO','EXPIRADA') NOT NULL DEFAULT 'PENDENTE',
  `AMBIENTE` enum('PRODUCAO','PRODUCAO_RESTRITA') DEFAULT NULL,
  `TIQUETE` varchar(100) DEFAULT NULL COMMENT 'tiqueteSolicitacao da Receita (a URL de download nunca é gravada)',
  `SOLICITADA_EM` datetime NOT NULL,
  `PROXIMA_VERIFICACAO` datetime DEFAULT NULL,
  `CONCLUIDA_EM` datetime DEFAULT NULL,
  `GERADO_EM` datetime DEFAULT NULL COMMENT 'Data em que a Receita gerou o arquivo',
  `COBRE_DE` date DEFAULT NULL COMMENT 'Início do período que a busca cobre',
  `COBRE_ATE` date DEFAULT NULL COMMENT 'Fim do período que a busca cobre',
  `PAGAMENTOS` int(10) NOT NULL DEFAULT '0' COMMENT 'Quantos pagamentos (números de DARF) vieram no arquivo',
  `CODIGO_ERRO` varchar(60) DEFAULT NULL,
  `MENSAGEM` varchar(500) DEFAULT NULL,
  `USUARIO_ID` int(10) DEFAULT NULL COMMENT 'cad_vend.CODIGO',
  PRIMARY KEY (`ID`),
  KEY `IDX_CBS_PAGAMENTO_CONSULTA_BASE` (`CNPJ_BASE`,`API`,`SITUACAO`),
  KEY `IDX_CBS_PAGAMENTO_CONSULTA_DIA` (`CNPJ_BASE`,`API`,`SOLICITADA_EM`),
  KEY `IDX_CBS_PAGAMENTO_CONSULTA_VERIFICAR` (`SITUACAO`,`PROXIMA_VERIFICACAO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SAX Web: pagamentos de CBS - buscas na Receita';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`cbs_pagamento` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CNPJ_BASE` char(8) NOT NULL COMMENT 'Raiz do CNPJ',
  `API` enum('PAGAMENTOS','RECOLHIMENTOS') NOT NULL,
  `NUMERO_DARF` varchar(17) NOT NULL COMMENT 'numeroDARF informado pela Receita',
  `TIPO` enum('ADQUIRENTE','CONTRIBUINTE') NOT NULL COMMENT 'ADQUIRENTE = RAD (tipo 1), CONTRIBUINTE = PCONT (tipo 2)',
  `ORIGEM` enum('PAGO_PELA_EMPRESA','RECOLHIDO_POR_CLIENTE','RECOLHIDO_PELA_EMPRESA') NOT NULL COMMENT 'Calculada ao gravar pela API e pelo tipo',
  `AMBIENTE` enum('PRODUCAO','PRODUCAO_RESTRITA') NOT NULL,
  `DATA_ARRECADACAO` date NOT NULL,
  `NI_ADQUIRENTE` varchar(14) DEFAULT NULL COMMENT 'Quem recolheu (RAD)',
  `NI_CONTRIBUINTE` varchar(14) DEFAULT NULL COMMENT 'Contribuinte do PCONT',
  `PRINCIPAL` decimal(18,2) NOT NULL DEFAULT '0.00',
  `MULTA` decimal(18,2) NOT NULL DEFAULT '0.00',
  `JUROS` decimal(18,2) NOT NULL DEFAULT '0.00',
  `TOTAL` decimal(18,2) NOT NULL DEFAULT '0.00',
  `FILIAL` int(10) DEFAULT NULL COMMENT 'empresas.FILIAL das notas do RAD (nulo = da raiz, PCONT ou notas de várias empresas)',
  `DARF_ID` int(10) DEFAULT NULL COMMENT 'cbs_darf.ID ligado',
  `PAGAR_ID` int(10) DEFAULT NULL COMMENT 'ct_pagar.CODIGO (do DARF ligado ou escolhido à mão)',
  `LIGACAO` enum('NUMERO','COMPARACAO','MANUAL') DEFAULT NULL,
  `LIGACAO_BLOQUEADA` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'S = desligado pelo usuário: a ligação automática não religa o DARF desligado',
  `DARF_DESLIGADO_ID` int(10) DEFAULT NULL COMMENT 'cbs_darf.ID desligado pelo usuário (não volta a ser ligado sozinho)',
  `CANDIDATOS` varchar(255) DEFAULT NULL COMMENT 'Ids dos DARFs que servem (mais de um: A conferir)',
  `LIGADO_POR` int(10) DEFAULT NULL COMMENT 'cad_vend.CODIGO (ligação manual)',
  `LIGADO_EM` datetime DEFAULT NULL,
  `SITUACAO` enum('CONCILIADO','TITULO_EM_ABERTO','SEM_TITULO','SEM_DARF_NO_SAX','A_CONFERIR','VALOR_DIFERENTE','NAO_ABATIDO','CLIENTE_RECEBER_ABERTO','CLIENTE_CONFERIDO') NOT NULL DEFAULT 'SEM_DARF_NO_SAX',
  `ALERTAS` varchar(255) DEFAULT NULL COMMENT 'Motivos já avisados no sino (um aviso por pagamento e motivo)',
  `CONSULTA_ID` int(10) DEFAULT NULL COMMENT 'cbs_pagamento_consulta.ID da busca que gravou por último',
  `CRIADO_EM` datetime NOT NULL,
  `ATUALIZADO_EM` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_CBS_PAGAMENTO` (`CNPJ_BASE`,`API`,`NUMERO_DARF`),
  KEY `IDX_CBS_PAGAMENTO_ARRECADACAO` (`CNPJ_BASE`,`DATA_ARRECADACAO`),
  KEY `IDX_CBS_PAGAMENTO_SITUACAO` (`SITUACAO`),
  KEY `IDX_CBS_PAGAMENTO_DARF` (`DARF_ID`),
  KEY `IDX_CBS_PAGAMENTO_PAGAR` (`PAGAR_ID`),
  KEY `IDX_CBS_PAGAMENTO_FILIAL` (`FILIAL`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SAX Web: pagamentos e recolhimentos da CBS informados pela Receita';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`cbs_pagamento_item` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PAGAMENTO_ID` int(10) NOT NULL,
  `SEQUENCIAL` int(10) NOT NULL,
  `PERIODO` date DEFAULT NULL COMMENT 'Primeiro dia do período de apuração (pa)',
  `VENCIMENTO` date DEFAULT NULL,
  `NI_CONTRIBUINTE` varchar(14) DEFAULT NULL,
  `NI_FORNECEDOR` varchar(14) DEFAULT NULL COMMENT 'Recolhimentos: o fornecedor da nota',
  `CHAVE` varchar(100) DEFAULT NULL COMMENT 'chaveDFE (RAD)',
  `PRINCIPAL` decimal(18,2) NOT NULL DEFAULT '0.00',
  `MULTA` decimal(18,2) NOT NULL DEFAULT '0.00',
  `JUROS` decimal(18,2) NOT NULL DEFAULT '0.00',
  `TOTAL` decimal(18,2) NOT NULL DEFAULT '0.00',
  `NOTA` int(10) DEFAULT NULL COMMENT 'cad_nf.CODIGO: a venda (recolhido por cliente) ou a compra (recolhido pela empresa)',
  `DEBITO_DOCUMENTO_ID` int(10) DEFAULT NULL COMMENT 'debito_cbs_documento.ID',
  `CREDITO_DOCUMENTO_ID` int(10) DEFAULT NULL COMMENT 'credito_ibscbs_documento.ID',
  `FILIAL` int(10) DEFAULT NULL COMMENT 'empresas.FILIAL da nota',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_CBS_PAGAMENTO_ITEM` (`PAGAMENTO_ID`,`SEQUENCIAL`),
  KEY `IDX_CBS_PAGAMENTO_ITEM_CHAVE` (`CHAVE`),
  KEY `IDX_CBS_PAGAMENTO_ITEM_NOTA` (`NOTA`),
  CONSTRAINT `FK_CBS_PAGAMENTO_ITEM` FOREIGN KEY (`PAGAMENTO_ID`) REFERENCES `cbs_pagamento` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SAX Web: composição dos pagamentos de CBS';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`cbs_pagamento_historico` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PAGAMENTO_ID` int(10) NOT NULL,
  `CONSULTA_ID` int(10) DEFAULT NULL COMMENT 'Busca que trouxe a versão nova',
  `TOTAL` decimal(18,2) NOT NULL DEFAULT '0.00' COMMENT 'Total da versão anterior',
  `ITENS` mediumtext COMMENT 'JSON da composição anterior',
  `GRAVADO_EM` datetime NOT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_CBS_PAGAMENTO_HISTORICO` (`PAGAMENTO_ID`),
  CONSTRAINT `FK_CBS_PAGAMENTO_HISTORICO` FOREIGN KEY (`PAGAMENTO_ID`) REFERENCES `cbs_pagamento` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SAX Web: versões anteriores dos pagamentos de CBS';

-- 2. Número do DARF gerado (ligação com o pagamento)
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cbs_darf');

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cbs_darf' AND COLUMN_NAME = 'NUMERO_DARF');
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`cbs_darf` ADD COLUMN `NUMERO_DARF` varchar(17) DEFAULT NULL COMMENT ''Número do DARF (retorno da Receita ou posições 20 a 36 do código de barras)'' AFTER `CODIGO_BARRAS`',
  'SELECT ''cbs_darf.NUMERO_DARF já existe (ou cbs_darf não existe)'' AS aviso');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cbs_darf' AND INDEX_NAME = 'IDX_CBS_DARF_NUMERO');
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`cbs_darf` ADD KEY `IDX_CBS_DARF_NUMERO` (`NUMERO_DARF`)',
  'SELECT ''IDX_CBS_DARF_NUMERO já existe (ou cbs_darf não existe)'' AS aviso');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- 3. Permissão 1063 (ao lado da 1060, no mesmo grupo)
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1063 - Pagamentos de CBS'), '1063', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '1060'
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1063')
 LIMIT 1;

-- Funções concedíveis (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web, não vêm do arquivo do desktop)
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT 0, '1063', 'Pagamentos de CBS', 'Consultar', '01', '1063.01', NULL FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1063.01');

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT 0, '1063', 'Pagamentos de CBS', 'Buscar na Receita', '02', '1063.02', NULL FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1063.02');

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT 0, '1063', 'Pagamentos de CBS', 'Ligar e desligar título', '03', '1063.03', NULL FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1063.03');

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT 0, '1063', 'Pagamentos de CBS', 'Relatórios', '04', '1063.04', NULL FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1063.04');
