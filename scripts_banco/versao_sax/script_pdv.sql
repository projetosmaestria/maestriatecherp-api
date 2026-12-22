/*** SAX WEB: script_pdv.sql (SAX PDV, frente de caixa do SAX Separacao: estacoes, vendas, venda offline e permissoes) ***/

/***CRIANDO A TABELA PDV_ESTACAO (ESTACOES DO SAX PDV)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`pdv_estacao` (`ID` int(10) NOT NULL AUTO_INCREMENT, `FILIAL` int(10) NOT NULL DEFAULT '0' COMMENT 'Empresa da estacao (empresas.FILIAL)', `NOME` varchar(60) NOT NULL DEFAULT '' COMMENT 'Nome do computador (header x-estacao do SAX PDV)', `DESCRICAO` varchar(60) NOT NULL DEFAULT '' COMMENT 'Nome mostrado ao operador e nos relatorios (ex.: Caixa 02)', `DOCUMENTO` enum('NFCE','NAO_FISCAL') NOT NULL DEFAULT 'NFCE' COMMENT 'Documento que a estacao emite na venda', `SERIE_NFCE` int(10) DEFAULT NULL COMMENT 'Serie modelo 65 propria da estacao (series.CODIGO, unica)', `SERIE_NAO_FISCAL` int(10) DEFAULT NULL COMMENT 'Serie nao fiscal da estacao (series.CODIGO)', `TRANSACAO` int(10) DEFAULT NULL COMMENT 'Transacao da venda (transacoes.CODIGO), nulo = a de terminal de caixa da empresa', `CAIXA` int(10) DEFAULT NULL COMMENT 'Caixa fisico da estacao (financeiro.ct_mvto.CODIGO, tipo C)', `VENDA_OFFLINE` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'S = a estacao pode vender sem conexao (com PDV_VENDA_OFFLINE da empresa)', `ATIVA` enum('N','S') NOT NULL DEFAULT 'S', `VERSAO_APP` varchar(20) NOT NULL DEFAULT '' COMMENT 'Versao do SAX PDV no ultimo contato', `ULTIMO_CONTATO` datetime DEFAULT NULL, `CADASTRO` datetime DEFAULT NULL, `ALTERADO_POR` int(10) DEFAULT NULL COMMENT 'Ultimo usuario que configurou (publico.cad_vend.CODIGO)', PRIMARY KEY (`ID`), UNIQUE KEY `UNQ_PDV_ESTACAO_NOME` (`FILIAL`, `NOME`), UNIQUE KEY `UNQ_PDV_ESTACAO_SERIE_NFCE` (`SERIE_NFCE`), KEY `IDX_PDV_ESTACAO_SERIE_NAO_FISCAL` (`SERIE_NAO_FISCAL`)) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Estacoes do SAX PDV (frente de caixa)';

/***CRIANDO A TABELA PDV_VENDA (VENDAS DO SAX PDV, CHAVE UNICA DA ESTACAO)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`pdv_venda` (`ID` int(10) NOT NULL AUTO_INCREMENT, `CHAVE` char(36) NOT NULL COMMENT 'Chave unica da venda gerada na estacao (UUID): reenviar nao grava de novo', `ESTACAO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'pdv_estacao.ID', `FILIAL` int(10) NOT NULL DEFAULT '0', `USUARIO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Operador (publico.cad_vend.CODIGO)', `CAIXA_SESSAO_ID` int(10) DEFAULT NULL COMMENT 'Sessao de caixa (financeiro.mov_caixa.CODIGO)', `FATURAMENTO_ID` int(10) DEFAULT NULL COMMENT 'Faturamento gerado (cad_nf.CODIGO)', `ORIGEM` enum('ONLINE','OFFLINE') NOT NULL DEFAULT 'ONLINE' COMMENT 'OFFLINE = feita sem conexao e enviada depois', `SITUACAO` enum('GRAVADA','CANCELADA') NOT NULL DEFAULT 'GRAVADA', `TOTAL` decimal(15,2) NOT NULL DEFAULT '0.00', `VENDIDA_EM` datetime DEFAULT NULL COMMENT 'Hora da venda na estacao', `RECEBIDA_EM` datetime DEFAULT NULL COMMENT 'Hora em que a API gravou', PRIMARY KEY (`ID`), UNIQUE KEY `UNQ_PDV_VENDA_CHAVE` (`CHAVE`), KEY `IDX_PDV_VENDA_FATURAMENTO` (`FATURAMENTO_ID`), KEY `IDX_PDV_VENDA_ESTACAO` (`ESTACAO_ID`, `RECEBIDA_EM`), KEY `IDX_PDV_VENDA_SESSAO` (`CAIXA_SESSAO_ID`)) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Vendas do SAX PDV (chave unica da estacao, online/offline)';

/***ADICIONANDO CAMPO PDV_VENDA_OFFLINE EM EMPRESAS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresas` ADD COLUMN `PDV_VENDA_OFFLINE` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'SAX PDV: permite vender sem conexao (NFC-e em contingencia)';

/***CAD_NF.COD_CAIXA PASSA A ACEITAR NULO (SESSAO DE CAIXA QUE NAO EXISTE MAIS)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`cad_nf` MODIFY `COD_CAIXA` int(10) NULL DEFAULT '0';

/***ORFAOS DE CAD_NF.COD_CAIXA RECEBEM NULO***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`cad_nf` N LEFT JOIN `banco_financeiro`.`mov_caixa` M ON M.CODIGO = N.COD_CAIXA SET N.COD_CAIXA = NULL WHERE N.COD_CAIXA > 0 AND M.CODIGO IS NULL;

/***PERMISSOES 020.14 CANCELAR CUPOM EMITIDO, 156.04 SANGRIA E 156.05 SUPRIMENTO***/
/***IGNORAR_FALHA***/
INSERT IGNORE INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES (0, '020', 'Venda rápida', 'Cancelar cupom emitido', '14', '020.14', NULL), (0, '156', 'Abertura de Caixa', 'Sangria', '04', '156.04', NULL), (0, '156', 'Abertura de Caixa', 'Suprimento', '05', '156.05', NULL);

