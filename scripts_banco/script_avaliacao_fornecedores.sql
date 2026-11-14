-- ==============================================================================
-- Compras > Avaliação de fornecedores (IQF) no SAX Web (13/11/2026)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Decisões: saxweb-ia/decisoes/compras/avaliacao_fornecedores.md; contrato: api/docs/avaliacao_fornecedores.md
--
-- Recurso opcional (parâmetro "Usar a avaliação de fornecedores", principal.parametros_web). Tabelas só da web, no
-- _principal, sem chave estrangeira (o SAX desktop grava 0 para "sem vínculo"; a API confere os códigos ao gravar):
--
--   1. fornecedor_avaliacao_categoria        categorias de compra e pesos dos 5 critérios (soma 100)
--   2. fornecedor_avaliacao_categoria_grupo  grupo de produto (P, cad_pgru) ou de serviço (S, cad_sgru) → categoria
--   3. fornecedor_avaliacao_faixa            regra de nota de cada indicador (valor ≥ limite → nota), penalidades e classes
--   4. fornecedor_avaliacao_documento        documentos da homologação (+ _documento_categoria: obrigatórios por categoria)
--   5. fornecedor_homologacao                situação da homologação do fornecedor e criticidade (matriz de Kraljic)
--   6. fornecedor_documento                  documentos entregues pelo fornecedor, com validade
--   7. fornecedor_avaliacao_item             um registro por recebimento (pedido × nota × categoria), calculado pela API
--   8. fornecedor_avaliacao_nota             notas manuais de atendimento (A) e conformidade (C), de 1 a 5
--   9. fornecedor_ocorrencia                 reclamação, elogio, não conformidade, fraude e auditoria, com plano de ação
--  10. fornecedor_avaliacao_periodo          IQF por fornecedor, categoria (0 = geral) e mês, com o detalhe do cálculo
--  11. Permissões 1029 (Avaliação de fornecedores), 1030 (Ocorrências de fornecedor) e 1031 (Parametrização), em
--      Compra, depois da 060 - Necessidade de compra
--  12. Valores iniciais (só se as tabelas estiverem vazias): 3 categorias, faixas e classes do documento aprovado
--
-- Impacto no SAX desktop: nenhum nas tabelas dele. As permissões entram também no PERMISSOES.xml e no
-- VENDAS-TREEVIEW.TRV / SHOPPING-VENDAS-TREEVIEW.TRV (newsax). Reexecutável (CREATE TABLE IF NOT EXISTS, INSERT IGNORE
-- e valores iniciais só em tabela vazia).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- 1. Categorias de compra ------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`fornecedor_avaliacao_categoria` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `NOME` varchar(60) NOT NULL,
  `PESO_QUALIDADE` decimal(5,2) NOT NULL DEFAULT '20.00',
  `PESO_PRAZO` decimal(5,2) NOT NULL DEFAULT '30.00' COMMENT 'Prazo / OTIF',
  `PESO_PRECO` decimal(5,2) NOT NULL DEFAULT '35.00',
  `PESO_ATENDIMENTO` decimal(5,2) NOT NULL DEFAULT '10.00',
  `PESO_CONFORMIDADE` decimal(5,2) NOT NULL DEFAULT '5.00',
  `PERMITE_SEM_HOMOLOGACAO` char(1) NOT NULL DEFAULT 'S' COMMENT 'S = fornecedor não homologado pode receber pedido desta categoria',
  `PADRAO` char(1) NOT NULL DEFAULT 'N' COMMENT 'S = categoria dos itens cujo grupo não está ligado a nenhuma',
  `ATIVO` char(1) NOT NULL DEFAULT 'S',
  `ORDEM` int(11) NOT NULL DEFAULT '0',
  `DATA_CADASTRO` datetime DEFAULT NULL,
  `DATA_ALTERACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_FAV_CATEGORIA_NOME` (`NOME`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Avaliação de fornecedores: categorias de compra e pesos dos critérios';

-- 2. Grupo de produto/serviço → categoria ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`fornecedor_avaliacao_categoria_grupo` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `CATEGORIA_ID` int(11) NOT NULL,
  `TIPO` char(1) NOT NULL COMMENT 'P = grupo de produto (publico.cad_pgru), S = grupo de serviço (publico.cad_sgru)',
  `GRUPO` int(11) NOT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_FAV_GRUPO` (`TIPO`, `GRUPO`),
  KEY `IX_FAV_GRUPO_CATEGORIA` (`CATEGORIA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Avaliação de fornecedores: categoria de compra de cada grupo';

-- 3. Faixas de nota, penalidades e classes --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`fornecedor_avaliacao_faixa` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `INDICADOR` varchar(30) NOT NULL COMMENT 'otd, otif, aceitacao, divergencia, preco, classe, penalidade',
  `LIMITE` decimal(12,4) NOT NULL DEFAULT '0.0000' COMMENT 'Valor a partir do qual vale a nota (preço: até o limite, em % da referência; penalidade: pontos)',
  `NOTA` decimal(6,2) NOT NULL DEFAULT '0.00',
  `ROTULO` varchar(20) NOT NULL DEFAULT '' COMMENT 'Classe (A, B, C, D) ou gravidade da penalidade',
  PRIMARY KEY (`ID`),
  KEY `IX_FAV_FAIXA_INDICADOR` (`INDICADOR`, `LIMITE`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Avaliação de fornecedores: faixas de nota dos indicadores e das classes';

-- 4. Documentos da homologação ---------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`fornecedor_avaliacao_documento` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `NOME` varchar(80) NOT NULL,
  `EXIGE_VALIDADE` char(1) NOT NULL DEFAULT 'S',
  `DIAS_AVISO` int(11) NOT NULL DEFAULT '15' COMMENT 'Avisar no sino quantos dias antes de vencer',
  `ATIVO` char(1) NOT NULL DEFAULT 'S',
  `ORDEM` int(11) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_FAV_DOCUMENTO_NOME` (`NOME`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Avaliação de fornecedores: documentos da homologação';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`fornecedor_avaliacao_documento_categoria` (
  `DOCUMENTO_ID` int(11) NOT NULL,
  `CATEGORIA_ID` int(11) NOT NULL,
  PRIMARY KEY (`DOCUMENTO_ID`, `CATEGORIA_ID`),
  KEY `IX_FAV_DOC_CATEGORIA` (`CATEGORIA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Avaliação de fornecedores: documentos obrigatórios em cada categoria';

-- 5. Homologação do fornecedor ---------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`fornecedor_homologacao` (
  `FORNECEDOR` int(11) NOT NULL COMMENT 'publico.cad_forn.CODIGO',
  `SITUACAO` char(1) NOT NULL DEFAULT 'E' COMMENT 'E = em homologação, H = homologado, R = reprovado',
  `CRITICIDADE` varchar(12) NOT NULL DEFAULT '' COMMENT 'ESTRATEGICO, ALAVANCAGEM, GARGALO, ROTINA',
  `OBSERVACAO` varchar(500) NOT NULL DEFAULT '',
  `DATA_SITUACAO` datetime DEFAULT NULL,
  `USUARIO_SITUACAO` int(11) NOT NULL DEFAULT '0',
  PRIMARY KEY (`FORNECEDOR`),
  KEY `IX_FAV_HOMOLOGACAO_SITUACAO` (`SITUACAO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Avaliação de fornecedores: homologação';

-- 6. Documentos entregues --------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`fornecedor_documento` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `FORNECEDOR` int(11) NOT NULL,
  `DOCUMENTO_ID` int(11) NOT NULL,
  `VALIDADE` date DEFAULT NULL,
  `NOME_ARQUIVO` varchar(255) NOT NULL DEFAULT '',
  `CAMINHO_ARQUIVO` varchar(500) NOT NULL DEFAULT '',
  `OBSERVACAO` varchar(255) NOT NULL DEFAULT '',
  `USUARIO` int(11) NOT NULL DEFAULT '0',
  `DATA_CADASTRO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IX_FAV_DOCFORN_FORNECEDOR` (`FORNECEDOR`, `DOCUMENTO_ID`),
  KEY `IX_FAV_DOCFORN_VALIDADE` (`VALIDADE`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Avaliação de fornecedores: documentos entregues';

-- 7. Registro por recebimento ----------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`fornecedor_avaliacao_item` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `FORNECEDOR` int(11) NOT NULL,
  `FILIAL` int(11) NOT NULL DEFAULT '0',
  `PEDIDO` int(11) NOT NULL COMMENT 'principal.cad_comp.CODIGO',
  `NOTA` int(11) NOT NULL COMMENT 'principal.cad_nf.CODIGO (primeira nota de entrada do pedido para a categoria)',
  `CATEGORIA_ID` int(11) NOT NULL DEFAULT '0',
  `DATA_PREVISTA` date DEFAULT NULL,
  `DATA_ENTREGA` date DEFAULT NULL,
  `ORIGEM_ENTREGA` char(1) NOT NULL DEFAULT 'N' COMMENT 'C = conferência do recebimento, N = entrada da nota',
  `DIAS_ATRASO` int(11) NOT NULL DEFAULT '0',
  `NO_PRAZO` char(1) NOT NULL DEFAULT 'S',
  `QTD_PEDIDA` decimal(16,4) NOT NULL DEFAULT '0.0000',
  `QTD_RECEBIDA` decimal(16,4) NOT NULL DEFAULT '0.0000',
  `QTD_REJEITADA` decimal(16,4) NOT NULL DEFAULT '0.0000' COMMENT 'Devoluções de compra da nota',
  `COMPLETO` char(1) NOT NULL DEFAULT 'S' COMMENT 'OTIF: no prazo e completo',
  `ITENS` int(11) NOT NULL DEFAULT '0',
  `ITENS_DIVERGENTES` int(11) NOT NULL DEFAULT '0' COMMENT 'Item da nota com preço ou quantidade diferente do pedido',
  `AVARIAS` int(11) NOT NULL DEFAULT '0' COMMENT 'Ocorrências AVARIA da conferência',
  `FORA_PEDIDO` int(11) NOT NULL DEFAULT '0' COMMENT 'Ocorrências FORA_DO_PEDIDO da conferência',
  `VALOR` decimal(16,2) NOT NULL DEFAULT '0.00',
  `NOTA_PRECO` decimal(6,2) DEFAULT NULL COMMENT 'Nota de preço do recebimento (0 a 100); nulo sem referência',
  `PRECO_RELATIVO` decimal(8,2) DEFAULT NULL COMMENT 'Preço pago em % da referência (média ponderada pelo valor)',
  `ATRASO_EMPRESA` char(1) NOT NULL DEFAULT 'N' COMMENT 'S = atraso causado pela empresa (não penaliza o fornecedor)',
  `JUSTIFICATIVA` varchar(255) NOT NULL DEFAULT '',
  `JUSTIFICADO_POR` int(11) NOT NULL DEFAULT '0',
  `JUSTIFICADO_EM` datetime DEFAULT NULL,
  `CALCULADO_EM` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_FAV_ITEM` (`PEDIDO`, `CATEGORIA_ID`),
  KEY `IX_FAV_ITEM_FORNECEDOR` (`FORNECEDOR`, `DATA_ENTREGA`),
  KEY `IX_FAV_ITEM_NOTA` (`NOTA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Avaliação de fornecedores: um registro por recebimento (pedido × categoria)';

-- 8. Notas manuais ---------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`fornecedor_avaliacao_nota` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `FORNECEDOR` int(11) NOT NULL,
  `PEDIDO` int(11) NOT NULL DEFAULT '0',
  `TIPO` char(1) NOT NULL COMMENT 'A = atendimento (quem compra), C = conformidade (quem recebe)',
  `NOTA` tinyint(4) NOT NULL COMMENT '1 a 5',
  `OBSERVACAO` varchar(255) NOT NULL DEFAULT '',
  `USUARIO` int(11) NOT NULL DEFAULT '0',
  `DATA` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_FAV_NOTA` (`PEDIDO`, `TIPO`, `USUARIO`),
  KEY `IX_FAV_NOTA_FORNECEDOR` (`FORNECEDOR`, `DATA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Avaliação de fornecedores: notas manuais de atendimento e conformidade';

-- 9. Ocorrências -----------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`fornecedor_ocorrencia` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `FORNECEDOR` int(11) NOT NULL,
  `PEDIDO` int(11) NOT NULL DEFAULT '0',
  `NOTA` int(11) NOT NULL DEFAULT '0',
  `TIPO` varchar(20) NOT NULL COMMENT 'RECLAMACAO, ELOGIO, NAO_CONFORMIDADE, FRAUDE, AUDITORIA',
  `GRAVIDADE` varchar(12) NOT NULL DEFAULT '' COMMENT 'LEVE, MEDIA, GRAVE, GRAVISSIMA (não conformidade)',
  `DATA` date NOT NULL,
  `DESCRICAO` text,
  `PLANO_ACAO` text,
  `PRAZO_PLANO` date DEFAULT NULL,
  `SITUACAO` char(1) NOT NULL DEFAULT 'A' COMMENT 'A = aberta, E = encerrada',
  `ENCERRADO_EM` datetime DEFAULT NULL,
  `ENCERRADO_POR` int(11) NOT NULL DEFAULT '0',
  `USUARIO` int(11) NOT NULL DEFAULT '0',
  `DATA_CADASTRO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IX_FAV_OCORRENCIA_FORNECEDOR` (`FORNECEDOR`, `DATA`),
  KEY `IX_FAV_OCORRENCIA_TIPO` (`TIPO`, `SITUACAO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Avaliação de fornecedores: ocorrências e planos de ação';

-- 10. IQF por período ------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`fornecedor_avaliacao_periodo` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `FORNECEDOR` int(11) NOT NULL,
  `CATEGORIA_ID` int(11) NOT NULL DEFAULT '0' COMMENT '0 = geral (todas as categorias)',
  `PERIODO` char(7) NOT NULL COMMENT 'AAAA-MM (janela que termina no fim do mês; o mês corrente vai até hoje)',
  `RECEBIMENTOS` int(11) NOT NULL DEFAULT '0',
  `OTD` decimal(6,2) DEFAULT NULL,
  `OTIF` decimal(6,2) DEFAULT NULL,
  `ATRASO_MEDIO` decimal(8,2) DEFAULT NULL,
  `ACEITACAO` decimal(6,2) DEFAULT NULL,
  `NOTA_QUALIDADE` decimal(6,2) DEFAULT NULL,
  `NOTA_PRAZO` decimal(6,2) DEFAULT NULL,
  `NOTA_PRECO` decimal(6,2) DEFAULT NULL,
  `NOTA_ATENDIMENTO` decimal(6,2) DEFAULT NULL,
  `NOTA_CONFORMIDADE` decimal(6,2) DEFAULT NULL,
  `IQF` decimal(6,2) DEFAULT NULL,
  `CLASSE` char(1) NOT NULL DEFAULT '',
  `SITUACAO` char(1) NOT NULL DEFAULT 'O' COMMENT 'O = em observação (abaixo do mínimo), D = definitiva',
  `ELIMINATORIO` varchar(255) NOT NULL DEFAULT '',
  `DETALHE` text COMMENT 'JSON com o cálculo de cada critério (como foi calculado)',
  `CALCULADO_EM` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_FAV_PERIODO` (`FORNECEDOR`, `CATEGORIA_ID`, `PERIODO`),
  KEY `IX_FAV_PERIODO_CLASSE` (`PERIODO`, `CATEGORIA_ID`, `CLASSE`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Avaliação de fornecedores: IQF por fornecedor, categoria e mês';

-- 11. Permissões 1029, 1030 e 1031 (Compra, depois da 060 - Necessidade de compra) ----------------------------------
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1029 - Avaliação de fornecedores'), '1029', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao IN ('060', '343', '028')
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1029')
 ORDER BY FIELD(i.opcao, '060', '343', '028')
 LIMIT 1;
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1030 - Ocorrências de fornecedor'), '1030', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao IN ('1029', '060', '028')
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1030')
 ORDER BY FIELD(i.opcao, '1029', '060', '028')
 LIMIT 1;
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1031 - Parametrização da avaliação de fornecedores'), '1031', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao IN ('1030', '060', '028')
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1031')
 ORDER BY FIELD(i.opcao, '1030', '060', '028')
 LIMIT 1;

INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1029', 'Avaliação de fornecedores', 'Consultar', '01', '1029.01', NULL),
  (0, '1029', 'Avaliação de fornecedores', 'Relatórios e scorecard', '02', '1029.02', NULL),
  (0, '1029', 'Avaliação de fornecedores', 'Recalcular', '03', '1029.03', NULL),
  (0, '1029', 'Avaliação de fornecedores', 'Justificar atraso causado pela empresa', '04', '1029.04', NULL),
  (0, '1029', 'Avaliação de fornecedores', 'Comprar de fornecedor classe D', '05', '1029.05', NULL),
  (0, '1029', 'Avaliação de fornecedores', 'Aprovar compra de fornecedor classe C', '06', '1029.06', NULL),
  (0, '1030', 'Ocorrências de fornecedor', 'Consultar', '01', '1030.01', NULL),
  (0, '1030', 'Ocorrências de fornecedor', 'Novo', '02', '1030.02', NULL),
  (0, '1030', 'Ocorrências de fornecedor', 'Alterar', '03', '1030.03', NULL),
  (0, '1030', 'Ocorrências de fornecedor', 'Excluir', '04', '1030.04', NULL),
  (0, '1030', 'Ocorrências de fornecedor', 'Relatórios', '05', '1030.05', NULL),
  (0, '1030', 'Ocorrências de fornecedor', 'Encerrar plano de ação', '06', '1030.06', NULL),
  (0, '1031', 'Parametrização da avaliação de fornecedores', 'Consultar', '01', '1031.01', NULL),
  (0, '1031', 'Parametrização da avaliação de fornecedores', 'Alterar', '02', '1031.02', NULL);

-- 12. Valores iniciais (documento aprovado em 13/11/2026), só com as tabelas vazias -------------------------------
INSERT INTO `${DB_PREFIX}_principal`.`fornecedor_avaliacao_categoria`
  (NOME, PESO_QUALIDADE, PESO_PRAZO, PESO_PRECO, PESO_ATENDIMENTO, PESO_CONFORMIDADE, PERMITE_SEM_HOMOLOGACAO, PADRAO, ATIVO, ORDEM, DATA_CADASTRO)
SELECT * FROM (
  SELECT 'Insumo crítico' n, 35 q, 30 p, 20 r, 10 a, 5 c, 'N' h, 'N' d, 'S' t, 1 o, NOW() dc UNION ALL
  SELECT 'Material de consumo', 20, 30, 35, 10, 5, 'S', 'S', 'S', 2, NOW() UNION ALL
  SELECT 'Serviço', 30, 25, 25, 15, 5, 'S', 'N', 'S', 3, NOW()
) v WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`fornecedor_avaliacao_categoria`);

INSERT INTO `${DB_PREFIX}_principal`.`fornecedor_avaliacao_faixa` (INDICADOR, LIMITE, NOTA, ROTULO)
SELECT * FROM (
  -- OTD e OTIF (% dos recebimentos): ≥ 98 = 100; 95 = 80; 90 = 60; abaixo = 30
  SELECT 'otd' i, 98 l, 100 n, '' r UNION ALL SELECT 'otd', 95, 80, '' UNION ALL SELECT 'otd', 90, 60, '' UNION ALL SELECT 'otd', 0, 30, '' UNION ALL
  SELECT 'otif', 98, 100, '' UNION ALL SELECT 'otif', 95, 80, '' UNION ALL SELECT 'otif', 90, 60, '' UNION ALL SELECT 'otif', 0, 30, '' UNION ALL
  -- Aceitação (% recebido sem rejeição)
  SELECT 'aceitacao', 99.5, 100, '' UNION ALL SELECT 'aceitacao', 98, 80, '' UNION ALL SELECT 'aceitacao', 95, 60, '' UNION ALL SELECT 'aceitacao', 0, 30, '' UNION ALL
  -- Notas sem divergência com o pedido (%)
  SELECT 'divergencia', 98, 100, '' UNION ALL SELECT 'divergencia', 95, 80, '' UNION ALL SELECT 'divergencia', 90, 60, '' UNION ALL SELECT 'divergencia', 0, 30, '' UNION ALL
  -- Preço pago em % da referência: até 95 = 100; até 100 = 90; até 105 = 70; até 110 = 50; acima = 30
  SELECT 'preco', 95, 100, '' UNION ALL SELECT 'preco', 100, 90, '' UNION ALL SELECT 'preco', 105, 70, '' UNION ALL SELECT 'preco', 110, 50, '' UNION ALL SELECT 'preco', 999999, 30, '' UNION ALL
  -- Penalidade na qualidade por ocorrência (pontos): avaria e não conformidade por gravidade (gravíssima = eliminatória)
  SELECT 'penalidade', 5, 0, 'AVARIA' UNION ALL SELECT 'penalidade', 5, 0, 'LEVE' UNION ALL SELECT 'penalidade', 10, 0, 'MEDIA' UNION ALL
  SELECT 'penalidade', 20, 0, 'GRAVE' UNION ALL SELECT 'penalidade', 5, 0, 'RECLAMACAO' UNION ALL
  -- Classes
  SELECT 'classe', 85, 0, 'A' UNION ALL SELECT 'classe', 70, 0, 'B' UNION ALL SELECT 'classe', 50, 0, 'C' UNION ALL SELECT 'classe', 0, 0, 'D'
) v WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`fornecedor_avaliacao_faixa`);

INSERT INTO `${DB_PREFIX}_principal`.`fornecedor_avaliacao_documento` (NOME, EXIGE_VALIDADE, DIAS_AVISO, ATIVO, ORDEM)
SELECT * FROM (
  SELECT 'Cartão CNPJ' n, 'N' v, 0 d, 'S' a, 1 o UNION ALL
  SELECT 'Certidão negativa federal (Receita/PGFN)', 'S', 15, 'S', 2 UNION ALL
  SELECT 'Certidão negativa estadual', 'S', 15, 'S', 3 UNION ALL
  SELECT 'Certidão negativa municipal', 'S', 15, 'S', 4 UNION ALL
  SELECT 'Certificado de regularidade do FGTS', 'S', 15, 'S', 5 UNION ALL
  SELECT 'Certidão negativa de débitos trabalhistas', 'S', 15, 'S', 6
) v WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`fornecedor_avaliacao_documento`);
