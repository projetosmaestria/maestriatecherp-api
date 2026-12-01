-- ==============================================================================
-- Compras > Solicitações de compra com serviços (343) e serviços na cotação de compra (029) — SAX Web
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- A solicitação de serviço é só do SAX Web (o desktop não tem): fica em tabela própria, ligada à cotação pela
-- chave natural (cotação, serviço) — nunca pelo CODIGO de ser_cota, que o desktop apaga e regrava ao alterar a
-- cotação. Na cotação e no orçamento/pedido o serviço continua nas tabelas do desktop (ser_cota, valor_cota com
-- PROD_SERV = 'S' e ser_comp), que ele lê normalmente. Sem chave estrangeira (o desktop grava 0 para "sem
-- vínculo"; a API valida e responde 422).
--
--   1. solic_servico                 solicitação de serviço (serviço do cadastro ou descrição livre, escopo, local,
--                                    setor, centro de custo, data desejada, situação W/A/R, cotação e orçamento)
--   2. solic_servico_anexo           anexos da solicitação (conteúdo no banco, como os anexos do desktop; marcados
--                                    "enviar ao fornecedor" aparecem no link público da cotação)
--   3. cotacao_servico_complemento   escopo, unidade, local e data desejada do serviço na cotação (o que o fornecedor
--                                    vê no link), por (COTACAO, SERVICO)
--   4. Índice ser_comp(ORDEM)        o desktop e a web leem os serviços do orçamento/pedido por ORDEM
--
-- Impacto no SAX desktop: nenhuma coluna nova nas tabelas dele; só o índice em ser_comp (consultas mais rápidas,
-- inclusive as do próprio desktop). Reexecutável: cada tabela e índice só é criado se ainda não existir.
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

-- 1. Solicitação de serviço ------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `solic_servico` (
  `CODIGO` INT(11) NOT NULL AUTO_INCREMENT,
  `DATA` DATE NOT NULL,
  `FILIAL` INT(10) NOT NULL DEFAULT 0 COMMENT 'empresas.FILIAL',
  `SOLICITANTE` INT(10) NOT NULL DEFAULT 0 COMMENT 'cad_vend.CODIGO',
  `SERVICO` INT(10) NOT NULL DEFAULT 0 COMMENT 'cad_serv.CODIGO; 0 = descrição livre ainda não associada ao cadastro',
  `DESCRICAO_LIVRE` VARCHAR(255) NOT NULL DEFAULT '' COMMENT 'Texto do solicitante quando não achou o serviço (mantido depois de associar)',
  `QUANTIDADE` DECIMAL(15,2) NOT NULL DEFAULT 1 COMMENT '2 casas, como ser_comp',
  `UNIDADE` VARCHAR(10) NOT NULL DEFAULT '' COMMENT 'Informativa (UN, H, DIA, M2, M, VB...): cad_serv/ser_comp não têm unidade',
  `ESCOPO` TEXT NOT NULL COMMENT 'O que deve ser feito (obrigatório)',
  `LOCAL_EXECUCAO` VARCHAR(255) NOT NULL DEFAULT '',
  `SETOR` INT(10) NOT NULL DEFAULT 0 COMMENT 'setores.CODIGO onde será executado; 0 = não informado',
  `CENTRO_CUSTO` INT(10) NOT NULL DEFAULT 0 COMMENT 'centro_custo.CODIGO; 0 = não informado',
  `DATA_DESEJADA` DATE DEFAULT NULL COMMENT 'Prazo desejado para a execução',
  `OBSERVACAO` TEXT COMMENT 'Observação interna',
  `SITUACAO` CHAR(1) NOT NULL DEFAULT 'W' COMMENT 'W aguardando, A atendida, R rejeitada (como solic_compra)',
  `MOTIVO_REJEICAO` VARCHAR(500) NOT NULL DEFAULT '',
  `LIG_ID_COTACAO` INT(10) NOT NULL DEFAULT 0 COMMENT 'cad_cota.CODIGO (a ligação com o item é COTACAO + SERVICO)',
  `LIG_ID_ORCAMENTO` INT(10) NOT NULL DEFAULT 0 COMMENT 'cad_comp.CODIGO gerado pela cotação (atendida)',
  `ASSOCIADO_POR` INT(10) NOT NULL DEFAULT 0 COMMENT 'cad_vend.CODIGO de quem associou a descrição livre ao cadastro',
  `ASSOCIADO_EM` DATETIME DEFAULT NULL,
  `CRIADO_POR` INT(10) NOT NULL DEFAULT 0,
  `CRIADO_EM` DATETIME DEFAULT NULL,
  `ALTERADO_POR` INT(10) NOT NULL DEFAULT 0,
  `ALTERADO_EM` DATETIME DEFAULT NULL,
  PRIMARY KEY (`CODIGO`),
  KEY `IX_FILIAL_SITUACAO` (`FILIAL`, `SITUACAO`),
  KEY `IX_DATA` (`DATA`),
  KEY `IX_SOLICITANTE` (`SOLICITANTE`),
  KEY `IX_SERVICO` (`SERVICO`),
  KEY `IX_COTACAO` (`LIG_ID_COTACAO`, `SERVICO`),
  KEY `IX_ORCAMENTO` (`LIG_ID_ORCAMENTO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: solicitações de serviço (Compras > Solicitações de compra)';

-- 2. Anexos da solicitação de serviço --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `solic_servico_anexo` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `SOLICITACAO` INT(11) NOT NULL COMMENT 'solic_servico.CODIGO',
  `NOME_ORIGINAL` VARCHAR(150) NOT NULL DEFAULT '' COMMENT 'Nome do arquivo enviado',
  `TIPO` VARCHAR(80) NOT NULL DEFAULT '' COMMENT 'Tipo do arquivo (application/pdf, image/jpeg...)',
  `TAMANHO` INT(11) NOT NULL DEFAULT 0 COMMENT 'Bytes',
  `CONTEUDO` MEDIUMBLOB COMMENT 'Arquivo (até 5 MB, conferido pela API)',
  `ENVIAR_FORNECEDOR` CHAR(1) NOT NULL DEFAULT 'N' COMMENT 'S = aparece no link público da cotação',
  `CRIADO_POR` INT(10) NOT NULL DEFAULT 0,
  `CRIADO_EM` DATETIME DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IX_SOLICITACAO` (`SOLICITACAO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: anexos das solicitações de serviço';

-- 3. Serviço na cotação: o que o fornecedor vê além do nome do serviço -----------------------------------------
CREATE TABLE IF NOT EXISTS `cotacao_servico_complemento` (
  `COTACAO` INT(10) NOT NULL COMMENT 'cad_cota.CODIGO',
  `SERVICO` INT(10) NOT NULL COMMENT 'cad_serv.CODIGO (o mesmo de ser_cota)',
  `ESCOPO` TEXT NOT NULL COMMENT 'Escopo (das solicitações, juntado com a origem, ou digitado na cotação)',
  `UNIDADE` VARCHAR(10) NOT NULL DEFAULT '' COMMENT 'Informativa',
  `LOCAL_EXECUCAO` VARCHAR(255) NOT NULL DEFAULT '',
  `DATA_DESEJADA` DATE DEFAULT NULL,
  `SOLICITACOES` VARCHAR(500) NOT NULL DEFAULT '' COMMENT 'Códigos das solic_servico juntadas neste serviço (religa ao reabrir a cotação cancelada)',
  PRIMARY KEY (`COTACAO`, `SERVICO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: escopo e dados do serviço na cotação de compra (ser_cota)';

-- 4. Índice em ser_comp (serviços do orçamento/pedido de compra) -----------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'ser_comp' AND INDEX_NAME = 'IX_ORDEM');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`ser_comp` ADD INDEX `IX_ORDEM` (`ORDEM`)',
  'SELECT ''IX_ORDEM já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
