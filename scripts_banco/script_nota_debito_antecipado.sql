-- ==============================================================================
-- Nota de débito de pagamento antecipado (Reforma Tributária 2027; chamado 52508, AUCTI PVC)
-- Tabelas: financeiro.cred_clie, principal.transacoes, principal.empresa_parametros,
--          principal.nota_debito_antecipacao (nova), principal.permissoes_item / permissoes_funcoes
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- A partir de 2027, todo recebimento antecipado de cliente (pagamento de venda ainda não entregue) exige uma NF-e de
-- nota de débito (finalidade 6, tipo 06 = pagamento antecipado), emitida até 5 dias depois do recebimento e no máximo
-- até o dia 3 do mês seguinte; fica dispensada quando a NF-e de venda sai em até 5 dias do recebimento. O SAX Web
-- registra cada antecipação ligada a um pedido de venda (services/vendas/nota_debito_antecipacao/) e controla a emissão.
--
--   1. financeiro.cred_clie.ORCAMENTO_ID          pedido do lançamento de crédito (mesma definição do módulo Food)
--   2. principal.transacoes.TIPO_NOTA_DEBITO      marca a transação da NF-e de nota de débito (finNFe 6)
--   3. principal.empresa_parametros               nota_debito_inicio, nota_debito_transacao, nota_debito_serie
--   4. principal.nota_debito_antecipacao          uma linha por antecipação (crédito do cliente) que exige a nota
--   5. Permissão 1053 - Notas de débito de antecipações (Venda e Faturamento > Faturamento, ao lado da 033)
--
-- Impacto no SAX desktop: nenhum. As colunas novas aceitam nulo ou têm padrão (o desktop não as lê nem grava);
-- transacoes.TIPO (enum gravado pelo desktop) não muda. A permissão 1053 precisa entrar no PERMISSOES.xml e no
-- VENDAS-TREEVIEW.TRV do desktop, senão some do catálogo quando o desktop regerar as tabelas de permissão.
-- Rodar depois do script_motoristas_caixas_permissoes.sql (ITEM_CODIGO com 4 caracteres) e do
-- script_separacao_caixa_parametros.sql (cria empresa_parametros). Reexecutável.
-- ==============================================================================

SET NAMES utf8;

-- 1. Pedido no lançamento de crédito do cliente -------------------------------------------------------------------
USE `${DB_PREFIX}_financeiro`;

SET @sql = IF(EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'cred_clie' AND COLUMN_NAME = 'ORCAMENTO_ID'), 'DO 0',
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`cred_clie` ADD COLUMN `ORCAMENTO_ID` int(10) NOT NULL DEFAULT 0 COMMENT ''Pedido (cad_orca.CODIGO) a que o lancamento se refere, ex.: credito do pagamento parcial de uma comanda do Food; 0 = sem pedido''');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @sql = IF(EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'cred_clie' AND INDEX_NAME = 'IDX_CRED_CLIE_ORCAMENTO'), 'DO 0',
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`cred_clie` ADD INDEX `IDX_CRED_CLIE_ORCAMENTO` (`ORCAMENTO_ID`)');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. Transação da nota de débito ----------------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;

SET @sql = IF(EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'transacoes' AND COLUMN_NAME = 'TIPO_NOTA_DEBITO'), 'DO 0',
  'ALTER TABLE `${DB_PREFIX}_principal`.`transacoes` ADD COLUMN `TIPO_NOTA_DEBITO` enum(''PAGAMENTO_ANTECIPADO'') NULL DEFAULT NULL COMMENT ''NF-e de nota de debito (finalidade 6): PAGAMENTO_ANTECIPADO = tpNFDebito 06; NULL = nota comum. So o SAX Web grava''');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 3. Parâmetros da empresa (empresa_parametros, tabela só do SAX Web) ------------------------------------------------
