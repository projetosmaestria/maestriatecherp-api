-- ==============================================================================
-- PPCP > Retrabalhos (SAX Web e aplicativo) — docs/retrabalhos/decisoes.md
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Registro de retrabalhos (substitui a planilha da Amplisign): ocorrência ligada a um pedido de venda (cad_orca) ou a
-- uma ordem de produção (producao.producoes), com classificação, situação (A aberto, P em produção, E enviado,
-- R resolvido), fotos/arquivos e os custos pela OP de retrabalho (empenho + horas apontadas × custo da hora) mais os
-- outros custos digitados. Cliente, dealer, cidade e UF NÃO são gravados: vêm do pedido na leitura.
--
--   1. retrabalho_classificacao   cadastro das classificações (com as 6 iniciais)
--   2. retrabalho                 o registro (sem chave estrangeira em pedido/OP/produto: o desktop grava 0 para
--                                 "sem vínculo"; a API valida e responde 422). ID_ORIGEM único (importação da planilha
--                                 não duplica ao repetir)
--   3. retrabalho_anexo           fotos e arquivos (conteúdo no banco, até 5 MB, conferido pela API); some junto com o
--                                 retrabalho (ON DELETE CASCADE: tabela só do SAX Web)
--   4. empresa_parametros.retrabalho_custo_hora
--                                 parâmetro da empresa "Custo da hora de retrabalho" (só do SAX Web; 0 = sem custo de
--                                 mão de obra). Parâmetros e Configurações > Empresas > Parâmetros da empresa > Regras das telas
--   5. Permissão 1048 - Retrabalhos (PPCP > Producao, depois da 1028 - Previsão de carregamento):
--        01 Consultar, 02 Novo, 03 Alterar, 04 Excluir, 05 Relatórios, 06 Gerar OP de retrabalho, 07 Importar planilha
--      Também no PERMISSOES.xml e no PPCP-TREEVIEW.TRV do desktop. Ninguém recebe a permissão: os supervisores liberam.
--      (A 1045, prevista nas decisões, já estava em uso pela tarefa de Tarefas de projeto.)
--
-- Impacto no SAX desktop: nenhum (tabelas novas; a coluna nova de empresa_parametros é só do SAX Web).
-- Reexecutável: tabelas, coluna, classificações e permissões só são criadas se ainda não existirem.
-- Rodar depois do script_separacao_caixa_parametros.sql (empresa_parametros) e do script_motoristas_caixas_permissoes.sql
-- (códigos de permissão com 4 caracteres).
-- ==============================================================================

SET NAMES utf8mb4;

USE `${DB_PREFIX}_principal`;