/***CRIANDO A TABELA PDV_FECHAMENTO (FECHAMENTO CEGO DO CAIXA NO SAX PDV)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_financeiro`.`pdv_fechamento` (`ID` int(10) NOT NULL AUTO_INCREMENT, `SESSAO_ID` int(10) NOT NULL COMMENT 'Sessao de caixa fechada (mov_caixa.CODIGO)', `ESTACAO_ID` int(10) DEFAULT NULL COMMENT 'Estacao do PDV que fechou (principal.pdv_estacao.ID)', `DINHEIRO_CALCULADO` decimal(15,2) NOT NULL DEFAULT '0.00' COMMENT 'Saldo em dinheiro calculado no fechamento', `DINHEIRO_INFORMADO` decimal(15,2) NOT NULL DEFAULT '0.00' COMMENT 'Dinheiro contado pelo operador (sem ver o calculado)', `DIFERENCA` decimal(15,2) NOT NULL DEFAULT '0.00' COMMENT 'Informado - calculado (negativo = faltou dinheiro)', `USUARIO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Operador que fechou (publico.cad_vend.CODIGO)', `FECHADO_EM` datetime DEFAULT NULL, PRIMARY KEY (`ID`), UNIQUE KEY `UNQ_PDV_FECHAMENTO_SESSAO` (`SESSAO_ID`), KEY `IDX_PDV_FECHAMENTO_ESTACAO` (`ESTACAO_ID`, `FECHADO_EM`)) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Fechamento cego do caixa no SAX PDV (dinheiro contado x calculado)';

/***PAGAMENTOS DA VENDA DO SAX PDV (CUPOM)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`pdv_venda` ADD COLUMN `PAGAMENTOS` text NULL COMMENT 'Formas, valores e troco da venda (JSON) para o cupom' AFTER `TOTAL`;

/***DATA DO CANCELAMENTO DA VENDA DO SAX PDV***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`pdv_venda` ADD COLUMN `CANCELADA_EM` datetime NULL DEFAULT NULL AFTER `RECEBIDA_EM`;

/***QUEM CANCELOU A VENDA DO SAX PDV***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`pdv_venda` ADD COLUMN `CANCELADA_POR` int(10) NULL DEFAULT NULL COMMENT 'Operador que cancelou (publico.cad_vend.CODIGO)' AFTER `CANCELADA_EM`;

/***MOTIVO DO CANCELAMENTO DA VENDA DO SAX PDV***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`pdv_venda` ADD COLUMN `MOTIVO_CANCELAMENTO` varchar(255) NULL DEFAULT NULL AFTER `CANCELADA_POR`;

/***SITUACAO CANCELANDO NA VENDA DO SAX PDV***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`pdv_venda` MODIFY `SITUACAO` enum('GRAVADA','CANCELANDO','CANCELADA') NOT NULL DEFAULT 'GRAVADA' COMMENT 'CANCELANDO = NFC-e cancelada na SEFAZ e estorno no SAX a concluir';

/***CRIANDO A TABELA PDV_PIX (PIX COM QR CODE DO SAX PDV)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`pdv_pix` (`ID` int(10) NOT NULL AUTO_INCREMENT, `CHAVE_VENDA` varchar(36) NOT NULL DEFAULT '' COMMENT 'Chave da venda gerada na estacao (pdv_venda.CHAVE quando gravada)', `ESTACAO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Estacao que gerou o QR (pdv_estacao.ID)', `CAIXA_SESSAO_ID` int(10) DEFAULT NULL COMMENT 'Sessao de caixa aberta (financeiro.mov_caixa.CODIGO)', `FILIAL` int(10) NOT NULL DEFAULT '0', `USUARIO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Operador (publico.cad_vend.CODIGO)', `MODO` enum('DINAMICO','ESTATICO') NOT NULL COMMENT 'DINAMICO = cobranca no banco, ESTATICO = QR com a chave da conta', `PROVEDOR` enum('SICREDI','SICOOB','INTER','ITAU') DEFAULT NULL COMMENT 'Banco da cobranca dinamica', `TIPO_RECEBIMENTO_ID` int(10) DEFAULT NULL COMMENT 'Tipo de recebimento com a integracao (financeiro.tip_rece.CODIGO)', `CONTA_ID` int(10) DEFAULT NULL COMMENT 'Conta do PIX (financeiro.ct_mvto.CODIGO)', `TXID` varchar(35) NOT NULL, `VALOR` decimal(15,2) NOT NULL DEFAULT '0.00', `COPIA_COLA` text COMMENT 'BR Code (pix copia e cola) mostrado no QR', `LOCATION` varchar(255) DEFAULT NULL COMMENT 'Location da cobranca dinamica', `SITUACAO` enum('ATIVA','CONCLUIDA','CONFIRMADA_PELO_OPERADOR','CANCELADA','EXPIRADA','ERRO') NOT NULL DEFAULT 'ATIVA', `E2EID` varchar(35) DEFAULT NULL COMMENT 'EndToEndId do PIX recebido (dinamico)', `VALOR_PAGO` decimal(15,2) DEFAULT NULL, `CRIADA_EM` datetime DEFAULT NULL, `EXPIRA_EM` datetime DEFAULT NULL, `PAGA_EM` datetime DEFAULT NULL, `CONFIRMADA_POR` int(10) DEFAULT NULL COMMENT 'Operador que confirmou o QR estatico', `ULTIMA_CONSULTA` datetime DEFAULT NULL, `MENSAGEM` varchar(500) DEFAULT NULL COMMENT 'Ultimo erro do banco', `FATURAMENTO_ID` int(10) DEFAULT NULL COMMENT 'Nota da venda (cad_nf.CODIGO)', `TITULO_ID` int(10) DEFAULT NULL COMMENT 'Titulo do PIX (financeiro.ct_receb.CODIGO)', PRIMARY KEY (`ID`), UNIQUE KEY `UNQ_PDV_PIX_TXID` (`TXID`), KEY `IDX_PDV_PIX_VENDA` (`CHAVE_VENDA`), KEY `IDX_PDV_PIX_SESSAO` (`CAIXA_SESSAO_ID`), KEY `IDX_PDV_PIX_SITUACAO` (`SITUACAO`, `CRIADA_EM`)) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='PIX com QR Code do SAX PDV (cobranca dinamica no banco ou QR estatico)';

/***TIPO DE RECEBIMENTO DO PIX DINAMICO DO SAX PDV NOS PARAMETROS DA EMPRESA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `pdv_pix_tipo_recebimento_id` int(11) DEFAULT NULL COMMENT 'SAX PDV: tipo de recebimento com a integracao do banco que gera o QR dinamico, NULL = so o estatico';

/***CHAVE PIX DA CONTA MOVIMENTO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_financeiro`.`ct_mvto` ADD COLUMN `CHAVE_PIX` varchar(77) NULL DEFAULT NULL COMMENT 'Chave PIX da conta (QR estatico do SAX PDV)';

/***CAIXA DA NEXTOP DA ESTACAO DO SAX PDV***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`pdv_estacao` ADD COLUMN `NEXTOP_CAIXA` int(10) NULL DEFAULT NULL COMMENT 'Nextop: caixa desta estacao no monitoramento (1 a 999), sugerido na abertura do caixa' AFTER `VENDA_OFFLINE`;
