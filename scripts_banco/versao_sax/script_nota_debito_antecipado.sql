/*** SAX WEB: script_nota_debito_antecipado.sql ***/

/***ADICIONANDO CAMPO ORCAMENTO_ID EM CRED_CLIE***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_financeiro`.`cred_clie` ADD COLUMN `ORCAMENTO_ID` int(10) NOT NULL DEFAULT 0 COMMENT 'Pedido (cad_orca.CODIGO) a que o lancamento se refere, ex.: credito do pagamento parcial de uma comanda do Food, 0 = sem pedido';

/***ADICIONANDO INDICE IDX_CRED_CLIE_ORCAMENTO EM CRED_CLIE***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_financeiro`.`cred_clie` ADD INDEX `IDX_CRED_CLIE_ORCAMENTO` (`ORCAMENTO_ID`);

/***ADICIONANDO CAMPO NOTA_DEBITO_INICIO EM EMPRESA_PARAMETROS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `nota_debito_inicio` DATE NULL DEFAULT NULL COMMENT 'Nota de debito: antecipacoes recebidas a partir desta data exigem pedido e geram a pendencia da nota (vazio = 2027-01-01)';

/***ADICIONANDO CAMPO NOTA_DEBITO_TRANSACAO EM EMPRESA_PARAMETROS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `nota_debito_transacao` INT(10) NULL DEFAULT NULL COMMENT 'Nota de debito: transacao (transacoes.CODIGO da empresa) com TIPO_NOTA_DEBITO = PAGAMENTO_ANTECIPADO';

/***ADICIONANDO CAMPO NOTA_DEBITO_SERIE EM EMPRESA_PARAMETROS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `nota_debito_serie` INT(10) NULL DEFAULT NULL COMMENT 'Nota de debito: serie (series.CODIGO, modelo 55 da empresa) da NF-e';

/***CRIANDO TABELA NOTA_DEBITO_ANTECIPACAO (RECEBIMENTOS ANTECIPADOS QUE EXIGEM NF-E DE NOTA DE DEBITO)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`nota_debito_antecipacao` (
  `ID` int(10) unsigned NOT NULL AUTO_INCREMENT,
  `FILIAL` int(10) NOT NULL COMMENT 'Empresa do recebimento (empresas.FILIAL)',
  `CLIENTE` int(10) NOT NULL COMMENT 'Cliente (cad_clie.CODIGO)',
  `ORCAMENTO_ID` int(10) NOT NULL COMMENT 'Pedido de venda (cad_orca.CODIGO) da antecipacao',
  `CRED_CLIE_ID` int(10) NOT NULL COMMENT 'Lancamento de credito do cliente (financeiro.cred_clie.CODIGO) gerado pela antecipacao',
  `CT_RECEB_ID` int(10) NULL DEFAULT NULL COMMENT 'Titulo a receber baixado como antecipado (financeiro.ct_receb.CODIGO), NULL no credito manual',
  `DATA_RECEBIMENTO` date NOT NULL COMMENT 'Data do recebimento antecipado',
  `VALOR` decimal(15,2) NOT NULL COMMENT 'Valor recebido antecipadamente',
  `VALOR_DISPENSADO` decimal(15,2) NOT NULL DEFAULT 0.00 COMMENT 'Parte do recebido faturada em ate 5 dias (dispensada), a nota de debito sai sobre VALOR - VALOR_DISPENSADO',
  `PRAZO_EMISSAO` date NOT NULL COMMENT 'Ultimo dia para emitir: o menor entre o recebimento + 5 dias e o dia 3 do mes seguinte',
  `SITUACAO` enum('PENDENTE','EMITIDA','DISPENSADA','CANCELADA') NOT NULL DEFAULT 'PENDENTE' COMMENT 'PENDENTE = falta emitir, EMITIDA = nota de debito gravada, DISPENSADA = venda faturada em ate 5 dias ou dispensa manual, CANCELADA = recebimento estornado ou cancelamento manual',
  `MOTIVO` varchar(255) NULL DEFAULT NULL COMMENT 'Motivo da dispensa ou do cancelamento',
  `NOTA_DEBITO_ID` int(10) NULL DEFAULT NULL COMMENT 'NF-e de nota de debito (cad_nf.CODIGO)',
  `NOTA_VENDA_ID` int(10) NULL DEFAULT NULL COMMENT 'NF-e de venda do pedido que referencia ou dispensou a nota de debito (cad_nf.CODIGO)',
  `USUARIO_ID` int(10) NULL DEFAULT NULL COMMENT 'Usuario que registrou a antecipacao (cad_vend.CODIGO)',
  `CRIADO_EM` datetime NOT NULL,
  `ATUALIZADO_EM` datetime NULL DEFAULT NULL,
  `AVISO_ENVIADO_EM` datetime NULL DEFAULT NULL COMMENT 'Ultimo aviso no sino de prazo vencendo ou vencido',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_NOTA_DEBITO_ANTEC_CREDITO` (`CRED_CLIE_ID`),
  KEY `IDX_NOTA_DEBITO_ANTEC_SITUACAO` (`SITUACAO`, `PRAZO_EMISSAO`),
  KEY `IDX_NOTA_DEBITO_ANTEC_PEDIDO` (`ORCAMENTO_ID`),
  KEY `IDX_NOTA_DEBITO_ANTEC_CLIENTE` (`CLIENTE`),
  KEY `IDX_NOTA_DEBITO_ANTEC_NOTA` (`NOTA_DEBITO_ID`),
  KEY `IDX_NOTA_DEBITO_ANTEC_TITULO` (`CT_RECEB_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Recebimentos antecipados de pedidos de venda que exigem NF-e de nota de debito (Reforma Tributaria 2027)';

/***ADICIONANDO CAMPO VALOR_DISPENSADO EM NOTA_DEBITO_ANTECIPACAO (BASES QUE JA TINHAM A TABELA)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`nota_debito_antecipacao` ADD COLUMN `VALOR_DISPENSADO` decimal(15,2) NOT NULL DEFAULT 0.00 COMMENT 'Parte do recebido faturada em ate 5 dias (dispensada), a nota de debito sai sobre VALOR - VALOR_DISPENSADO' AFTER `VALOR`;

/***VALOR DISPENSADO DAS ANTECIPACOES JA DISPENSADAS PELA VENDA***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`nota_debito_antecipacao` SET VALOR_DISPENSADO = VALOR WHERE SITUACAO = 'DISPENSADA' AND IFNULL(NOTA_VENDA_ID, 0) > 0 AND VALOR_DISPENSADO = 0;

/***INCLUINDO A PERMISSAO 1053 - NOTAS DE DEBITO DE ANTECIPACOES (VENDAS, FATURAMENTO, AO LADO DA 033)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1053 - Notas de débito de antecipações'), '1053', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `banco_principal`.`permissoes_item` i WHERE i.opcao = '033' AND i.modulo_id = 1 AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1053') LIMIT 1;

/***INCLUINDO A FUNCAO 1053.01***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1053', 'Notas de débito de antecipações', 'Consultar', '01', '1053.01', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1053.01');

/***INCLUINDO A FUNCAO 1053.02***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1053', 'Notas de débito de antecipações', 'Emitir nota de débito', '02', '1053.02', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1053.02');

/***INCLUINDO A FUNCAO 1053.03***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1053', 'Notas de débito de antecipações', 'Dispensar e cancelar', '03', '1053.03', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1053.03');

/***INCLUINDO A FUNCAO 1053.04***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1053', 'Notas de débito de antecipações', 'Relatórios', '04', '1053.04', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1053.04');
