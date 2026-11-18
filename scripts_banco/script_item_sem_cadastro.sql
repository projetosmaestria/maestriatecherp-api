-- ==============================================================================
-- Compras: produto e serviço sem cadastro na solicitação e na cotação de compra — SAX Web
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Decisões de 18/11/2026 (docs/compras/item_sem_cadastro.md): o solicitante (qualquer um) pede um produto que ainda
-- não está cadastrado (ex.: uma TV cujo modelo depende das ofertas); o comprador cota esse item (também pode incluí-lo
-- direto na cotação), o fornecedor informa marca, modelo, descrição da oferta e anexos no link, e o comprador cadastra
-- (009.02 produto / 013.02 serviço) ou associa a um cadastro existente antes de gerar o pedido de compra.
--
-- Tudo em tabelas só do SAX Web: o desktop lê solic_compra e pro_cota com LEFT JOIN no produto e, ao gravar uma
-- cotação (CadCotacao.pas), apaga e regrava pro_cota/ser_cota/valor_cota — um item com produto 0 nelas apareceria
-- vazio lá e poderia ser aprovado ou cotado sem produto. Depois do cadastro/associação a API cria a solicitação normal
-- (solic_compra) e o item normal da cotação (pro_cota/ser_cota + valor_cota), que o desktop vê como hoje. A solicitação
-- de SERVIÇO sem cadastro continua em solic_servico (SERVICO = 0 + DESCRICAO_LIVRE, script_solicitacao_servico.sql).
--
--   1. solic_compra_sem_cadastro       solicitação de produto sem cadastro (mesmos dados da solic_compra + descrição,
--                                      unidade, grupo, especificação e link; depois do cadastro, o produto e a
--                                      solic_compra criada)
--   2. cotacao_item_sem_cadastro       item sem cadastro da cotação (produto ou serviço), das solicitações juntadas
--                                      ou incluído pelo comprador
--   3. cotacao_item_sem_cadastro_valor preço/oferta de cada fornecedor para o item (digitado pelo comprador ou
--                                      respondido pelo link: marca, modelo, descrição da oferta)
--   4. compra_sem_cadastro_anexo       fotos e fichas técnicas da solicitação de produto sem cadastro e do item da
--                                      cotação (do solicitante, do comprador ou do fornecedor pelo link)
--
-- Sem chave estrangeira (padrão do sistema; a API valida e responde 422). Impacto no SAX desktop: nenhum (tabelas
-- novas, só lidas pela web). Reexecutável: cada tabela só é criada se ainda não existir.
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

