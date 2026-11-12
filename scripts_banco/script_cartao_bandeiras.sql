-- ==============================================================================
-- Financeiro > Cadastros > Redes e bandeiras de cartão: tabelas e índice do vínculo
-- Tabelas: ${DB_PREFIX}_financeiro.ct_cartao_rede, ct_cartao_bandeira e ct_cartao (BANDEIRA_ID)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Motivo: a tela Redes e Bandeiras (desktop: FINANCEIRO/forms_cadastro/uFrmCadastroBandeiraCartao.pas, de
-- 10/2026, e SAX Web) usa as tabelas ct_cartao_rede e ct_cartao_bandeira, que só existem nas bases em que o
-- script do desktop (CARTAO_BANDEIRA_ID_13_10_2026.SQL, fora do repositório) já rodou. Este script cria as duas
-- tabelas com a MESMA estrutura do desktop (conferida com SHOW CREATE TABLE na base de testes), acrescenta
-- ct_cartao.BANDEIRA_ID quando falta e cria o índice dessa coluna, usada na conferência da exclusão da
-- bandeira e na escolha do cartão pela bandeira (link de pagamento, XKEY PDV).
-- Pode rodar mais de uma vez: cada passo só é feito se ainda não existir. Não grava dados (redes e bandeiras
-- são cadastradas pelo usuário).
--
-- Impacto no desktop: nenhum na lógica. A versão do desktop com a tela passa a funcionar nessa base (antes
-- dava erro de tabela inexistente); versões antigas ignoram as tabelas novas. Não há chave estrangeira:
-- REDE_ID = 0 é a bandeira "sem rede" e BANDEIRA_ID = 0 é o cartão sem bandeira.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_financeiro`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_financeiro`.`ct_cartao_rede` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `NOME` varchar(30) NOT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_NOME` (`NOME`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Redes (adquirentes) de cartao';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_financeiro`.`ct_cartao_bandeira` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `REDE_ID` int(10) NOT NULL,
  `TIPO` char(2) NOT NULL COMMENT '01=Debito 02=Credito 03=Voucher 06=PIX/QR Code',
  `NOME` varchar(40) NOT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_REDE_TIPO_NOME` (`REDE_ID`,`TIPO`,`NOME`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Bandeiras de cartao por rede e tipo';

-- Bandeira do cartão da conta movimento (0 = sem bandeira), só se a coluna ainda não existir
SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'ct_cartao')
    AND NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'ct_cartao' AND COLUMN_NAME = 'BANDEIRA_ID'),
    'ALTER TABLE `${DB_PREFIX}_financeiro`.`ct_cartao` ADD COLUMN `BANDEIRA_ID` int(10) NOT NULL DEFAULT 0',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Índice do vínculo (exclusão da bandeira e join da escolha do cartão), só se ainda não houver índice na coluna
SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'ct_cartao' AND COLUMN_NAME = 'BANDEIRA_ID')
    AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'ct_cartao' AND COLUMN_NAME = 'BANDEIRA_ID' AND SEQ_IN_INDEX = 1),
    'ALTER TABLE `${DB_PREFIX}_financeiro`.`ct_cartao` ADD INDEX `IDX_CT_CARTAO_BANDEIRA` (`BANDEIRA_ID`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