-- 1. Classificações ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `retrabalho_classificacao` (
  `CODIGO` INT(11) NOT NULL AUTO_INCREMENT,
  `NOME` VARCHAR(60) NOT NULL,
  `ATIVO` CHAR(1) NOT NULL DEFAULT 'S' COMMENT 'S ativo, N inativo (a classificação em uso não é excluída: inativar)',
  `CRIADO_POR` INT(10) NOT NULL DEFAULT 0,
  `CRIADO_EM` DATETIME DEFAULT NULL,
  `ALTERADO_POR` INT(10) NOT NULL DEFAULT 0,
  `ALTERADO_EM` DATETIME DEFAULT NULL,
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `UNQ_RETRABALHO_CLASSIFICACAO_NOME` (`NOME`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: classificações dos retrabalhos (PPCP > Retrabalhos)';

INSERT INTO `${DB_PREFIX}_principal`.`retrabalho_classificacao` (NOME, ATIVO, CRIADO_EM)
SELECT n.NOME, 'S', NOW()
  FROM (SELECT 'Projetos' NOME UNION ALL SELECT 'Expedição' UNION ALL SELECT 'Instalação'
        UNION ALL SELECT 'Transporte' UNION ALL SELECT 'Comercial' UNION ALL SELECT 'Produção') n
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`retrabalho_classificacao` c WHERE c.NOME = n.NOME);

-- 2. Retrabalho -------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `retrabalho` (
  `CODIGO` INT(11) NOT NULL AUTO_INCREMENT,
  `FILIAL` INT(10) NOT NULL DEFAULT 0 COMMENT 'empresas.FILIAL: a do pedido (ou da OP)',
  `PEDIDO` INT(10) NOT NULL DEFAULT 0 COMMENT 'cad_orca.CODIGO; 0 = sem pedido (só a OP)',
  `OP` INT(10) NOT NULL DEFAULT 0 COMMENT 'producao.producoes.CODIGO da OP original; 0 = sem OP',
  `PRODUTO` INT(10) NOT NULL DEFAULT 0 COMMENT 'publico.cad_prod.CODIGO do item do pedido ou da OP; 0 = não informado',
  `ITEM` INT(10) NOT NULL DEFAULT 0 COMMENT 'pro_orca.SEQUENCIA do item do pedido; 0 = não informado',
  `DATA_ABERTURA` DATE NOT NULL,
  `DATA_OCORRENCIA` DATE DEFAULT NULL,
  `CLASSIFICACAO` INT(11) DEFAULT NULL COMMENT 'retrabalho_classificacao.CODIGO; NULL = sem classificação',
  `DESCRICAO` TEXT NOT NULL COMMENT 'O que aconteceu',
  `SITUACAO` CHAR(1) NOT NULL DEFAULT 'A' COMMENT 'A aberto, P em produção, E enviado, R resolvido',
  `DATA_RESOLUCAO` DATE DEFAULT NULL COMMENT 'Quando passou a resolvido',
  `OP_RETRABALHO` INT(10) NOT NULL DEFAULT 0 COMMENT 'producao.producoes.CODIGO da OP de retrabalho (custos); 0 = sem OP',
  `OUTROS_CUSTOS` DECIMAL(15,2) NOT NULL DEFAULT 0 COMMENT 'Frete, viagem etc.',
  `OUTROS_CUSTOS_DESCRICAO` VARCHAR(255) NOT NULL DEFAULT '',
  `ORIGEM` CHAR(1) NOT NULL DEFAULT 'W' COMMENT 'W SAX Web, A aplicativo, I importação da planilha',
  `ID_ORIGEM` VARCHAR(30) DEFAULT NULL COMMENT 'ID da planilha importada (ex.: 51V); único',
  `CRIADO_POR` INT(10) NOT NULL DEFAULT 0,
  `CRIADO_EM` DATETIME DEFAULT NULL,
  `ALTERADO_POR` INT(10) NOT NULL DEFAULT 0,
  `ALTERADO_EM` DATETIME DEFAULT NULL,
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `UNQ_RETRABALHO_ID_ORIGEM` (`ID_ORIGEM`),
  KEY `IX_RETRABALHO_FILIAL_SITUACAO` (`FILIAL`, `SITUACAO`),
  KEY `IX_RETRABALHO_PEDIDO` (`PEDIDO`),
  KEY `IX_RETRABALHO_OP` (`OP`),
  KEY `IX_RETRABALHO_OP_RETRABALHO` (`OP_RETRABALHO`),
  KEY `IX_RETRABALHO_PRODUTO` (`PRODUTO`),
  KEY `IX_RETRABALHO_CLASSIFICACAO` (`CLASSIFICACAO`),
  KEY `IX_RETRABALHO_DATA_OCORRENCIA` (`DATA_OCORRENCIA`),
  KEY `IX_RETRABALHO_DATA_ABERTURA` (`DATA_ABERTURA`),
  CONSTRAINT `FK_RETRABALHO_CLASSIFICACAO` FOREIGN KEY (`CLASSIFICACAO`)
    REFERENCES `retrabalho_classificacao` (`CODIGO`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: retrabalhos (PPCP > Retrabalhos)';

-- 3. Anexos -----------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `retrabalho_anexo` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `RETRABALHO` INT(11) NOT NULL COMMENT 'retrabalho.CODIGO',
  `NOME_ORIGINAL` VARCHAR(150) NOT NULL DEFAULT '',
  `TIPO` VARCHAR(80) NOT NULL DEFAULT '' COMMENT 'image/jpeg, application/pdf...',
  `TAMANHO` INT(11) NOT NULL DEFAULT 0 COMMENT 'Bytes',
  `CONTEUDO` MEDIUMBLOB COMMENT 'Arquivo (até 5 MB, conferido pela API)',
  `ORIGEM` CHAR(1) NOT NULL DEFAULT 'W' COMMENT 'W SAX Web, A aplicativo',
  `CRIADO_POR` INT(10) NOT NULL DEFAULT 0,
  `CRIADO_EM` DATETIME DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IX_RETRABALHO_ANEXO_RETRABALHO` (`RETRABALHO`),
  CONSTRAINT `FK_RETRABALHO_ANEXO_RETRABALHO` FOREIGN KEY (`RETRABALHO`)
    REFERENCES `retrabalho` (`CODIGO`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: fotos e arquivos dos retrabalhos';

-- 4. Parâmetro da empresa: custo da hora de retrabalho ------------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'retrabalho_custo_hora');
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros');
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `retrabalho_custo_hora` DECIMAL(15,2) NOT NULL DEFAULT 0 COMMENT ''Retrabalhos: custo da hora de mão de obra (horas apontadas na OP de retrabalho × este valor)''',
  'SELECT ''retrabalho_custo_hora já existe (ou empresa_parametros não existe)'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 5. Permissão 1048 - Retrabalhos ---------------------------------------------------------------------------------
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1048 - Retrabalhos'), '1048', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao IN ('1028', '703', '424')
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1048')
 ORDER BY FIELD(i.opcao, '1028', '703', '424')
 LIMIT 1;

-- Funções concedíveis (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web, não vêm do arquivo do desktop)
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1048', 'Retrabalhos', 'Consultar', '01', '1048.01', NULL),
  (0, '1048', 'Retrabalhos', 'Novo', '02', '1048.02', NULL),
  (0, '1048', 'Retrabalhos', 'Alterar', '03', '1048.03', NULL),
  (0, '1048', 'Retrabalhos', 'Excluir', '04', '1048.04', NULL),
  (0, '1048', 'Retrabalhos', 'Relatórios', '05', '1048.05', NULL),
  (0, '1048', 'Retrabalhos', 'Gerar OP de retrabalho', '06', '1048.06', NULL),
  (0, '1048', 'Retrabalhos', 'Importar planilha', '07', '1048.07', NULL);
