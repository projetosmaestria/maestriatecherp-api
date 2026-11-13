-- ==============================================================================
-- Compras > Solicitações de compra (343): situação "Em compra" (13/11/2026)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Documento: docs/solicitacao_compra/01_situacao_em_compra.md (decisões 8 e 15)
--
-- A situação "Em compra" e a "Atendida pelo faturamento" são CALCULADAS pela API a partir dos vínculos
-- (solicitação → cotação → orçamento/pedido → nota de entrada); a coluna solic_compra.SITUACAO do desktop não muda.
--
--   1. Índice for_cota(ORCAMENTO)               do orçamento/pedido para as solicitações (reprovar/cancelar pela web
--                                                devolve as solicitações para aguardando)
--   2. Índice pro_cota(LIG_ID_SOLICITACAO)      da solicitação para o item da cotação (cálculo da situação)
--   3. solic_compra_vinculo                     vínculo direto, só da web, da solicitação (produto ou serviço) com um
--                                                orçamento/pedido de compra, sem cotação ("Vincular a orçamento/pedido" e
--                                                orçamentos gerados pela Necessidade de compra)
--   4. solic_compra_aviso                       o que o aviso periódico já avisou (atendida pela nota): uma linha por
--                                                solicitação, para avisar uma vez só
--
-- Impacto no SAX desktop: nenhuma coluna nova nas tabelas dele; só os dois índices em for_cota e pro_cota (consultas
-- mais rápidas, inclusive as do próprio desktop). As tabelas 3 e 4 são só da web, sem chave estrangeira (o desktop
-- apaga e regrava orçamentos; a API confere os códigos ao gravar). Reexecutável: cada índice e tabela só é criado se
-- ainda não existir. Não corrige solicitações antigas (decisão 16).
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

-- 1. Índice em for_cota(ORCAMENTO) ------------------------------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'for_cota' AND INDEX_NAME = 'IX_ORCAMENTO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`for_cota` ADD INDEX `IX_ORCAMENTO` (`ORCAMENTO`)',
  'SELECT ''IX_ORCAMENTO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. Índice em pro_cota(LIG_ID_SOLICITACAO) ---------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'pro_cota' AND INDEX_NAME = 'IX_LIG_ID_SOLICITACAO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`pro_cota` ADD INDEX `IX_LIG_ID_SOLICITACAO` (`LIG_ID_SOLICITACAO`)',
  'SELECT ''IX_LIG_ID_SOLICITACAO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 3. Vínculo direto da solicitação com o orçamento/pedido (decisão 8) ------------------------------------------
USE `${DB_PREFIX}_principal`;
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`solic_compra_vinculo` (
  `CODIGO` INT(11) NOT NULL AUTO_INCREMENT,
  `TIPO` CHAR(1) NOT NULL DEFAULT 'P' COMMENT 'P = solic_compra (produto), S = solic_servico (serviço)',
  `SOLICITACAO` INT(11) NOT NULL COMMENT 'solic_compra.CODIGO ou solic_servico.CODIGO',
  `ORCAMENTO` INT(10) NOT NULL COMMENT 'cad_comp.CODIGO (orçamento ou pedido de compra)',
  `SEQUENCIA` INT(10) NOT NULL DEFAULT 0 COMMENT 'pro_comp/ser_comp.SEQUENCIA do item escolhido; 0 = pelo produto/serviço',
  `ORIGEM` CHAR(1) NOT NULL DEFAULT 'M' COMMENT 'M = vinculada à mão (Vincular a orçamento/pedido), N = Necessidade de compra',
  `CRIADO_POR` INT(10) NOT NULL DEFAULT 0 COMMENT 'cad_vend.CODIGO',
  `CRIADO_EM` DATETIME DEFAULT NULL,
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `UNQ_SOLICITACAO` (`TIPO`, `SOLICITACAO`),
  KEY `IX_ORCAMENTO` (`ORCAMENTO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: solicitação de compra ligada direto a um orçamento/pedido, sem cotação';

-- 4. Avisos já enviados ao solicitante (atendida pela nota) -----------------------------------------------------
USE `${DB_PREFIX}_principal`;
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`solic_compra_aviso` (
  `TIPO` CHAR(1) NOT NULL COMMENT 'P = solic_compra, S = solic_servico',
  `SOLICITACAO` INT(11) NOT NULL,
  `EVENTO` CHAR(1) NOT NULL DEFAULT 'A' COMMENT 'A = atendida pela nota de entrada',
  `NOTA` VARCHAR(30) NOT NULL DEFAULT '' COMMENT 'Série-número da nota que atendeu',
  `DATA_ATENDIMENTO` DATE DEFAULT NULL,
  `AVISADO` CHAR(1) NOT NULL DEFAULT 'S' COMMENT 'S = aviso enviado; N = registrada sem aviso (atendida antes da rotina)',
  `CRIADO_EM` DATETIME DEFAULT NULL,
  PRIMARY KEY (`TIPO`, `SOLICITACAO`, `EVENTO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: avisos de solicitação de compra já enviados (rotina periódica)';
