/*** SAX WEB: script_conferencia_api.sql (conferencia do SAX Separacao pela API) ***/

/***CRIANDO A TABELA SEPARACAO_TRAVA (UM CONFERENTE POR PEDIDO)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`separacao_trava` (`ORCAMENTO` int(10) NOT NULL COMMENT 'Pedido (cad_orca.CODIGO): uma trava por pedido', `SESSAO_ID` bigint(20) NOT NULL DEFAULT '0' COMMENT 'xlog.separacao_sessao.ID', `CHAVE` char(36) NOT NULL COMMENT 'Segredo da sessao (so a estacao dona conhece)', `EMPRESA_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Empresa do pedido (cad_orca.FILIAL)', `USUARIO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Conferente (publico.cad_vend.CODIGO)', `APELIDO` varchar(20) NOT NULL DEFAULT '', `ESTACAO` varchar(60) NOT NULL DEFAULT '' COMMENT 'Nome do computador', `INICIO` datetime NOT NULL, `ULTIMO_SINAL` datetime NOT NULL, `VALIDADE` datetime NOT NULL COMMENT 'Vencida pode ser tomada por outra estacao', `DADOS` mediumtext COMMENT 'JSON: foto dos itens na abertura, carrinho, setor, as cegas, contadores', PRIMARY KEY (`ORCAMENTO`), UNIQUE KEY `UNQ_SEPARACAO_TRAVA_SESSAO` (`SESSAO_ID`), KEY `IDX_SEPARACAO_TRAVA_VALIDADE` (`VALIDADE`)) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Trava da conferencia do SAX Separacao pela API';

/***ADICIONANDO CAMPO CONFERENCIA_ACEITA_DIGITACAO EM EMPRESA_PARAMETROS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `conferencia_aceita_digitacao` char(1) NOT NULL DEFAULT 'S' COMMENT 'Conferencia (SAX Separacao): aceitar codigo digitado. N = so o leitor (digitar exige 580.05)';

/***ADICIONANDO CAMPO CONFERENCIA_CEGA EM EMPRESA_PARAMETROS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `conferencia_cega` char(1) NOT NULL DEFAULT 'N' COMMENT 'Conferencia as cegas no SAX Separacao (nao mostra as quantidades lidas)';

/***CRIANDO INDICE IDX_CAD_ORCA_SEPARACAO (LISTA DE PEDIDOS DA CONFERENCIA)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`cad_orca` ADD INDEX `IDX_CAD_ORCA_SEPARACAO` (`FILIAL`, `SIT_SEPAR`, `SITUACAO`);

/***CRIANDO INDICE IDX_MOVIMENTO_PRO_ORCA_CAIXA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`movimento_pro_orca` ADD INDEX `IDX_MOVIMENTO_PRO_ORCA_CAIXA` (`CAIXA_ID`);

/***ADICIONANDO CAMPO CAIXA_PADRAO_ID EM ITEM_COTACAO_FRETE_PEDIDO (CAIXA PADRONIZADA DO VOLUME)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`item_cotacao_frete_pedido` ADD COLUMN `CAIXA_PADRAO_ID` int(11) DEFAULT NULL COMMENT 'Caixa padronizada do volume (caixa_padrao.id). NULL = medidas informadas a mao';

/***CRIANDO INDICE IDX_ITEM_COTACAO_FRETE_CAIXA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`item_cotacao_frete_pedido` ADD INDEX `IDX_ITEM_COTACAO_FRETE_CAIXA` (`CAIXA_PADRAO_ID`);

/***ITENS DA SEPARACAO NO CELULAR QUE APONTAM PARA ITEM DE PEDIDO QUE NAO EXISTE MAIS RECEBEM NULL (NADA E EXCLUIDO)***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`movimento_pro_orca` SET `PRO_ORCA_ID` = NULL WHERE `PRO_ORCA_ID` > 0 AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`pro_orca` x WHERE x.`CODIGO` = `movimento_pro_orca`.`PRO_ORCA_ID`);

/***ADICIONANDO CAMPO ID_GRAVACAO EM SEPARACAO_SESSAO (GRAVACAO REPETIDA NAO GRAVA DE NOVO)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_xlog`.`separacao_sessao` ADD COLUMN `ID_GRAVACAO` varchar(64) DEFAULT NULL COMMENT 'Identificador da gravacao (UUID do SAX Separacao)';

/***ADICIONANDO CAMPO RESPOSTA EM SEPARACAO_SESSAO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_xlog`.`separacao_sessao` ADD COLUMN `RESPOSTA` text COMMENT 'Resultado da gravacao (JSON), devolvido na repeticao';

/***ADICIONANDO CAMPO ID_LOCAL EM SEPARACAO_OCORRENCIA (REENVIO DA FILA SEM DUPLICAR)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_xlog`.`separacao_ocorrencia` ADD COLUMN `ID_LOCAL` varchar(40) DEFAULT NULL COMMENT 'Identificador da ocorrencia na fila do SAX Separacao' AFTER `SESSAO_ID`;

/***CRIANDO CHAVE UNICA UNQ_SEPARACAO_OCORRENCIA_LOCAL***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_xlog`.`separacao_ocorrencia` ADD UNIQUE KEY `UNQ_SEPARACAO_OCORRENCIA_LOCAL` (`SESSAO_ID`, `ID_LOCAL`);

/***CRIANDO A TABELA CONFERENCIA_DIFERENCA (AUDITORIA DA CONFERENCIA AS CEGAS)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_xlog`.`conferencia_diferenca` (`ID` bigint(20) NOT NULL AUTO_INCREMENT, `SESSAO_ID` bigint(20) NOT NULL DEFAULT '0' COMMENT 'separacao_sessao.ID', `DATA_HORA` datetime NOT NULL, `ORCAMENTO` int(10) NOT NULL COMMENT 'Pedido (principal.cad_orca.CODIGO)', `EMPRESA_ID` int(10) NOT NULL DEFAULT '0', `USUARIO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Conferente (publico.cad_vend.CODIGO)', `APELIDO` varchar(20) NOT NULL DEFAULT '', `ESTACAO` varchar(60) NOT NULL DEFAULT '', `SEQUENCIA` int(10) NOT NULL DEFAULT '0' COMMENT 'Item do pedido (pro_orca.SEQUENCIA)', `PRODUTO` int(10) NOT NULL DEFAULT '0' COMMENT 'publico.cad_prod.CODIGO', `QTDE_ESPERADA` decimal(16,7) NOT NULL DEFAULT '0.0000000' COMMENT 'Vendido menos o ja movimentado', `QTDE_LIDA` decimal(16,7) NOT NULL DEFAULT '0.0000000' COMMENT 'Contado pelo conferente', `DIFERENCA` decimal(16,7) NOT NULL DEFAULT '0.0000000' COMMENT 'Lido menos esperado (negativo = faltou)', `FINALIZOU` char(1) NOT NULL DEFAULT 'S' COMMENT 'S = gravou com a diferenca. N = voltou a ler', PRIMARY KEY (`ID`), KEY `IDX_CONFERENCIA_DIFERENCA_DATA` (`DATA_HORA`), KEY `IDX_CONFERENCIA_DIFERENCA_PEDIDO` (`ORCAMENTO`), KEY `IDX_CONFERENCIA_DIFERENCA_USUARIO` (`USUARIO_ID`, `DATA_HORA`), KEY `IDX_CONFERENCIA_DIFERENCA_EMPRESA` (`EMPRESA_ID`, `DATA_HORA`), KEY `IDX_CONFERENCIA_DIFERENCA_SESSAO` (`SESSAO_ID`)) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Diferencas da conferencia as cegas (SAX Separacao)';

/***CRIANDO A TABELA CONFERENCIA_AUTORIZACAO (AUTORIZACOES NA HORA, USO UNICO)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_xlog`.`conferencia_autorizacao` (`JTI` char(36) NOT NULL COMMENT 'Identificador do token de autorizacao (uso unico)', `PERMISSAO` varchar(10) NOT NULL COMMENT '580.02 ou 580.04', `AUTORIZADOR_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Quem autorizou (publico.cad_vend.CODIGO)', `AUTORIZADOR` varchar(20) NOT NULL DEFAULT '', `USUARIO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Conferente que pediu', `ORCAMENTO` int(10) NOT NULL DEFAULT '0', `SESSAO_ID` bigint(20) NOT NULL DEFAULT '0', `ESTACAO` varchar(60) NOT NULL DEFAULT '', `CRIADA` datetime NOT NULL, `USADA` datetime DEFAULT NULL COMMENT 'NULL = ainda nao usada', PRIMARY KEY (`JTI`), KEY `IDX_CONFERENCIA_AUTORIZACAO_CRIADA` (`CRIADA`), KEY `IDX_CONFERENCIA_AUTORIZACAO_PEDIDO` (`ORCAMENTO`)) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Autorizacoes na hora da conferencia (SAX Separacao)';
