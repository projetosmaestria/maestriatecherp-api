-- ==============================================================================
-- Fila de impressão de etiquetas (impressora tipo "API" da célula de trabalho)
-- Tabelas: ${DB_PREFIX}_producao.celulas_trab (IMPRESSORA_TIPO) e ${DB_PREFIX}_producao.fila_impressao_etiqueta
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Motivo: a célula passa a aceitar, além de LOCAL e IP, o tipo API. Nele IMPRESSORA_ENDERECO guarda o NOME DO SERVIÇO
-- de impressão (letras, números, ponto, sublinhado e hífen, até 50 caracteres) e a etiqueta não é enviada na hora:
-- a API a coloca na fila (fila_impressao_etiqueta) e o agente de impressão (agente-impressao, no computador do
-- cliente) busca as pendentes do serviço a cada minuto, imprime na impressora local ou de rede dele e confirma.
-- Entrega com confirmação: STATUS P = pendente, E = entregue ao agente (aguarda confirmação), I = impresso,
-- X = erro. O que fica entregue sem confirmação por 5 minutos volta a pendente (até 5 tentativas).
-- COMANDOS guarda os bytes prontos (ZPL ou ESC/POS) montados pela API.
-- Pode rodar mais de uma vez: o enum só é alterado se ainda não tiver API e a tabela só é criada se não existir.
--
-- Impacto no desktop: o SAX desktop só lê e grava IMPRESSORA_TIPO em CadCelulaTrab.pas. ATUALIZE O DESKTOP ANTES de
-- usar o tipo API: a versão antiga, ao salvar uma célula, grava qualquer tipo diferente de LOCAL como IP.
-- A tabela da fila é só da web/agente (o desktop não a conhece).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_producao`;

SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_producao' AND TABLE_NAME = 'celulas_trab' AND COLUMN_NAME = 'IMPRESSORA_TIPO')
    AND NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_producao' AND TABLE_NAME = 'celulas_trab' AND COLUMN_NAME = 'IMPRESSORA_TIPO' AND COLUMN_TYPE LIKE '%''API''%'),
    'ALTER TABLE `${DB_PREFIX}_producao`.`celulas_trab` MODIFY COLUMN `IMPRESSORA_TIPO` ENUM(''LOCAL'',''IP'',''API'') NULL',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

CREATE TABLE IF NOT EXISTS `fila_impressao_etiqueta` (
  `ID` BIGINT(20) NOT NULL AUTO_INCREMENT,
  `SERVICO` VARCHAR(100) NOT NULL COMMENT 'Nome do serviço de impressão (celulas_trab.IMPRESSORA_ENDERECO com tipo API)',
  `CELULA_ID` INT(10) NOT NULL DEFAULT 0 COMMENT 'Célula de trabalho do usuário (celulas_trab.CODIGO)',
  `USUARIO_ID` INT(10) NOT NULL DEFAULT 0 COMMENT 'Quem pediu a impressão (publico.cad_vend.CODIGO)',
  `LINGUAGEM` VARCHAR(10) NOT NULL DEFAULT 'ZPL' COMMENT 'ZPL ou ESCPOS',
  `COD_BARRAS` VARCHAR(60) NOT NULL DEFAULT '',
  `PRODUTO` VARCHAR(200) NOT NULL DEFAULT '',
  `PRODUCAO` VARCHAR(60) NOT NULL DEFAULT '',
  `CLIENTE` VARCHAR(200) NOT NULL DEFAULT '',
  `OPERACAO` VARCHAR(80) NOT NULL DEFAULT '',
  `COPIAS` INT(10) NOT NULL DEFAULT 1,
  `COMANDOS` MEDIUMBLOB NOT NULL COMMENT 'Bytes prontos para a impressora (ZPL ou ESC/POS)',
  `STATUS` CHAR(1) NOT NULL DEFAULT 'P' COMMENT 'P pendente, E entregue ao agente, I impresso, X erro',
  `TENTATIVAS` INT(10) NOT NULL DEFAULT 0,
  `LOTE` VARCHAR(40) DEFAULT NULL COMMENT 'Identificador da entrega ao agente',
  `DATA_CRIACAO` DATETIME NOT NULL,
  `DATA_ENTREGA` DATETIME DEFAULT NULL,
  `DATA_CONFIRMACAO` DATETIME DEFAULT NULL,
  `ERRO` VARCHAR(500) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_FILA_ETIQ_SERVICO` (`SERVICO`, `STATUS`, `ID`),
  KEY `IDX_FILA_ETIQ_LOTE` (`LOTE`),
  KEY `IDX_FILA_ETIQ_DATA` (`DATA_CRIACAO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Fila de etiquetas para o agente de impressão (impressora tipo API)';
