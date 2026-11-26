/***DRE: coluna CALCULO nas variaveis (tipo de calculo separado do identificador)***/
/***IGNORAR_FALHA***/
ALTER TABLE banco_financeiro.dre_variavel ADD COLUMN CALCULO VARCHAR(20) NULL COMMENT 'Origem C: o que o sistema calcula (cmv, faturamento, frete)' AFTER ORIGEM;
/***DRE: coluna TRANSACOES_MODO nas variaveis (Gerar BI ou lista propria)***/
/***IGNORAR_FALHA***/
ALTER TABLE banco_financeiro.dre_variavel ADD COLUMN TRANSACOES_MODO CHAR(1) NULL COMMENT 'Origem C: B = transacoes com Gerar BI, L = lista da variavel (dre_variavel_transacao)' AFTER CALCULO;
/***DRE: variaveis calculadas existentes recebem o calculo pelo identificador***/
/***IGNORAR_FALHA***/
UPDATE banco_financeiro.dre_variavel SET CALCULO = LOWER(TRIM(IDENTIFICADOR)) WHERE ORIGEM = 'C' AND CALCULO IS NULL AND LOWER(TRIM(IDENTIFICADOR)) IN ('cmv', 'faturamento', 'frete');
/***DRE: variaveis calculadas existentes seguem as transacoes com Gerar BI***/
/***IGNORAR_FALHA***/
UPDATE banco_financeiro.dre_variavel SET TRANSACOES_MODO = 'B' WHERE ORIGEM = 'C' AND TRANSACOES_MODO IS NULL;
/***DRE: tabela das transacoes escolhidas de cada variavel calculada***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS banco_financeiro.dre_variavel_transacao (CODIGO INT(11) NOT NULL AUTO_INCREMENT, VARIAVEL_ID INT(11) NOT NULL, FILIAL INT(11) NOT NULL COMMENT 'Empresa da transacao (principal.transacoes.FILIAL)', TRANSACAO INT(11) NOT NULL COMMENT 'principal.transacoes.CODIGO', PRIMARY KEY (CODIGO), UNIQUE KEY UNQ_DRE_VARIAVEL_TRANSACAO (VARIAVEL_ID, FILIAL, TRANSACAO), CONSTRAINT FK_DRE_VARIAVEL_TRANSACAO_VARIAVEL FOREIGN KEY (VARIAVEL_ID) REFERENCES banco_financeiro.dre_variavel (CODIGO) ON DELETE CASCADE ON UPDATE CASCADE) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Transacoes escolhidas de cada variavel calculada do DRE (TRANSACOES_MODO = L)';
