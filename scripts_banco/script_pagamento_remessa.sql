-- ==============================================================================
-- Financeiro > Pagamentos por remessa (CNAB 240 a pagar, Sicredi): tabelas
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- O título continua em ct_pagar (desktop e SAX Web). O envio ao banco é acompanhado em tabelas próprias, ligadas
-- pelos códigos, sem chave estrangeira (o desktop grava 0 para "sem vínculo"; a API valida).
--
--   _financeiro
--   1. pagamento_convenio        convênio de pagamento a fornecedor de uma conta movimento: banco, código do
--                                convênio, último número sequencial de arquivo (NSA), liberação manual/automática,
--                                horário de corte, canal (Internet Banking/VAN), versões do layout, finalidade da TED
--   2. pagamento_convenio_tipo   tipos de pagamento (tip_rece) cujos títulos vão pela remessa desse convênio
--   3. pagamento_titulo          um por título: boleto (código de barras, linha digitável, valor, vencimento,
--                                beneficiário), forma usada, situação no banco (NE não enviado, RE em remessa,
--                                AG agendado, PG pago, ER recusado, CA cancelado) e marca de cancelamento
--   4. pagamento_remessa         arquivo de remessa (inclusão ou cancelamento): NSA, nome, situação, totais e conteúdo
--   5. pagamento_remessa_item    cada pagamento da remessa: título, forma, lote, "seu número", data e valor,
--                                ocorrências, autenticação e protocolo devolvidos pelo banco
--   6. pagamento_retorno         arquivo de retorno importado (hash único: o mesmo retorno nunca é processado 2 vezes)
--   7. feriado_bancario          feriados locais (os nacionais são calculados pela API)
--   _publico
--   8. fornecedor_dados_pagamento  tipo da chave PIX, tipo de conta e CPF/CNPJ do titular (banco, agência, conta e
--                                  chave continuam em cad_forn, que o desktop usa)
--   9. bancos.ISPB               código ISPB do banco (PIX por dados bancários); carga em script_bancos_ispb.sql
--
-- Impacto no SAX desktop: nenhum nestas tabelas (só do SAX Web); a coluna ISPB em bancos não muda o desktop.
-- As travas em ct_pagar (baixa de título agendado no banco) ficam em script_ct_pagar_gatilhos.sql, que deve rodar
-- depois deste. Reexecutável.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_financeiro`;

CREATE TABLE IF NOT EXISTS `pagamento_convenio` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `CONTA_ID` INT(10) NOT NULL COMMENT 'ct_mvto.CODIGO: conta de débito dos pagamentos',
  `BANCO` CHAR(3) NOT NULL DEFAULT '748' COMMENT 'Perfil do banco do arquivo (748 = Sicredi)',
  `CONVENIO` VARCHAR(20) NOT NULL DEFAULT '' COMMENT 'Código do convênio de pagamento a fornecedor no banco',
  `NSA` INT(11) NOT NULL DEFAULT 0 COMMENT 'Último número sequencial de arquivo usado',
  `LIBERACAO` CHAR(1) NOT NULL DEFAULT 'M' COMMENT 'M = o Financeiro libera o lote do dia; A = liberado ao gerar',
  `HORARIO_CORTE` TIME NOT NULL DEFAULT '14:00:00' COMMENT 'Título autorizado depois deste horário no dia do vencimento vai para o próximo dia útil',
  `CANAL` CHAR(3) NOT NULL DEFAULT 'IB' COMMENT 'IB = Internet Banking (upload manual); VAN = troca automática',
  `VERSAO_ARQUIVO` CHAR(3) NOT NULL DEFAULT '089' COMMENT 'Versão do layout no header de arquivo',
  `VERSAO_LOTE` CHAR(3) NOT NULL DEFAULT '045' COMMENT 'Versão do layout no header de lote',
  `FINALIDADE_TED` CHAR(5) NOT NULL DEFAULT '00005' COMMENT 'Finalidade da TED (00005 = pagamento de fornecedores)',
  `ATIVO` CHAR(1) NOT NULL DEFAULT 'S',
  `CRIADO_EM` DATETIME DEFAULT NULL,
  `CRIADO_POR` INT(10) NOT NULL DEFAULT 0,
  `ATUALIZADO_EM` DATETIME DEFAULT NULL,
  `ATUALIZADO_POR` INT(10) NOT NULL DEFAULT 0,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_PAGAMENTO_CONVENIO_CONTA` (`CONTA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: convênio de pagamento a fornecedor (CNAB 240) da conta movimento';

CREATE TABLE IF NOT EXISTS `pagamento_convenio_tipo` (
  `CONVENIO_ID` INT(11) NOT NULL COMMENT 'pagamento_convenio.ID',
  `TIPO_PAGAMENTO_ID` INT(10) NOT NULL COMMENT 'tip_rece.CODIGO',
  PRIMARY KEY (`CONVENIO_ID`, `TIPO_PAGAMENTO_ID`),
  UNIQUE KEY `UK_PAGAMENTO_CONVENIO_TIPO` (`TIPO_PAGAMENTO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: tipos de pagamento pagos pela remessa de cada convênio (um tipo, um convênio)';

CREATE TABLE IF NOT EXISTS `pagamento_titulo` (
  `PAGAR_ID` INT(10) NOT NULL COMMENT 'ct_pagar.CODIGO',
  `CODIGO_BARRAS` CHAR(44) NOT NULL DEFAULT '' COMMENT 'Código de barras do boleto (44 dígitos)',
  `LINHA_DIGITAVEL` VARCHAR(48) NOT NULL DEFAULT '' COMMENT 'Linha digitável como informada',
  `BOLETO_VALOR` DECIMAL(15,2) NOT NULL DEFAULT 0 COMMENT 'Valor nominal do boleto',
  `BOLETO_VENCIMENTO` DATE DEFAULT NULL,
  `BENEFICIARIO_DOC` VARCHAR(14) NOT NULL DEFAULT '' COMMENT 'CPF/CNPJ do beneficiário do boleto; vazio = o do fornecedor',
  `BENEFICIARIO_NOME` VARCHAR(100) NOT NULL DEFAULT '',
  `FORMA` VARCHAR(10) NOT NULL DEFAULT '' COMMENT 'Forma do último envio: BOLETO, PIX, TED, CREDITO',
  `SITUACAO` CHAR(2) NOT NULL DEFAULT 'NE' COMMENT 'NE não enviado, RE em remessa, AG agendado no banco, PG pago, ER recusado, CA cancelado',
  `MOTIVO` VARCHAR(255) NOT NULL DEFAULT '' COMMENT 'Mensagem do banco ou motivo da situação',
  `CANCELAR` CHAR(1) NOT NULL DEFAULT 'N' COMMENT 'S = título alterado depois do envio: entra na remessa de cancelamento',
  `ITEM_ID` INT(11) NOT NULL DEFAULT 0 COMMENT 'pagamento_remessa_item.ID do envio atual',
  `DATA_AGENDADA` DATE DEFAULT NULL,
  `ATUALIZADO_EM` DATETIME DEFAULT NULL,
  `ATUALIZADO_POR` INT(10) NOT NULL DEFAULT 0,
  PRIMARY KEY (`PAGAR_ID`),
  KEY `IX_PAGAMENTO_TITULO_SITUACAO` (`SITUACAO`),
  KEY `IX_PAGAMENTO_TITULO_CANCELAR` (`CANCELAR`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: boleto e situação no banco do título a pagar';

CREATE TABLE IF NOT EXISTS `pagamento_remessa` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `CONVENIO_ID` INT(11) NOT NULL,
  `NSA` INT(11) NOT NULL COMMENT 'Número sequencial do arquivo no convênio',
  `NOME_ARQUIVO` VARCHAR(20) NOT NULL DEFAULT '',
  `TIPO` CHAR(1) NOT NULL DEFAULT 'I' COMMENT 'I = inclusão; C = cancelamento',
  `SITUACAO` CHAR(1) NOT NULL DEFAULT 'G' COMMENT 'G gerada (aguarda liberação), L liberada, E enviada ao banco, R com retorno, D descartada',
  `QTD` INT(11) NOT NULL DEFAULT 0,
  `VALOR` DECIMAL(15,2) NOT NULL DEFAULT 0,
  `ARQUIVO` MEDIUMTEXT COMMENT 'Conteúdo do arquivo (ASCII, CRLF)',
  `HASH` CHAR(64) NOT NULL DEFAULT '' COMMENT 'SHA-256 do conteúdo',
  `GERADA_EM` DATETIME DEFAULT NULL,
  `GERADA_POR` INT(10) NOT NULL DEFAULT 0 COMMENT '0 = rotina automática',
  `LIBERADA_EM` DATETIME DEFAULT NULL,
  `LIBERADA_POR` INT(10) NOT NULL DEFAULT 0,
  `ENVIADA_EM` DATETIME DEFAULT NULL COMMENT 'Baixada para envio (Internet Banking) ou transmitida (VAN)',
  `ENVIADA_POR` INT(10) NOT NULL DEFAULT 0,
  `OBSERVACAO` VARCHAR(255) NOT NULL DEFAULT '',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_PAGAMENTO_REMESSA_NSA` (`CONVENIO_ID`, `NSA`),
  KEY `IX_PAGAMENTO_REMESSA_SITUACAO` (`SITUACAO`, `GERADA_EM`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: arquivos de remessa de pagamento (CNAB 240)';

CREATE TABLE IF NOT EXISTS `pagamento_remessa_item` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `REMESSA_ID` INT(11) NOT NULL,
  `PAGAR_ID` INT(10) NOT NULL COMMENT 'ct_pagar.CODIGO',
  `MOVIMENTO` CHAR(1) NOT NULL DEFAULT 'I' COMMENT 'I = inclusão; C = cancelamento',
  `FORMA` VARCHAR(10) NOT NULL DEFAULT '' COMMENT 'BOLETO, PIX, TED, CREDITO',
  `LOTE` INT(11) NOT NULL DEFAULT 0,
  `SEU_NUMERO` VARCHAR(20) NOT NULL DEFAULT '' COMMENT 'Identificação do pagamento no arquivo (volta no retorno)',
  `DATA_PAGAMENTO` DATE DEFAULT NULL,
  `VALOR` DECIMAL(15,2) NOT NULL DEFAULT 0,
  `FAVORECIDO` VARCHAR(100) NOT NULL DEFAULT '' COMMENT 'Retrato do favorecido enviado',
  `DADOS` TEXT COMMENT 'JSON com o que foi enviado (banco, agência, conta, chave, código de barras)',
  `SITUACAO` CHAR(2) NOT NULL DEFAULT 'EN' COMMENT 'EN enviado, AG agendado, PG pago, ER recusado, CA cancelado',
  `OCORRENCIAS` VARCHAR(10) NOT NULL DEFAULT '' COMMENT 'Códigos de ocorrência do retorno (até 5 de 2 posições)',
  `MENSAGEM` VARCHAR(255) NOT NULL DEFAULT '',
  `AUTENTICACAO` VARCHAR(64) NOT NULL DEFAULT '',
  `PROTOCOLO` VARCHAR(25) NOT NULL DEFAULT '',
  `DATA_REAL` DATE DEFAULT NULL,
  `VALOR_REAL` DECIMAL(15,2) NOT NULL DEFAULT 0,
  `RETORNO_ID` INT(11) NOT NULL DEFAULT 0 COMMENT 'pagamento_retorno.ID do último retorno que tratou o item',
  `ATUALIZADO_EM` DATETIME DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_PAGAMENTO_REMESSA_ITEM` (`REMESSA_ID`, `SEU_NUMERO`),
  KEY `IX_PAGAMENTO_REMESSA_ITEM_PAGAR` (`PAGAR_ID`),
  KEY `IX_PAGAMENTO_REMESSA_ITEM_SEU` (`SEU_NUMERO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: pagamentos de cada remessa e o que o banco devolveu';

CREATE TABLE IF NOT EXISTS `pagamento_retorno` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `CONVENIO_ID` INT(11) NOT NULL DEFAULT 0,
  `NOME_ARQUIVO` VARCHAR(100) NOT NULL DEFAULT '',
  `HASH` CHAR(64) NOT NULL COMMENT 'SHA-256 do conteúdo: o mesmo retorno não é processado duas vezes',
  `NSA` INT(11) NOT NULL DEFAULT 0,
  `DATA_GERACAO` DATE DEFAULT NULL,
  `QTD_ITENS` INT(11) NOT NULL DEFAULT 0,
  `RESUMO` TEXT COMMENT 'JSON: agendados, pagos, recusados, cancelados, não encontrados',
  `ARQUIVO` MEDIUMTEXT,
  `IMPORTADO_EM` DATETIME DEFAULT NULL,
  `IMPORTADO_POR` INT(10) NOT NULL DEFAULT 0,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_PAGAMENTO_RETORNO_HASH` (`HASH`),
  KEY `IX_PAGAMENTO_RETORNO_CONVENIO` (`CONVENIO_ID`, `IMPORTADO_EM`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: arquivos de retorno de pagamento importados';

CREATE TABLE IF NOT EXISTS `feriado_bancario` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `DATA` DATE NOT NULL,
  `DESCRICAO` VARCHAR(100) NOT NULL DEFAULT '',
  `FILIAL` INT(10) NOT NULL DEFAULT 0 COMMENT '0 = todas as empresas',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_FERIADO_BANCARIO` (`DATA`, `FILIAL`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: feriados bancários locais (os nacionais são calculados)';

USE `${DB_PREFIX}_publico`;

CREATE TABLE IF NOT EXISTS `fornecedor_dados_pagamento` (
  `FORNECEDOR_ID` INT(10) NOT NULL COMMENT 'cad_forn.CODIGO',
  `PIX_TIPO` VARCHAR(10) NOT NULL DEFAULT '' COMMENT 'Tipo da chave em cad_forn.CHAVE_PIX: TELEFONE, EMAIL, CPF_CNPJ, ALEATORIA',
  `TIPO_CONTA` CHAR(2) NOT NULL DEFAULT 'CC' COMMENT 'CC conta corrente, PG conta de pagamento, PP poupança',
  `DOCUMENTO_TITULAR` VARCHAR(14) NOT NULL DEFAULT '' COMMENT 'CPF/CNPJ do titular da conta quando não é o do fornecedor',
  `ATUALIZADO_EM` DATETIME DEFAULT NULL,
  `ATUALIZADO_POR` INT(10) NOT NULL DEFAULT 0,
  PRIMARY KEY (`FORNECEDOR_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: dados de pagamento do fornecedor que o cad_forn não tem';

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'bancos' AND COLUMN_NAME = 'ISPB');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`bancos` ADD COLUMN `ISPB` CHAR(8) NOT NULL DEFAULT '''' COMMENT ''Código ISPB do banco no Banco Central (PIX por dados bancários)''',
  'SELECT ''bancos.ISPB já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