-- 1. Solicitação de produto sem cadastro --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `solic_compra_sem_cadastro` (
  `CODIGO` INT(11) NOT NULL AUTO_INCREMENT,
  `DATA` DATE NOT NULL,
  `FILIAL` INT(10) NOT NULL DEFAULT 0 COMMENT 'empresas.FILIAL',
  `SOLICITANTE` INT(10) NOT NULL DEFAULT 0 COMMENT 'cad_vend.CODIGO',
  `DESCRICAO` VARCHAR(255) NOT NULL COMMENT 'O que o solicitante precisa (obrigatório)',
  `UNIDADE` VARCHAR(10) NOT NULL COMMENT 'Unidade (obrigatória): UN, CX, PC, M...',
  `GRUPO` INT(10) NOT NULL DEFAULT 0 COMMENT 'cad_pgru.CODIGO (opcional; 0 = não informado)',
  `ESPECIFICACAO` TEXT COMMENT 'Detalhes desejados (opcional)',
  `LINK_REFERENCIA` VARCHAR(500) NOT NULL DEFAULT '' COMMENT 'Endereço de um produto de referência (opcional)',
  `QUANTIDADE` DECIMAL(15,5) NOT NULL DEFAULT 1 COMMENT 'Como solic_compra.QUANTIDADE',
  `OBSERVACAO` TEXT COMMENT 'Observação (como solic_compra.OBSERVACAO)',
  `DATA_EXPEC_RECEB` DATE DEFAULT NULL COMMENT 'Previsão de recebimento desejada',
  `SITUACAO` CHAR(1) NOT NULL DEFAULT 'W' COMMENT 'W aguardando, A atendida, R rejeitada (como solic_compra)',
  `MOTIVO_REJEICAO` VARCHAR(500) NOT NULL DEFAULT '',
  `LIG_ID_COTACAO` INT(10) NOT NULL DEFAULT 0 COMMENT 'cad_cota.CODIGO em que o item está sendo cotado',
  `PRODUTO` INT(10) NOT NULL DEFAULT 0 COMMENT 'cad_prod.CODIGO depois do cadastro ou da associação; 0 = ainda sem cadastro',
  `SOLIC_COMPRA` INT(11) NOT NULL DEFAULT 0 COMMENT 'solic_compra.CODIGO criada com o produto (a solicitação normal que segue o fluxo)',
  `ASSOCIADO_POR` INT(10) NOT NULL DEFAULT 0 COMMENT 'cad_vend.CODIGO de quem cadastrou/associou o produto',
  `ASSOCIADO_EM` DATETIME DEFAULT NULL,
  `CRIADO_POR` INT(10) NOT NULL DEFAULT 0,
  `CRIADO_EM` DATETIME DEFAULT NULL,
  `ALTERADO_POR` INT(10) NOT NULL DEFAULT 0,
  `ALTERADO_EM` DATETIME DEFAULT NULL,
  PRIMARY KEY (`CODIGO`),
  KEY `IX_FILIAL_SITUACAO` (`FILIAL`, `SITUACAO`),
  KEY `IX_DATA` (`DATA`),
  KEY `IX_SOLICITANTE` (`SOLICITANTE`),
  KEY `IX_COTACAO` (`LIG_ID_COTACAO`),
  KEY `IX_PRODUTO` (`PRODUTO`),
  KEY `IX_SOLIC_COMPRA` (`SOLIC_COMPRA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: solicitações de produto sem cadastro (Compras > Solicitações de compra)';

-- 2. Item sem cadastro da cotação ---------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `cotacao_item_sem_cadastro` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `COTACAO` INT(10) NOT NULL COMMENT 'cad_cota.CODIGO',
  `TIPO` CHAR(1) NOT NULL DEFAULT 'P' COMMENT 'P produto, S serviço (como valor_cota.PROD_SERV)',
  `SEQUENCIA` INT(10) NOT NULL DEFAULT 0 COMMENT 'Ordem na cotação',
  `DESCRICAO` VARCHAR(255) NOT NULL,
  `UNIDADE` VARCHAR(10) NOT NULL,
  `GRUPO` INT(10) NOT NULL DEFAULT 0 COMMENT 'cad_pgru.CODIGO (produto) ou cad_sgru.CODIGO (serviço); 0 = não informado',
  `ESPECIFICACAO` TEXT COMMENT 'O que o fornecedor vê além da descrição (especificação ou escopo)',
  `QUANTIDADE` DECIMAL(16,7) NOT NULL DEFAULT 0 COMMENT 'Como pro_cota.QUANTIDADE',
  `DATA_PREVISAO` DATE DEFAULT NULL COMMENT 'Previsão de recebimento/execução desejada',
  `SOLICITACOES` VARCHAR(500) NOT NULL DEFAULT '' COMMENT 'Códigos juntados: solic_compra_sem_cadastro (P) ou solic_servico (S); vazio = incluído pelo comprador',
  `SITUACAO` CHAR(1) NOT NULL DEFAULT 'A' COMMENT 'A aberto (sem cadastro), C cadastrado/associado (já em pro_cota/ser_cota); retirado da cotação = linha apagada',
  `COD_CADASTRO` INT(10) NOT NULL DEFAULT 0 COMMENT 'cad_prod.CODIGO (P) ou cad_serv.CODIGO (S) depois do cadastro/associação',
  `FORMA_CADASTRO` CHAR(1) NOT NULL DEFAULT '' COMMENT 'N cadastro novo, E associado a um cadastro existente',
  `CADASTRADO_POR` INT(10) NOT NULL DEFAULT 0,
  `CADASTRADO_EM` DATETIME DEFAULT NULL,
  `CRIADO_POR` INT(10) NOT NULL DEFAULT 0,
  `CRIADO_EM` DATETIME DEFAULT NULL,
  `ALTERADO_POR` INT(10) NOT NULL DEFAULT 0,
  `ALTERADO_EM` DATETIME DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IX_COTACAO` (`COTACAO`, `SITUACAO`),
  KEY `IX_CADASTRO` (`TIPO`, `COD_CADASTRO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: itens sem cadastro da cotação de compra';

-- 3. Oferta de cada fornecedor para o item sem cadastro -----------------------------------------------------------
CREATE TABLE IF NOT EXISTS `cotacao_item_sem_cadastro_valor` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `ITEM` INT(11) NOT NULL COMMENT 'cotacao_item_sem_cadastro.ID',
  `COTACAO` INT(10) NOT NULL COMMENT 'cad_cota.CODIGO (repetido para a leitura da cotação)',
  `FORNECEDOR` INT(10) NOT NULL COMMENT 'cad_forn.CODIGO (fornecedor da cotação, for_cota)',
  `DISPONIVEL` CHAR(1) NOT NULL DEFAULT 'S' COMMENT 'N = o fornecedor não tem / não vai cotar o item',
  `VALOR` DECIMAL(16,7) NOT NULL DEFAULT 0 COMMENT 'Preço unitário (como valor_cota.VALOR)',
  `DESCONTO` DECIMAL(10,2) NOT NULL DEFAULT 0 COMMENT 'Desconto por unidade em R$ (como valor_cota.DESCONTO)',
  `PERC_IPI` DECIMAL(5,2) NOT NULL DEFAULT 0,
  `PRAZO_ENTREGA_DIAS` INT(11) NOT NULL DEFAULT 0,
  `MARCADO` CHAR(1) NOT NULL DEFAULT 'N' COMMENT 'S = oferta escolhida (como valor_cota.MARCADO)',
  `MARCA` VARCHAR(60) NOT NULL DEFAULT '',
  `MODELO` VARCHAR(100) NOT NULL DEFAULT '',
  `DESCRICAO_OFERTA` VARCHAR(500) NOT NULL DEFAULT '' COMMENT 'O que o fornecedor oferece (vira a sugestão de descrição no cadastro)',
  `CODIGO_FORNECEDOR` VARCHAR(60) NOT NULL DEFAULT '' COMMENT 'Código do item no fornecedor',
  `OBSERVACAO` VARCHAR(500) NOT NULL DEFAULT '',
  `RESPOSTA_WEB` CHAR(1) NOT NULL DEFAULT 'N' COMMENT 'S = respondido pelo fornecedor no link',
  `NO_MAPA` CHAR(1) NOT NULL DEFAULT 'S' COMMENT 'N = rascunho do fornecedor no link (ainda não vai para o mapa, como cotacao_resposta_item sem valor_cota)',
  `ALTERADO_EM` DATETIME DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_ITEM_FORNECEDOR` (`ITEM`, `FORNECEDOR`),
  KEY `IX_COTACAO` (`COTACAO`, `FORNECEDOR`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: ofertas dos fornecedores para os itens sem cadastro da cotação';

-- 4. Anexos (fotos e fichas técnicas) -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `compra_sem_cadastro_anexo` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `ORIGEM` CHAR(1) NOT NULL COMMENT 'S = solic_compra_sem_cadastro, I = cotacao_item_sem_cadastro',
  `ORIGEM_ID` INT(11) NOT NULL COMMENT 'CODIGO da solicitação ou ID do item, conforme ORIGEM',
  `ENVIADO_POR` CHAR(1) NOT NULL DEFAULT 'U' COMMENT 'U usuário do sistema (solicitante/comprador), F fornecedor pelo link',
  `FORNECEDOR` INT(10) NOT NULL DEFAULT 0 COMMENT 'cad_forn.CODIGO quando ENVIADO_POR = F',
  `NOME_ORIGINAL` VARCHAR(150) NOT NULL DEFAULT '',
  `TIPO` VARCHAR(80) NOT NULL DEFAULT '' COMMENT 'Tipo do arquivo (image/jpeg, application/pdf...)',
  `TAMANHO` INT(11) NOT NULL DEFAULT 0 COMMENT 'Bytes',
  `CONTEUDO` MEDIUMBLOB COMMENT 'Arquivo (até 5 MB, conferido pela API)',
  `ENVIAR_FORNECEDOR` CHAR(1) NOT NULL DEFAULT 'S' COMMENT 'S = aparece no link público da cotação (anexos do usuário)',
  `CRIADO_POR` INT(10) NOT NULL DEFAULT 0,
  `CRIADO_EM` DATETIME DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IX_ORIGEM` (`ORIGEM`, `ORIGEM_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: anexos dos produtos/serviços sem cadastro (solicitação e cotação)';

-- 5. Colunas acrescentadas depois da primeira versão (reexecutável) ------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cotacao_item_sem_cadastro_valor' AND COLUMN_NAME = 'NO_MAPA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`cotacao_item_sem_cadastro_valor` ADD COLUMN `NO_MAPA` CHAR(1) NOT NULL DEFAULT ''S'' COMMENT ''N = rascunho do fornecedor no link (ainda não vai para o mapa)'' AFTER `RESPOSTA_WEB`',
  'SELECT ''NO_MAPA já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
