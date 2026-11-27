/*** SAX WEB: script_item_sem_cadastro.sql ***/

/***CRIANDO TABELA SOLIC_COMPRA_SEM_CADASTRO (COMPRAS: PRODUTO E SERVICO SEM CADASTRO NA SOLICITACAO E NA COTACAO)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`solic_compra_sem_cadastro` (
  `CODIGO` INT(11) NOT NULL AUTO_INCREMENT,
  `DATA` DATE NOT NULL,
  `FILIAL` INT(10) NOT NULL DEFAULT 0 COMMENT 'empresas.FILIAL',
  `SOLICITANTE` INT(10) NOT NULL DEFAULT 0 COMMENT 'cad_vend.CODIGO',
  `DESCRICAO` VARCHAR(255) NOT NULL COMMENT 'O que o solicitante precisa (obrigatorio)',
  `UNIDADE` VARCHAR(10) NOT NULL COMMENT 'Unidade (obrigatoria): UN, CX, PC, M...',
  `GRUPO` INT(10) NOT NULL DEFAULT 0 COMMENT 'cad_pgru.CODIGO (opcional, 0 = nao informado)',
  `ESPECIFICACAO` TEXT COMMENT 'Detalhes desejados (opcional)',
  `LINK_REFERENCIA` VARCHAR(500) NOT NULL DEFAULT '' COMMENT 'Endereco de um produto de referencia (opcional)',
  `QUANTIDADE` DECIMAL(15,5) NOT NULL DEFAULT 1 COMMENT 'Como solic_compra.QUANTIDADE',
  `OBSERVACAO` TEXT COMMENT 'Observacao (como solic_compra.OBSERVACAO)',
  `DATA_EXPEC_RECEB` DATE DEFAULT NULL COMMENT 'Previsao de recebimento desejada',
  `SITUACAO` CHAR(1) NOT NULL DEFAULT 'W' COMMENT 'W aguardando, A atendida, R rejeitada (como solic_compra)',
  `MOTIVO_REJEICAO` VARCHAR(500) NOT NULL DEFAULT '',
  `LIG_ID_COTACAO` INT(10) NOT NULL DEFAULT 0 COMMENT 'cad_cota.CODIGO em que o item esta sendo cotado',
  `PRODUTO` INT(10) NOT NULL DEFAULT 0 COMMENT 'cad_prod.CODIGO depois do cadastro ou da associacao, 0 = ainda sem cadastro',
  `SOLIC_COMPRA` INT(11) NOT NULL DEFAULT 0 COMMENT 'solic_compra.CODIGO criada com o produto (a solicitacao normal que segue o fluxo)',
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: solicitacoes de produto sem cadastro (Compras > Solicitacoes de compra)';

/***CRIANDO TABELA COTACAO_ITEM_SEM_CADASTRO (COMPRAS: PRODUTO E SERVICO SEM CADASTRO NA SOLICITACAO E NA COTACAO)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`cotacao_item_sem_cadastro` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `COTACAO` INT(10) NOT NULL COMMENT 'cad_cota.CODIGO',
  `TIPO` CHAR(1) NOT NULL DEFAULT 'P' COMMENT 'P produto, S servico (como valor_cota.PROD_SERV)',
  `SEQUENCIA` INT(10) NOT NULL DEFAULT 0 COMMENT 'Ordem na cotacao',
  `DESCRICAO` VARCHAR(255) NOT NULL,
  `UNIDADE` VARCHAR(10) NOT NULL,
  `GRUPO` INT(10) NOT NULL DEFAULT 0 COMMENT 'cad_pgru.CODIGO (produto) ou cad_sgru.CODIGO (servico), 0 = nao informado',
  `ESPECIFICACAO` TEXT COMMENT 'O que o fornecedor ve alem da descricao (especificacao ou escopo)',
  `QUANTIDADE` DECIMAL(16,7) NOT NULL DEFAULT 0 COMMENT 'Como pro_cota.QUANTIDADE',
  `DATA_PREVISAO` DATE DEFAULT NULL COMMENT 'Previsao de recebimento/execucao desejada',
  `SOLICITACOES` VARCHAR(500) NOT NULL DEFAULT '' COMMENT 'Codigos juntados: solic_compra_sem_cadastro (P) ou solic_servico (S), vazio = incluido pelo comprador',
  `SITUACAO` CHAR(1) NOT NULL DEFAULT 'A' COMMENT 'A aberto (sem cadastro), C cadastrado/associado (ja em pro_cota/ser_cota), retirado da cotacao = linha apagada',
  `COD_CADASTRO` INT(10) NOT NULL DEFAULT 0 COMMENT 'cad_prod.CODIGO (P) ou cad_serv.CODIGO (S) depois do cadastro/associacao',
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: itens sem cadastro da cotacao de compra';

/***CRIANDO TABELA COTACAO_ITEM_SEM_CADASTRO_VALOR (COMPRAS: PRODUTO E SERVICO SEM CADASTRO NA SOLICITACAO E NA COTACAO)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`cotacao_item_sem_cadastro_valor` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `ITEM` INT(11) NOT NULL COMMENT 'cotacao_item_sem_cadastro.ID',
  `COTACAO` INT(10) NOT NULL COMMENT 'cad_cota.CODIGO (repetido para a leitura da cotacao)',
  `FORNECEDOR` INT(10) NOT NULL COMMENT 'cad_forn.CODIGO (fornecedor da cotacao, for_cota)',
  `DISPONIVEL` CHAR(1) NOT NULL DEFAULT 'S' COMMENT 'N = o fornecedor nao tem / nao vai cotar o item',
  `VALOR` DECIMAL(16,7) NOT NULL DEFAULT 0 COMMENT 'Preco unitario (como valor_cota.VALOR)',
  `DESCONTO` DECIMAL(10,2) NOT NULL DEFAULT 0 COMMENT 'Desconto por unidade em R$ (como valor_cota.DESCONTO)',
  `PERC_IPI` DECIMAL(5,2) NOT NULL DEFAULT 0,
  `PRAZO_ENTREGA_DIAS` INT(11) NOT NULL DEFAULT 0,
  `MARCADO` CHAR(1) NOT NULL DEFAULT 'N' COMMENT 'S = oferta escolhida (como valor_cota.MARCADO)',
  `MARCA` VARCHAR(60) NOT NULL DEFAULT '',
  `MODELO` VARCHAR(100) NOT NULL DEFAULT '',
  `DESCRICAO_OFERTA` VARCHAR(500) NOT NULL DEFAULT '' COMMENT 'O que o fornecedor oferece (vira a sugestao de descricao no cadastro)',
  `CODIGO_FORNECEDOR` VARCHAR(60) NOT NULL DEFAULT '' COMMENT 'Codigo do item no fornecedor',
  `OBSERVACAO` VARCHAR(500) NOT NULL DEFAULT '',
  `RESPOSTA_WEB` CHAR(1) NOT NULL DEFAULT 'N' COMMENT 'S = respondido pelo fornecedor no link',
  `NO_MAPA` CHAR(1) NOT NULL DEFAULT 'S' COMMENT 'N = rascunho do fornecedor no link (ainda nao vai para o mapa, como cotacao_resposta_item sem valor_cota)',
  `ALTERADO_EM` DATETIME DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_ITEM_FORNECEDOR` (`ITEM`, `FORNECEDOR`),
  KEY `IX_COTACAO` (`COTACAO`, `FORNECEDOR`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: ofertas dos fornecedores para os itens sem cadastro da cotacao';

/***CRIANDO TABELA COMPRA_SEM_CADASTRO_ANEXO (COMPRAS: PRODUTO E SERVICO SEM CADASTRO NA SOLICITACAO E NA COTACAO)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`compra_sem_cadastro_anexo` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `ORIGEM` CHAR(1) NOT NULL COMMENT 'S = solic_compra_sem_cadastro, I = cotacao_item_sem_cadastro',
  `ORIGEM_ID` INT(11) NOT NULL COMMENT 'CODIGO da solicitacao ou ID do item, conforme ORIGEM',
  `ENVIADO_POR` CHAR(1) NOT NULL DEFAULT 'U' COMMENT 'U usuario do sistema (solicitante/comprador), F fornecedor pelo link',
  `FORNECEDOR` INT(10) NOT NULL DEFAULT 0 COMMENT 'cad_forn.CODIGO quando ENVIADO_POR = F',
  `NOME_ORIGINAL` VARCHAR(150) NOT NULL DEFAULT '',
  `TIPO` VARCHAR(80) NOT NULL DEFAULT '' COMMENT 'Tipo do arquivo (image/jpeg, application/pdf...)',
  `TAMANHO` INT(11) NOT NULL DEFAULT 0 COMMENT 'Bytes',
  `CONTEUDO` MEDIUMBLOB COMMENT 'Arquivo (ate 5 MB, conferido pela API)',
  `ENVIAR_FORNECEDOR` CHAR(1) NOT NULL DEFAULT 'S' COMMENT 'S = aparece no link publico da cotacao (anexos do usuario)',
  `CRIADO_POR` INT(10) NOT NULL DEFAULT 0,
  `CRIADO_EM` DATETIME DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IX_ORIGEM` (`ORIGEM`, `ORIGEM_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: anexos dos produtos/servicos sem cadastro (solicitacao e cotacao)';

/***CRIANDO COLUNA NO_MAPA EM COTACAO_ITEM_SEM_CADASTRO_VALOR***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`cotacao_item_sem_cadastro_valor` ADD COLUMN `NO_MAPA` CHAR(1) NOT NULL DEFAULT 'S' COMMENT 'N = rascunho do fornecedor no link (ainda nao vai para o mapa)' AFTER `RESPOSTA_WEB`;