SET @sql = IF(EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'nota_debito_inicio'), 'DO 0',
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `nota_debito_inicio` DATE NULL DEFAULT NULL COMMENT ''Nota de debito: antecipacoes recebidas a partir desta data exigem pedido e geram a pendencia da nota (vazio = 2027-01-01)''');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @sql = IF(EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'nota_debito_transacao'), 'DO 0',
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `nota_debito_transacao` INT(10) NULL DEFAULT NULL COMMENT ''Nota de debito: transacao (transacoes.CODIGO da empresa) com TIPO_NOTA_DEBITO = PAGAMENTO_ANTECIPADO''');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @sql = IF(EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'nota_debito_serie'), 'DO 0',
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `nota_debito_serie` INT(10) NULL DEFAULT NULL COMMENT ''Nota de debito: serie (series.CODIGO, modelo 55 da empresa) da NF-e''');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 4. Antecipações que exigem a nota de débito ----------------------------------------------------------------------
-- Sem chave estrangeira: cad_orca, cad_nf, cred_clie e ct_receb são do desktop (que grava 0 para "sem vínculo").
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`nota_debito_antecipacao` (
  `ID` int(10) unsigned NOT NULL AUTO_INCREMENT,
  `FILIAL` int(10) NOT NULL COMMENT 'Empresa do recebimento (empresas.FILIAL)',
  `CLIENTE` int(10) NOT NULL COMMENT 'Cliente (cad_clie.CODIGO)',
  `ORCAMENTO_ID` int(10) NOT NULL COMMENT 'Pedido de venda (cad_orca.CODIGO) da antecipacao',
  `CRED_CLIE_ID` int(10) NOT NULL COMMENT 'Lancamento de credito do cliente (financeiro.cred_clie.CODIGO) gerado pela antecipacao',
  `CT_RECEB_ID` int(10) NULL DEFAULT NULL COMMENT 'Titulo a receber baixado como antecipado (financeiro.ct_receb.CODIGO); NULL no credito manual',
  `DATA_RECEBIMENTO` date NOT NULL COMMENT 'Data do recebimento antecipado',
  `VALOR` decimal(15,2) NOT NULL COMMENT 'Valor recebido antecipadamente',
  `VALOR_DISPENSADO` decimal(15,2) NOT NULL DEFAULT 0.00 COMMENT 'Parte do recebido faturada em ate 5 dias (dispensada); a nota de debito sai sobre VALOR - VALOR_DISPENSADO',
  `PRAZO_EMISSAO` date NOT NULL COMMENT 'Ultimo dia para emitir: o menor entre o recebimento + 5 dias e o dia 3 do mes seguinte',
  `SITUACAO` enum('PENDENTE','EMITIDA','DISPENSADA','CANCELADA') NOT NULL DEFAULT 'PENDENTE' COMMENT 'PENDENTE = falta emitir; EMITIDA = nota de debito gravada; DISPENSADA = venda faturada em ate 5 dias ou dispensa manual; CANCELADA = recebimento estornado ou cancelamento manual',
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

-- Bases que já têm a tabela (criada antes da dispensa parcial, 20/12/2026)
SET @sql = IF(EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'nota_debito_antecipacao' AND COLUMN_NAME = 'VALOR_DISPENSADO'), 'DO 0',
  'ALTER TABLE `${DB_PREFIX}_principal`.`nota_debito_antecipacao` ADD COLUMN `VALOR_DISPENSADO` decimal(15,2) NOT NULL DEFAULT 0.00 COMMENT ''Parte do recebido faturada em ate 5 dias (dispensada); a nota de debito sai sobre VALOR - VALOR_DISPENSADO'' AFTER `VALOR`');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
UPDATE `${DB_PREFIX}_principal`.`nota_debito_antecipacao` SET VALOR_DISPENSADO = VALOR WHERE SITUACAO = 'DISPENSADA' AND IFNULL(NOTA_VENDA_ID, 0) > 0 AND VALOR_DISPENSADO = 0;

-- 5. Permissão 1053 - Notas de débito de antecipações ---------------------------------------------------------------
-- Item da árvore ao lado do "033 - Gerenciador de faturamentos" (Venda e Faturamento > Faturamento), com o mesmo recuo.
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1053 - Notas de débito de antecipações'), '1053', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '033' AND i.modulo_id = 1
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1053')
 LIMIT 1;

-- Funções concedíveis (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web, não vêm do arquivo do desktop)
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1053', 'Notas de débito de antecipações', 'Consultar', '01', '1053.01', NULL),
  (0, '1053', 'Notas de débito de antecipações', 'Emitir nota de débito', '02', '1053.02', NULL),
  (0, '1053', 'Notas de débito de antecipações', 'Dispensar e cancelar', '03', '1053.03', NULL),
  (0, '1053', 'Notas de débito de antecipações', 'Relatórios', '04', '1053.04', NULL);
