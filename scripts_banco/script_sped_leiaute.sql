-- ==============================================================================
-- SPED Fiscal (EFD ICMS/IPI): leiaute por versão para o motor da API (etapa 2, parte 2a; 12/12/2026)
-- Sem chamado: Refatoração: migração do Gerar SPED Fiscal para o SAX Web
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- ARQUIVO GERADO por scripts/sped_leiaute_sql.js a partir de services/sped_fiscal/leiaute/registros.json:
-- não edite à mão (altere o JSON e rode o gerador).
--
--   sped_leiaute_versao (principal, nova)  código da versão do leiaute (campo COD_VER do 0000) e vigência; o motor
--                                          escolhe a versão pela data inicial do período
--   sped_leiaute (principal, nova)         um registro por campo de cada registro do arquivo: bloco, nível, registro
--                                          pai, ordem, campo, tipo (C/N), tamanho (fixo ou máximo), decimais,
--                                          obrigatoriedade (O, OC, N; nas entradas e nas saídas quando o Guia separa)
--                                          e as versões em que vale (inicial e final, final nula = em vigor)
--
-- Fontes: Guia Prático da EFD ICMS/IPI 3.2.4 (30/07/2026), NT 2026.001 v1.0 (leiaute 021) e ACBrSPEDFiscal (SVN trunk2, rev. 49725) para a ordem dos campos.
-- Carga: 110 registros e 820 campos (blocos 0, B, C, D, E, G, H, 1 e 9; o K com os
-- saldos de estoque e a produção, o 1 com o 1100, o 1105 e o 1400). Os campos que só existem a partir do 021 levam COD_VER_INI 021.
--
-- Impacto no SAX desktop: nenhum (tabelas novas, lidas só pela API). Reexecutável: as versões são atualizadas e os
-- campos dos registros deste script são apagados e gravados de novo (registros de outros scripts não mudam).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`sped_leiaute_versao` (
  `COD_VER` CHAR(3) NOT NULL COMMENT 'Codigo da versao do leiaute (campo COD_VER do registro 0000)',
  `DT_INI` DATE NOT NULL COMMENT 'Inicio da vigencia (data inicial do periodo da escrituracao)',
  `DT_FIN` DATE DEFAULT NULL COMMENT 'Fim da vigencia; nulo = em vigor',
  `DESCRICAO` VARCHAR(255) DEFAULT NULL COMMENT 'Ato que instituiu a versao',
  PRIMARY KEY (`COD_VER`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SPED Fiscal: versoes do leiaute e vigencia';

INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute_versao` (`COD_VER`, `DT_INI`, `DT_FIN`, `DESCRICAO`)
VALUES ('020', '2026-01-01', '2026-12-31', 'Ato COTEPE/ICMS 44/2018 e alterações (leiaute 2026)')
ON DUPLICATE KEY UPDATE `DT_INI` = VALUES(`DT_INI`), `DT_FIN` = VALUES(`DT_FIN`), `DESCRICAO` = VALUES(`DESCRICAO`);
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute_versao` (`COD_VER`, `DT_INI`, `DT_FIN`, `DESCRICAO`)
VALUES ('021', '2027-01-01', NULL, 'Ato COTEPE/ICMS 69/2026, NT 2026.001 (leiaute 2027)')
ON DUPLICATE KEY UPDATE `DT_INI` = VALUES(`DT_INI`), `DT_FIN` = VALUES(`DT_FIN`), `DESCRICAO` = VALUES(`DESCRICAO`);

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`sped_leiaute` (
  `ID` INT(10) NOT NULL AUTO_INCREMENT,
  `REG` CHAR(4) NOT NULL COMMENT 'Registro (ex.: 0150)',
  `BLOCO` CHAR(1) NOT NULL COMMENT 'Bloco do registro (0, B, C, D, E, G, H, K, 1, 9)',
  `NIVEL` TINYINT(1) NOT NULL COMMENT 'Nivel hierarquico do registro',
  `REG_PAI` CHAR(4) DEFAULT NULL COMMENT 'Registro pai (nivel imediatamente acima)',
  `ORDEM_REG` SMALLINT(5) NOT NULL COMMENT 'Ordem do registro no arquivo',
  `REG_DESCRICAO` VARCHAR(255) DEFAULT NULL COMMENT 'Nome do registro no Guia Pratico',
  `CAMPO_NUM` TINYINT(3) NOT NULL COMMENT 'Ordem do campo no registro (01 = REG)',
  `CAMPO` VARCHAR(40) NOT NULL COMMENT 'Nome do campo (sem acentos; nomes repetidos no Guia recebem sufixo)',
  `DESCRICAO` VARCHAR(255) DEFAULT NULL COMMENT 'Descricao do campo no Guia Pratico',
  `TIPO` CHAR(1) NOT NULL COMMENT 'C alfanumerico, N numerico',
  `TAMANHO` SMALLINT(5) DEFAULT NULL COMMENT 'Tamanho maximo (ou exato se TAMANHO_FIXO = S); nulo = sem limite (C: 255)',
  `TAMANHO_FIXO` CHAR(1) NOT NULL DEFAULT 'N' COMMENT 'S = o campo tem exatamente TAMANHO caracteres (asterisco no Guia)',
  `DECIMAIS` TINYINT(2) DEFAULT NULL COMMENT 'Casas decimais (numerico); nulo = inteiro',
  `OBRIGATORIO` VARCHAR(2) NOT NULL COMMENT 'O obrigatorio, OC se houver informacao, N nao informar (nas entradas, quando o Guia separa)',
  `OBRIGATORIO_SAIDA` VARCHAR(2) DEFAULT NULL COMMENT 'Obrigatoriedade nas saidas, quando o Guia separa entradas e saidas',
  `COD_VER_INI` CHAR(3) NOT NULL COMMENT 'Primeira versao do leiaute em que o campo existe',
  `COD_VER_FIM` CHAR(3) DEFAULT NULL COMMENT 'Ultima versao em que o campo existe; nulo = em vigor',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_SPED_LEIAUTE` (`REG`, `CAMPO_NUM`, `COD_VER_INI`),
  KEY `IX_SPED_LEIAUTE_VERSAO` (`COD_VER_INI`, `COD_VER_FIM`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SPED Fiscal: campos de cada registro por versao do leiaute';

DELETE FROM `${DB_PREFIX}_principal`.`sped_leiaute` WHERE `REG` IN ('0000', '0001', '0002', '0005', '0100', '0150', '0175', '0190', '0200', '0205', '0220', '0300', '0305', '0400', '0450', '0460', '0500', '0600', '0990', 'B001', 'B990', 'C001', 'C100', 'C101', 'C110', 'C112', 'C113', 'C120', 'C170', 'C176', 'C190', 'C191', 'C195', 'C197', 'C500', 'C590', 'C591', 'C990', 'D001', 'D100', 'D190', 'D500', 'D590', 'D990', 'E001', 'E100', 'E110', 'E111', 'E112', 'E113', 'E115', 'E116', 'E200', 'E210', 'E220', 'E230', 'E240', 'E250', 'E300', 'E310', 'E311', 'E312', 'E313', 'E316', 'E500', 'E510', 'E520', 'E990', 'G001', 'G110', 'G125', 'G126', 'G130', 'G140', 'G990', 'H001', 'H005', 'H010', 'H020', 'H030', 'H990', 'K001', 'K010', 'K100', 'K200', 'K220', 'K230', 'K235', 'K280', 'K990', '1001', '1010', '1100', '1105', '1400', '1700', '1710', '1900', '1910', '1920', '1921', '1922', '1923', '1925', '1926', '1990', '9001', '9900', '9990', '9999');

-- 0000 ABERTURA DO ARQUIVO DIGITAL E IDENTIFICAÇÃO DA ENTIDADE
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('0000', '0', 0, NULL, 1, 'ABERTURA DO ARQUIVO DIGITAL E IDENTIFICAÇÃO DA ENTIDADE', 1, 'REG', 'Texto fixo contendo “0000”.', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('0000', '0', 0, NULL, 1, 'ABERTURA DO ARQUIVO DIGITAL E IDENTIFICAÇÃO DA ENTIDADE', 2, 'COD_VER', 'Código da versão do leiaute conforme a tabela indicada no', 'N', 3, 'S', NULL, 'O', NULL, '020', NULL),
('0000', '0', 0, NULL, 1, 'ABERTURA DO ARQUIVO DIGITAL E IDENTIFICAÇÃO DA ENTIDADE', 3, 'COD_FIN', 'Código da finalidade do arquivo', 'N', 1, 'N', NULL, 'O', NULL, '020', NULL),
('0000', '0', 0, NULL, 1, 'ABERTURA DO ARQUIVO DIGITAL E IDENTIFICAÇÃO DA ENTIDADE', 4, 'DT_INI', 'Data inicial das informações contidas no arquivo.', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL),
('0000', '0', 0, NULL, 1, 'ABERTURA DO ARQUIVO DIGITAL E IDENTIFICAÇÃO DA ENTIDADE', 5, 'DT_FIN', 'Data final das informações contidas no arquivo.', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL),
('0000', '0', 0, NULL, 1, 'ABERTURA DO ARQUIVO DIGITAL E IDENTIFICAÇÃO DA ENTIDADE', 6, 'NOME', 'Nome empresarial da entidade.', 'C', 100, 'N', NULL, 'O', NULL, '020', NULL),
('0000', '0', 0, NULL, 1, 'ABERTURA DO ARQUIVO DIGITAL E IDENTIFICAÇÃO DA ENTIDADE', 7, 'CNPJ', 'Número de inscrição da entidade no CNPJ.', 'C', 14, 'S', NULL, 'OC', NULL, '020', NULL),
('0000', '0', 0, NULL, 1, 'ABERTURA DO ARQUIVO DIGITAL E IDENTIFICAÇÃO DA ENTIDADE', 8, 'CPF', '', 'N', 11, 'S', NULL, 'OC', NULL, '020', NULL),
('0000', '0', 0, NULL, 1, 'ABERTURA DO ARQUIVO DIGITAL E IDENTIFICAÇÃO DA ENTIDADE', 9, 'UF', 'Sigla da unidade da federação da entidade.', 'C', 2, 'S', NULL, 'O', NULL, '020', NULL),
('0000', '0', 0, NULL, 1, 'ABERTURA DO ARQUIVO DIGITAL E IDENTIFICAÇÃO DA ENTIDADE', 10, 'IE', 'Inscrição Estadual da entidade.', 'C', 14, 'N', NULL, 'O', NULL, '020', NULL),
('0000', '0', 0, NULL, 1, 'ABERTURA DO ARQUIVO DIGITAL E IDENTIFICAÇÃO DA ENTIDADE', 11, 'COD_MUN', 'Código do município do', 'N', 7, 'S', NULL, 'O', NULL, '020', NULL),
('0000', '0', 0, NULL, 1, 'ABERTURA DO ARQUIVO DIGITAL E IDENTIFICAÇÃO DA ENTIDADE', 12, 'IM', 'Inscrição Municipal da entidade.', 'C', NULL, 'N', NULL, 'OC', NULL, '020', NULL),
('0000', '0', 0, NULL, 1, 'ABERTURA DO ARQUIVO DIGITAL E IDENTIFICAÇÃO DA ENTIDADE', 13, 'SUFRAMA', 'Inscrição da entidade na SUFRAMA', 'C', 9, 'S', NULL, 'OC', NULL, '020', NULL),
('0000', '0', 0, NULL, 1, 'ABERTURA DO ARQUIVO DIGITAL E IDENTIFICAÇÃO DA ENTIDADE', 14, 'IND_PERFIL', 'Perfil de apresentação do arquivo fiscal;', 'C', 1, 'N', NULL, 'O', NULL, '020', NULL),
('0000', '0', 0, NULL, 1, 'ABERTURA DO ARQUIVO DIGITAL E IDENTIFICAÇÃO DA ENTIDADE', 15, 'IND_ATIV', 'Indicador de tipo de atividade', 'N', 1, 'N', NULL, 'O', NULL, '020', NULL);
-- 0001 ABERTURA DO BLOCO 0
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('0001', '0', 1, '0000', 2, 'ABERTURA DO BLOCO 0', 1, 'REG', 'Texto fixo contendo “0001”.', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('0001', '0', 1, '0000', 2, 'ABERTURA DO BLOCO 0', 2, 'IND_MOV', 'Indicador de movimento', 'N', 1, 'N', NULL, 'O', NULL, '020', NULL);
-- 0002 CLASSIFICAÇÃO DO ESTABELECIMENTO INDUSTRIAL OU EQUIPARADO A INDUSTRIAL
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('0002', '0', 2, '0001', 3, 'CLASSIFICAÇÃO DO ESTABELECIMENTO INDUSTRIAL OU EQUIPARADO A INDUSTRIAL', 1, 'REG', 'Texto fixo contendo “0002”.', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('0002', '0', 2, '0001', 3, 'CLASSIFICAÇÃO DO ESTABELECIMENTO INDUSTRIAL OU EQUIPARADO A INDUSTRIAL', 2, 'CLAS_ESTAB_IND', 'Informar a classificação do estabelecimento conforme', 'N', 2, 'N', NULL, 'O', NULL, '020', NULL);
-- 0005 DADOS COMPLEMENTARES DA ENTIDADE
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('0005', '0', 2, '0001', 4, 'DADOS COMPLEMENTARES DA ENTIDADE', 1, 'REG', 'Texto fixo contendo “0005”', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('0005', '0', 2, '0001', 4, 'DADOS COMPLEMENTARES DA ENTIDADE', 2, 'FANTASIA', 'Nome de fantasia associado ao nome empresarial.', 'C', 60, 'N', NULL, 'O', NULL, '020', NULL),
('0005', '0', 2, '0001', 4, 'DADOS COMPLEMENTARES DA ENTIDADE', 3, 'CEP', 'Código de Endereçamento Postal.', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL),
('0005', '0', 2, '0001', 4, 'DADOS COMPLEMENTARES DA ENTIDADE', 4, 'END', 'Logradouro e endereço do imóvel.', 'C', 60, 'N', NULL, 'O', NULL, '020', NULL),
('0005', '0', 2, '0001', 4, 'DADOS COMPLEMENTARES DA ENTIDADE', 5, 'NUM', 'Número do imóvel.', 'C', 10, 'N', NULL, 'OC', NULL, '020', NULL),
('0005', '0', 2, '0001', 4, 'DADOS COMPLEMENTARES DA ENTIDADE', 6, 'COMPL', 'Dados complementares do endereço.', 'C', 60, 'N', NULL, 'OC', NULL, '020', NULL),
('0005', '0', 2, '0001', 4, 'DADOS COMPLEMENTARES DA ENTIDADE', 7, 'BAIRRO', 'Bairro em que o imóvel está situado.', 'C', 60, 'N', NULL, 'O', NULL, '020', NULL),
('0005', '0', 2, '0001', 4, 'DADOS COMPLEMENTARES DA ENTIDADE', 8, 'FONE', 'Número do telefone (DDD+FONE).', 'C', 11, 'N', NULL, 'OC', NULL, '020', NULL),
('0005', '0', 2, '0001', 4, 'DADOS COMPLEMENTARES DA ENTIDADE', 9, 'FAX', 'Número do fax.', 'C', 11, 'N', NULL, 'OC', NULL, '020', NULL),
('0005', '0', 2, '0001', 4, 'DADOS COMPLEMENTARES DA ENTIDADE', 10, 'EMAIL', 'Endereço do correio eletrônico.', 'C', NULL, 'N', NULL, 'OC', NULL, '020', NULL);
-- 0100 DADOS DO CONTABILISTA
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('0100', '0', 2, '0001', 5, 'DADOS DO CONTABILISTA', 1, 'REG', 'Texto fixo contendo “0100”.', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('0100', '0', 2, '0001', 5, 'DADOS DO CONTABILISTA', 2, 'NOME', 'Nome do contabilista.', 'C', 100, 'N', NULL, 'O', NULL, '020', NULL),
('0100', '0', 2, '0001', 5, 'DADOS DO CONTABILISTA', 3, 'CPF', 'Número de inscrição do contabilista no CPF.', 'N', 11, 'S', NULL, 'O', NULL, '020', NULL),
('0100', '0', 2, '0001', 5, 'DADOS DO CONTABILISTA', 4, 'CRC', 'Número de inscrição do contabilista no Conselho Regional de', 'C', 15, 'N', NULL, 'O', NULL, '020', NULL),
('0100', '0', 2, '0001', 5, 'DADOS DO CONTABILISTA', 5, 'CNPJ', 'Número de inscrição do escritório de contabilidade no CNPJ, se', 'C', 14, 'S', NULL, 'OC', NULL, '020', NULL),
('0100', '0', 2, '0001', 5, 'DADOS DO CONTABILISTA', 6, 'CEP', 'Código de Endereçamento Postal.', 'N', 8, 'S', NULL, 'OC', NULL, '020', NULL),
('0100', '0', 2, '0001', 5, 'DADOS DO CONTABILISTA', 7, 'END', 'Logradouro e endereço do imóvel.', 'C', 60, 'N', NULL, 'OC', NULL, '020', NULL),
('0100', '0', 2, '0001', 5, 'DADOS DO CONTABILISTA', 8, 'NUM', 'Número do imóvel.', 'C', 10, 'N', NULL, 'OC', NULL, '020', NULL),
('0100', '0', 2, '0001', 5, 'DADOS DO CONTABILISTA', 9, 'COMPL', 'Dados complementares do endereço.', 'C', 60, 'N', NULL, 'OC', NULL, '020', NULL),
('0100', '0', 2, '0001', 5, 'DADOS DO CONTABILISTA', 10, 'BAIRRO', 'Bairro em que o imóvel está situado.', 'C', 60, 'N', NULL, 'OC', NULL, '020', NULL),
('0100', '0', 2, '0001', 5, 'DADOS DO CONTABILISTA', 11, 'FONE', 'Número do telefone (DDD+FONE).', 'C', 11, 'N', NULL, 'OC', NULL, '020', NULL),
('0100', '0', 2, '0001', 5, 'DADOS DO CONTABILISTA', 12, 'FAX', 'Número do fax.', 'C', 11, 'N', NULL, 'OC', NULL, '020', NULL),
('0100', '0', 2, '0001', 5, 'DADOS DO CONTABILISTA', 13, 'EMAIL', 'Endereço do correio eletrônico.', 'C', NULL, 'N', NULL, 'O', NULL, '020', NULL),
('0100', '0', 2, '0001', 5, 'DADOS DO CONTABILISTA', 14, 'COD_MUN', 'Código do município, conforme tabela IBGE.', 'N', 7, 'S', NULL, 'O', NULL, '020', NULL);
-- 0150 TABELA DE CADASTRO DO PARTICIPANTE
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('0150', '0', 2, '0001', 6, 'TABELA DE CADASTRO DO PARTICIPANTE', 1, 'REG', 'Texto fixo contendo “0150”.', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('0150', '0', 2, '0001', 6, 'TABELA DE CADASTRO DO PARTICIPANTE', 2, 'COD_PART', 'Código de identificação do participante no arquivo.', 'C', 60, 'N', NULL, 'O', NULL, '020', NULL),
('0150', '0', 2, '0001', 6, 'TABELA DE CADASTRO DO PARTICIPANTE', 3, 'NOME', 'Nome pessoal ou empresarial do participante.', 'C', 100, 'N', NULL, 'O', NULL, '020', NULL),
('0150', '0', 2, '0001', 6, 'TABELA DE CADASTRO DO PARTICIPANTE', 4, 'COD_PAIS', 'Código do país do participante, conforme a tabela', 'N', 5, 'N', NULL, 'O', NULL, '020', NULL),
('0150', '0', 2, '0001', 6, 'TABELA DE CADASTRO DO PARTICIPANTE', 5, 'CNPJ', 'CNPJ do participante.', 'C', 14, 'S', NULL, 'OC', NULL, '020', NULL),
('0150', '0', 2, '0001', 6, 'TABELA DE CADASTRO DO PARTICIPANTE', 6, 'CPF', 'CPF do participante.', 'N', 11, 'S', NULL, 'OC', NULL, '020', NULL),
('0150', '0', 2, '0001', 6, 'TABELA DE CADASTRO DO PARTICIPANTE', 7, 'IE', 'Inscrição Estadual do participante.', 'C', 14, 'N', NULL, 'OC', NULL, '020', NULL),
('0150', '0', 2, '0001', 6, 'TABELA DE CADASTRO DO PARTICIPANTE', 8, 'COD_MUN', 'Código do município, conforme a tabela IBGE', 'N', 7, 'S', NULL, 'OC', NULL, '020', NULL),
('0150', '0', 2, '0001', 6, 'TABELA DE CADASTRO DO PARTICIPANTE', 9, 'SUFRAMA', 'Número de inscrição do participante na SUFRAMA.', 'C', 9, 'S', NULL, 'OC', NULL, '020', NULL),
('0150', '0', 2, '0001', 6, 'TABELA DE CADASTRO DO PARTICIPANTE', 10, 'END', 'Logradouro e endereço do imóvel', 'C', 60, 'N', NULL, 'O', NULL, '020', NULL),
('0150', '0', 2, '0001', 6, 'TABELA DE CADASTRO DO PARTICIPANTE', 11, 'NUM', 'Número do imóvel', 'C', 10, 'N', NULL, 'OC', NULL, '020', NULL),
('0150', '0', 2, '0001', 6, 'TABELA DE CADASTRO DO PARTICIPANTE', 12, 'COMPL', 'Dados complementares do endereço', 'C', 60, 'N', NULL, 'OC', NULL, '020', NULL),
('0150', '0', 2, '0001', 6, 'TABELA DE CADASTRO DO PARTICIPANTE', 13, 'BAIRRO', 'Bairro em que o imóvel está situado', 'C', 60, 'N', NULL, 'OC', NULL, '020', NULL);
-- 0175 ALTERAÇÃO DA TABELA DE CADASTRO DE PARTICIPANTE
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('0175', '0', 3, '0150', 7, 'ALTERAÇÃO DA TABELA DE CADASTRO DE PARTICIPANTE', 1, 'REG', 'Texto fixo contendo “0175”', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('0175', '0', 3, '0150', 7, 'ALTERAÇÃO DA TABELA DE CADASTRO DE PARTICIPANTE', 2, 'DT_ALT', 'Data de alteração do cadastro', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL),
('0175', '0', 3, '0150', 7, 'ALTERAÇÃO DA TABELA DE CADASTRO DE PARTICIPANTE', 3, 'NR_CAMPO', 'Número do campo alterado (campos 03 a 13, exceto 07)', 'C', 2, 'N', NULL, 'O', NULL, '020', NULL),
('0175', '0', 3, '0150', 7, 'ALTERAÇÃO DA TABELA DE CADASTRO DE PARTICIPANTE', 4, 'CONT_ANT', 'Conteúdo anterior do campo', 'C', 100, 'N', NULL, 'O', NULL, '020', NULL);
-- 0190 IDENTIFICAÇÃO DAS UNIDADES DE MEDIDA
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('0190', '0', 2, '0001', 8, 'IDENTIFICAÇÃO DAS UNIDADES DE MEDIDA', 1, 'REG', 'Texto fixo contendo "0190"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('0190', '0', 2, '0001', 8, 'IDENTIFICAÇÃO DAS UNIDADES DE MEDIDA', 2, 'UNID', 'Código da unidade de medida', 'C', 6, 'N', NULL, 'O', NULL, '020', NULL),
('0190', '0', 2, '0001', 8, 'IDENTIFICAÇÃO DAS UNIDADES DE MEDIDA', 3, 'DESCR', 'Descrição da unidade de medida', 'C', NULL, 'N', NULL, 'O', NULL, '020', NULL);
-- 0200 TABELA DE IDENTIFICAÇÃO DO ITEM (PRODUTO E SERVIÇOS)
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('0200', '0', 2, '0001', 9, 'TABELA DE IDENTIFICAÇÃO DO ITEM (PRODUTO E SERVIÇOS)', 1, 'REG', 'Texto fixo contendo "0200"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('0200', '0', 2, '0001', 9, 'TABELA DE IDENTIFICAÇÃO DO ITEM (PRODUTO E SERVIÇOS)', 2, 'COD_ITEM', 'Código do item', 'C', 60, 'N', NULL, 'O', NULL, '020', NULL),
('0200', '0', 2, '0001', 9, 'TABELA DE IDENTIFICAÇÃO DO ITEM (PRODUTO E SERVIÇOS)', 3, 'DESCR_ITEM', 'Descrição do item', 'C', NULL, 'N', NULL, 'O', NULL, '020', NULL),
('0200', '0', 2, '0001', 9, 'TABELA DE IDENTIFICAÇÃO DO ITEM (PRODUTO E SERVIÇOS)', 4, 'COD_BARRA', 'Representação alfanumérico do código de barra', 'C', NULL, 'N', NULL, 'OC', NULL, '020', NULL),
('0200', '0', 2, '0001', 9, 'TABELA DE IDENTIFICAÇÃO DO ITEM (PRODUTO E SERVIÇOS)', 5, 'COD_ANT_ITEM', 'Código anterior do item com relação à última', 'C', 60, 'N', NULL, 'N', NULL, '020', NULL),
('0200', '0', 2, '0001', 9, 'TABELA DE IDENTIFICAÇÃO DO ITEM (PRODUTO E SERVIÇOS)', 6, 'UNID_INV', 'Unidade de medida utilizada na quantificação de', 'C', 6, 'N', NULL, 'O', NULL, '020', NULL),
('0200', '0', 2, '0001', 9, 'TABELA DE IDENTIFICAÇÃO DO ITEM (PRODUTO E SERVIÇOS)', 7, 'TIPO_ITEM', 'Tipo do item – Atividades Industriais,', 'N', 2, 'N', NULL, 'O', NULL, '020', NULL),
('0200', '0', 2, '0001', 9, 'TABELA DE IDENTIFICAÇÃO DO ITEM (PRODUTO E SERVIÇOS)', 8, 'COD_NCM', 'Código da Nomenclatura Comum do Mercosul', 'C', 8, 'S', NULL, 'OC', NULL, '020', NULL),
('0200', '0', 2, '0001', 9, 'TABELA DE IDENTIFICAÇÃO DO ITEM (PRODUTO E SERVIÇOS)', 9, 'EX_IPI', 'Código EX, conforme a TIPI', 'C', 3, 'N', NULL, 'OC', NULL, '020', NULL),
('0200', '0', 2, '0001', 9, 'TABELA DE IDENTIFICAÇÃO DO ITEM (PRODUTO E SERVIÇOS)', 10, 'COD_GEN', 'Código do gênero do item, conforme a Tabela', 'N', 2, 'S', NULL, 'OC', NULL, '020', NULL),
('0200', '0', 2, '0001', 9, 'TABELA DE IDENTIFICAÇÃO DO ITEM (PRODUTO E SERVIÇOS)', 11, 'COD_LST', '', 'C', 5, 'N', NULL, 'OC', NULL, '020', NULL),
('0200', '0', 2, '0001', 9, 'TABELA DE IDENTIFICAÇÃO DO ITEM (PRODUTO E SERVIÇOS)', 12, 'ALIQ_ICMS', 'Alíquota de ICMS aplicável ao item nas', 'N', 6, 'N', 2, 'OC', NULL, '020', NULL),
('0200', '0', 2, '0001', 9, 'TABELA DE IDENTIFICAÇÃO DO ITEM (PRODUTO E SERVIÇOS)', 13, 'CEST', 'Código Especificador da Substituição Tributária', 'N', 7, 'S', NULL, 'OC', NULL, '020', NULL);
-- 0205 ALTERAÇÃO DO ITEM
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('0205', '0', 3, '0200', 10, 'ALTERAÇÃO DO ITEM', 1, 'REG', 'Texto fixo contendo "0205"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('0205', '0', 3, '0200', 10, 'ALTERAÇÃO DO ITEM', 2, 'DESCR_ANT_ITEM', 'Descrição anterior do item', 'C', NULL, 'N', NULL, 'OC', NULL, '020', NULL),
('0205', '0', 3, '0200', 10, 'ALTERAÇÃO DO ITEM', 3, 'DT_INI', 'Data inicial de utilização da descrição do item', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL),
('0205', '0', 3, '0200', 10, 'ALTERAÇÃO DO ITEM', 4, 'DT_FIM', 'Data final de utilização da descrição do item', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL),
('0205', '0', 3, '0200', 10, 'ALTERAÇÃO DO ITEM', 5, 'COD_ANT_ITEM', 'Código anterior do item com relação à última informação', 'C', 60, 'N', NULL, 'OC', NULL, '020', NULL);
-- 0220 FATORES DE CONVERSÃO DE UNIDADES
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('0220', '0', 3, '0200', 11, 'FATORES DE CONVERSÃO DE UNIDADES', 1, 'REG', 'Texto fixo contendo "0220"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('0220', '0', 3, '0200', 11, 'FATORES DE CONVERSÃO DE UNIDADES', 2, 'UNID_CONV', 'Unidade comercial a ser convertida na unidade de estoque,', 'C', 6, 'N', NULL, 'O', NULL, '020', NULL),
('0220', '0', 3, '0200', 11, 'FATORES DE CONVERSÃO DE UNIDADES', 3, 'FAT_CONV', 'Fator de conversão: fator utilizado para converter (multiplicar) a', 'N', NULL, 'N', 6, 'O', NULL, '020', NULL),
('0220', '0', 3, '0200', 11, 'FATORES DE CONVERSÃO DE UNIDADES', 4, 'COD_BARRA', '', 'C', NULL, 'N', NULL, 'OC', NULL, '020', NULL);
-- 0300 CADASTRO DE BENS OU COMPONENTES DO ATIVO IMOBILIZADO
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('0300', '0', 2, '0001', 12, 'CADASTRO DE BENS OU COMPONENTES DO ATIVO IMOBILIZADO', 1, 'REG', 'Texto fixo contendo "0300"', 'C', 4, 'S', NULL, 'O', NULL, '020', NULL),
('0300', '0', 2, '0001', 12, 'CADASTRO DE BENS OU COMPONENTES DO ATIVO IMOBILIZADO', 2, 'COD_IND_BEM', 'Código individualizado do bem ou componente adotado no', 'C', 60, 'N', NULL, 'O', NULL, '020', NULL),
('0300', '0', 2, '0001', 12, 'CADASTRO DE BENS OU COMPONENTES DO ATIVO IMOBILIZADO', 3, 'IDENT_MERC', 'Identificação do tipo de mercadoria', 'C', 1, 'S', NULL, 'O', NULL, '020', NULL),
('0300', '0', 2, '0001', 12, 'CADASTRO DE BENS OU COMPONENTES DO ATIVO IMOBILIZADO', 4, 'DESCR_ITEM', 'Descrição do bem ou componente (modelo, marca e outras', 'C', NULL, 'N', NULL, 'O', NULL, '020', NULL),
('0300', '0', 2, '0001', 12, 'CADASTRO DE BENS OU COMPONENTES DO ATIVO IMOBILIZADO', 5, 'COD_PRNC', 'Código de cadastro do bem principal nos casos em que o', 'C', 60, 'N', NULL, 'OC', NULL, '020', NULL),
('0300', '0', 2, '0001', 12, 'CADASTRO DE BENS OU COMPONENTES DO ATIVO IMOBILIZADO', 6, 'COD_CTA', 'Código da conta analítica de contabilização do bem ou', 'C', 60, 'N', NULL, 'O', NULL, '020', NULL),
('0300', '0', 2, '0001', 12, 'CADASTRO DE BENS OU COMPONENTES DO ATIVO IMOBILIZADO', 7, 'NR_PARC', 'Número total de parcelas a serem apropriadas, segundo a', 'N', 3, 'N', NULL, 'OC', NULL, '020', NULL);
-- 0305 INFORMAÇÃO SOBRE A UTILIZAÇÃO DO BEM
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('0305', '0', 3, '0300', 13, 'INFORMAÇÃO SOBRE A UTILIZAÇÃO DO BEM', 1, 'REG', 'Texto fixo contendo "0305"', 'C', 4, 'S', NULL, 'O', NULL, '020', NULL),
('0305', '0', 3, '0300', 13, 'INFORMAÇÃO SOBRE A UTILIZAÇÃO DO BEM', 2, 'COD_CCUS', 'Código do centro de custo onde o bem está sendo ou será', 'C', 60, 'N', NULL, 'O', NULL, '020', NULL),
('0305', '0', 3, '0300', 13, 'INFORMAÇÃO SOBRE A UTILIZAÇÃO DO BEM', 3, 'FUNC', 'Descrição sucinta da função do bem na atividade do', 'C', NULL, 'N', NULL, 'O', NULL, '020', NULL),
('0305', '0', 3, '0300', 13, 'INFORMAÇÃO SOBRE A UTILIZAÇÃO DO BEM', 4, 'VIDA_UTIL', 'Vida útil estimada do bem, em número de meses', 'N', 3, 'N', NULL, 'OC', NULL, '020', NULL);
-- 0400 TABELA DE NATUREZA DA OPERAÇÃO/PRESTAÇÃO
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('0400', '0', 2, '0001', 14, 'TABELA DE NATUREZA DA OPERAÇÃO/PRESTAÇÃO', 1, 'REG', 'Texto fixo contendo "0400"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('0400', '0', 2, '0001', 14, 'TABELA DE NATUREZA DA OPERAÇÃO/PRESTAÇÃO', 2, 'COD_NAT', 'Código da natureza da operação/prestação', 'C', 10, 'N', NULL, 'O', NULL, '020', NULL),
('0400', '0', 2, '0001', 14, 'TABELA DE NATUREZA DA OPERAÇÃO/PRESTAÇÃO', 3, 'DESCR_NAT', 'Descrição da natureza da operação/prestação', 'C', NULL, 'N', NULL, 'O', NULL, '020', NULL);
-- 0450 TABELA DE INFORMAÇÃO COMPLEMENTAR DO DOCUMENTO FISCAL
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('0450', '0', 2, '0001', 15, 'TABELA DE INFORMAÇÃO COMPLEMENTAR DO DOCUMENTO FISCAL', 1, 'REG', 'Texto fixo contendo "0450"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('0450', '0', 2, '0001', 15, 'TABELA DE INFORMAÇÃO COMPLEMENTAR DO DOCUMENTO FISCAL', 2, 'COD_INF', 'Código da informação complementar do documento fiscal.', 'C', 6, 'N', NULL, 'O', NULL, '020', NULL),
('0450', '0', 2, '0001', 15, 'TABELA DE INFORMAÇÃO COMPLEMENTAR DO DOCUMENTO FISCAL', 3, 'TXT', 'Texto livre da informação complementar existente no documento', 'C', NULL, 'N', NULL, 'O', NULL, '020', NULL);
-- 0460 TABELA DE OBSERVAÇÕES DO LANÇAMENTO FISCAL
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('0460', '0', 2, '0001', 16, 'TABELA DE OBSERVAÇÕES DO LANÇAMENTO FISCAL', 1, 'REG', 'Texto fixo contendo "0460"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('0460', '0', 2, '0001', 16, 'TABELA DE OBSERVAÇÕES DO LANÇAMENTO FISCAL', 2, 'COD_OBS', 'Código da Observação do lançamento fiscal.', 'C', 6, 'N', NULL, 'O', NULL, '020', NULL),
('0460', '0', 2, '0001', 16, 'TABELA DE OBSERVAÇÕES DO LANÇAMENTO FISCAL', 3, 'TXT', 'Descrição da observação vinculada ao lançamento fiscal', 'C', NULL, 'N', NULL, 'O', NULL, '020', NULL);
-- 0500 PLANO DE CONTAS CONTÁBEIS
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('0500', '0', 2, '0001', 17, 'PLANO DE CONTAS CONTÁBEIS', 1, 'REG', 'Texto fixo contendo “0500”', 'C', 4, 'S', NULL, 'O', NULL, '020', NULL),
('0500', '0', 2, '0001', 17, 'PLANO DE CONTAS CONTÁBEIS', 2, 'DT_ALT', 'Data da inclusão/alteração', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL),
('0500', '0', 2, '0001', 17, 'PLANO DE CONTAS CONTÁBEIS', 3, 'COD_NAT_CC', 'NAT_CC Código da natureza da conta/grupo de contas', 'C', 2, 'S', NULL, 'O', NULL, '020', NULL),
('0500', '0', 2, '0001', 17, 'PLANO DE CONTAS CONTÁBEIS', 4, 'IND_CTA', 'Indicador do tipo de conta', 'C', 1, 'S', NULL, 'O', NULL, '020', NULL),
('0500', '0', 2, '0001', 17, 'PLANO DE CONTAS CONTÁBEIS', 5, 'NIVEL', 'Nível da conta analítica/grupo de contas.', 'N', 5, 'N', NULL, 'O', NULL, '020', NULL),
('0500', '0', 2, '0001', 17, 'PLANO DE CONTAS CONTÁBEIS', 6, 'COD_CTA', 'Código da conta analítica/grupo de contas.', 'C', 60, 'N', NULL, 'O', NULL, '020', NULL),
('0500', '0', 2, '0001', 17, 'PLANO DE CONTAS CONTÁBEIS', 7, 'NOME_CTA', 'Nome da conta analítica/grupo de contas.', 'C', 60, 'N', NULL, 'O', NULL, '020', NULL);
-- 0600 CENTRO DE CUSTOS
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('0600', '0', 2, '0001', 18, 'CENTRO DE CUSTOS', 1, 'REG', 'Texto fixo contendo “0600”.', 'C', 4, 'S', NULL, 'O', NULL, '020', NULL),
('0600', '0', 2, '0001', 18, 'CENTRO DE CUSTOS', 2, 'DT_ALT', 'Data da inclusão/alteração.', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL),
('0600', '0', 2, '0001', 18, 'CENTRO DE CUSTOS', 3, 'COD_CCUS', 'Código do centro de custos.', 'C', 60, 'N', NULL, 'O', NULL, '020', NULL),
('0600', '0', 2, '0001', 18, 'CENTRO DE CUSTOS', 4, 'CCUS', 'Nome do centro de custos.', 'C', 60, 'N', NULL, 'O', NULL, '020', NULL);
-- 0990 ENCERRAMENTO DO BLOCO 0
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('0990', '0', 1, '0000', 19, 'ENCERRAMENTO DO BLOCO 0', 1, 'REG', 'Texto fixo contendo "0990"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('0990', '0', 1, '0000', 19, 'ENCERRAMENTO DO BLOCO 0', 2, 'QTD_LIN_0', 'Quantidade total de linhas do Bloco 0', 'N', NULL, 'N', NULL, 'O', NULL, '020', NULL);
-- B001 ABERTURA DO BLOCO B
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('B001', 'B', 1, '0000', 20, 'ABERTURA DO BLOCO B', 1, 'REG', 'Texto fixo contendo "B001"', 'C', 4, 'S', NULL, 'O', NULL, '020', NULL),
('B001', 'B', 1, '0000', 20, 'ABERTURA DO BLOCO B', 2, 'IND_DAD', 'Indicador de movimento', 'C', 1, 'S', NULL, 'O', NULL, '020', NULL);
-- B990 ENCERRAMENTO DO BLOCO B
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('B990', 'B', 1, '0000', 21, 'ENCERRAMENTO DO BLOCO B', 1, 'REG', 'Texto fixo contendo "B990"', 'C', 4, 'S', NULL, 'O', NULL, '020', NULL),
('B990', 'B', 1, '0000', 21, 'ENCERRAMENTO DO BLOCO B', 2, 'QTD_LIN_B', 'do Bloco B', 'N', NULL, 'N', NULL, 'O', NULL, '020', NULL);
-- C001 ABERTURA DO BLOCO C
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('C001', 'C', 1, '0000', 22, 'ABERTURA DO BLOCO C', 1, 'REG', 'Texto fixo contendo "C001"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('C001', 'C', 1, '0000', 22, 'ABERTURA DO BLOCO C', 2, 'IND_MOV', 'Indicador de movimento', 'C', 1, 'N', NULL, 'O', NULL, '020', NULL);
-- C100 NOTA FISCAL (CÓDIGO 01), NOTA FISCAL AVULSA (CÓDIGO 1B), NOTA FISCAL DE PRODUTOR (CÓDIGO 04), NF-e (CÓDIGO 55) e NFC-e (CÓDIGO 65)
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('C100', 'C', 2, 'C001', 23, 'NOTA FISCAL (CÓDIGO 01), NOTA FISCAL AVULSA (CÓDIGO 1B), NOTA FISCAL DE PRODUTOR (CÓDIGO 04), NF-e (CÓDIGO 55) e NFC-e (CÓDIGO 65)', 1, 'REG', 'Texto fixo contendo "C100"', 'C', 4, 'N', NULL, 'O', 'O', '020', NULL),
('C100', 'C', 2, 'C001', 23, 'NOTA FISCAL (CÓDIGO 01), NOTA FISCAL AVULSA (CÓDIGO 1B), NOTA FISCAL DE PRODUTOR (CÓDIGO 04), NF-e (CÓDIGO 55) e NFC-e (CÓDIGO 65)', 2, 'IND_OPER', 'Indicador do tipo de operação', 'C', 1, 'S', NULL, 'O', 'O', '020', NULL),
('C100', 'C', 2, 'C001', 23, 'NOTA FISCAL (CÓDIGO 01), NOTA FISCAL AVULSA (CÓDIGO 1B), NOTA FISCAL DE PRODUTOR (CÓDIGO 04), NF-e (CÓDIGO 55) e NFC-e (CÓDIGO 65)', 3, 'IND_EMIT', 'Indicador do emitente do documento fiscal', 'C', 1, 'S', NULL, 'O', 'O', '020', NULL),
('C100', 'C', 2, 'C001', 23, 'NOTA FISCAL (CÓDIGO 01), NOTA FISCAL AVULSA (CÓDIGO 1B), NOTA FISCAL DE PRODUTOR (CÓDIGO 04), NF-e (CÓDIGO 55) e NFC-e (CÓDIGO 65)', 4, 'COD_PART', 'Código do participante (campo 02 do Registro', 'C', 60, 'N', NULL, 'O', 'O', '020', NULL),
('C100', 'C', 2, 'C001', 23, 'NOTA FISCAL (CÓDIGO 01), NOTA FISCAL AVULSA (CÓDIGO 1B), NOTA FISCAL DE PRODUTOR (CÓDIGO 04), NF-e (CÓDIGO 55) e NFC-e (CÓDIGO 65)', 5, 'COD_MOD', 'Código do modelo do documento fiscal,', 'C', 2, 'S', NULL, 'O', 'O', '020', NULL),
('C100', 'C', 2, 'C001', 23, 'NOTA FISCAL (CÓDIGO 01), NOTA FISCAL AVULSA (CÓDIGO 1B), NOTA FISCAL DE PRODUTOR (CÓDIGO 04), NF-e (CÓDIGO 55) e NFC-e (CÓDIGO 65)', 6, 'COD_SIT', 'Código da situação do documento fiscal,', 'N', 2, 'S', NULL, 'O', 'O', '020', NULL),
('C100', 'C', 2, 'C001', 23, 'NOTA FISCAL (CÓDIGO 01), NOTA FISCAL AVULSA (CÓDIGO 1B), NOTA FISCAL DE PRODUTOR (CÓDIGO 04), NF-e (CÓDIGO 55) e NFC-e (CÓDIGO 65)', 7, 'SER', 'Série do documento fiscal', 'C', 3, 'N', NULL, 'OC', 'OC', '020', NULL),
('C100', 'C', 2, 'C001', 23, 'NOTA FISCAL (CÓDIGO 01), NOTA FISCAL AVULSA (CÓDIGO 1B), NOTA FISCAL DE PRODUTOR (CÓDIGO 04), NF-e (CÓDIGO 55) e NFC-e (CÓDIGO 65)', 8, 'NUM_DOC', 'Número do documento fiscal', 'N', 9, 'N', NULL, 'O', 'O', '020', NULL),
('C100', 'C', 2, 'C001', 23, 'NOTA FISCAL (CÓDIGO 01), NOTA FISCAL AVULSA (CÓDIGO 1B), NOTA FISCAL DE PRODUTOR (CÓDIGO 04), NF-e (CÓDIGO 55) e NFC-e (CÓDIGO 65)', 9, 'CHV_NFE', 'Chave da Nota Fiscal Eletrônica', 'C', 44, 'S', NULL, 'OC', 'OC', '020', NULL),
('C100', 'C', 2, 'C001', 23, 'NOTA FISCAL (CÓDIGO 01), NOTA FISCAL AVULSA (CÓDIGO 1B), NOTA FISCAL DE PRODUTOR (CÓDIGO 04), NF-e (CÓDIGO 55) e NFC-e (CÓDIGO 65)', 10, 'DT_DOC', 'Data da emissão do documento fiscal', 'N', 8, 'S', NULL, 'O', 'O', '020', NULL),
('C100', 'C', 2, 'C001', 23, 'NOTA FISCAL (CÓDIGO 01), NOTA FISCAL AVULSA (CÓDIGO 1B), NOTA FISCAL DE PRODUTOR (CÓDIGO 04), NF-e (CÓDIGO 55) e NFC-e (CÓDIGO 65)', 11, 'DT_E_S', 'Data da entrada ou da saída', 'N', 8, 'S', NULL, 'O', 'OC', '020', NULL),
('C100', 'C', 2, 'C001', 23, 'NOTA FISCAL (CÓDIGO 01), NOTA FISCAL AVULSA (CÓDIGO 1B), NOTA FISCAL DE PRODUTOR (CÓDIGO 04), NF-e (CÓDIGO 55) e NFC-e (CÓDIGO 65)', 12, 'VL_DOC', 'Valor total do documento fiscal', 'N', NULL, 'N', 2, 'O', 'O', '020', NULL),
('C100', 'C', 2, 'C001', 23, 'NOTA FISCAL (CÓDIGO 01), NOTA FISCAL AVULSA (CÓDIGO 1B), NOTA FISCAL DE PRODUTOR (CÓDIGO 04), NF-e (CÓDIGO 55) e NFC-e (CÓDIGO 65)', 13, 'IND_PGTO', 'Indicador do tipo de pagamento', 'C', 1, 'S', NULL, 'O', 'O', '020', NULL),
('C100', 'C', 2, 'C001', 23, 'NOTA FISCAL (CÓDIGO 01), NOTA FISCAL AVULSA (CÓDIGO 1B), NOTA FISCAL DE PRODUTOR (CÓDIGO 04), NF-e (CÓDIGO 55) e NFC-e (CÓDIGO 65)', 14, 'VL_DESC', 'Valor total do desconto', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C100', 'C', 2, 'C001', 23, 'NOTA FISCAL (CÓDIGO 01), NOTA FISCAL AVULSA (CÓDIGO 1B), NOTA FISCAL DE PRODUTOR (CÓDIGO 04), NF-e (CÓDIGO 55) e NFC-e (CÓDIGO 65)', 15, 'VL_ABAT_NT', 'Abatimento não tributado e não comercial', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C100', 'C', 2, 'C001', 23, 'NOTA FISCAL (CÓDIGO 01), NOTA FISCAL AVULSA (CÓDIGO 1B), NOTA FISCAL DE PRODUTOR (CÓDIGO 04), NF-e (CÓDIGO 55) e NFC-e (CÓDIGO 65)', 16, 'VL_MERC', 'Valor total das mercadorias e serviços', 'N', NULL, 'N', 2, 'O', 'OC', '020', NULL),
('C100', 'C', 2, 'C001', 23, 'NOTA FISCAL (CÓDIGO 01), NOTA FISCAL AVULSA (CÓDIGO 1B), NOTA FISCAL DE PRODUTOR (CÓDIGO 04), NF-e (CÓDIGO 55) e NFC-e (CÓDIGO 65)', 17, 'IND_FRT', 'Indicador do tipo do frete', 'C', 1, 'S', NULL, 'O', 'O', '020', NULL),
('C100', 'C', 2, 'C001', 23, 'NOTA FISCAL (CÓDIGO 01), NOTA FISCAL AVULSA (CÓDIGO 1B), NOTA FISCAL DE PRODUTOR (CÓDIGO 04), NF-e (CÓDIGO 55) e NFC-e (CÓDIGO 65)', 18, 'VL_FRT', 'Valor do frete indicado no documento fiscal', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C100', 'C', 2, 'C001', 23, 'NOTA FISCAL (CÓDIGO 01), NOTA FISCAL AVULSA (CÓDIGO 1B), NOTA FISCAL DE PRODUTOR (CÓDIGO 04), NF-e (CÓDIGO 55) e NFC-e (CÓDIGO 65)', 19, 'VL_SEG', 'Valor do seguro indicado no documento fiscal', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C100', 'C', 2, 'C001', 23, 'NOTA FISCAL (CÓDIGO 01), NOTA FISCAL AVULSA (CÓDIGO 1B), NOTA FISCAL DE PRODUTOR (CÓDIGO 04), NF-e (CÓDIGO 55) e NFC-e (CÓDIGO 65)', 20, 'VL_OUT_DA', 'Valor de outras despesas acessórias', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C100', 'C', 2, 'C001', 23, 'NOTA FISCAL (CÓDIGO 01), NOTA FISCAL AVULSA (CÓDIGO 1B), NOTA FISCAL DE PRODUTOR (CÓDIGO 04), NF-e (CÓDIGO 55) e NFC-e (CÓDIGO 65)', 21, 'VL_BC_ICMS', 'Valor da base de cálculo do ICMS', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C100', 'C', 2, 'C001', 23, 'NOTA FISCAL (CÓDIGO 01), NOTA FISCAL AVULSA (CÓDIGO 1B), NOTA FISCAL DE PRODUTOR (CÓDIGO 04), NF-e (CÓDIGO 55) e NFC-e (CÓDIGO 65)', 22, 'VL_ICMS', 'Valor do ICMS', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C100', 'C', 2, 'C001', 23, 'NOTA FISCAL (CÓDIGO 01), NOTA FISCAL AVULSA (CÓDIGO 1B), NOTA FISCAL DE PRODUTOR (CÓDIGO 04), NF-e (CÓDIGO 55) e NFC-e (CÓDIGO 65)', 23, 'VL_BC_ICMS_ST', 'Valor da base de cálculo do ICMS substituição', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C100', 'C', 2, 'C001', 23, 'NOTA FISCAL (CÓDIGO 01), NOTA FISCAL AVULSA (CÓDIGO 1B), NOTA FISCAL DE PRODUTOR (CÓDIGO 04), NF-e (CÓDIGO 55) e NFC-e (CÓDIGO 65)', 24, 'VL_ICMS_ST', 'Valor do ICMS retido por substituição', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C100', 'C', 2, 'C001', 23, 'NOTA FISCAL (CÓDIGO 01), NOTA FISCAL AVULSA (CÓDIGO 1B), NOTA FISCAL DE PRODUTOR (CÓDIGO 04), NF-e (CÓDIGO 55) e NFC-e (CÓDIGO 65)', 25, 'VL_IPI', 'Valor total do IPI', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C100', 'C', 2, 'C001', 23, 'NOTA FISCAL (CÓDIGO 01), NOTA FISCAL AVULSA (CÓDIGO 1B), NOTA FISCAL DE PRODUTOR (CÓDIGO 04), NF-e (CÓDIGO 55) e NFC-e (CÓDIGO 65)', 26, 'VL_PIS', 'Valor total do PIS', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C100', 'C', 2, 'C001', 23, 'NOTA FISCAL (CÓDIGO 01), NOTA FISCAL AVULSA (CÓDIGO 1B), NOTA FISCAL DE PRODUTOR (CÓDIGO 04), NF-e (CÓDIGO 55) e NFC-e (CÓDIGO 65)', 27, 'VL_COFINS', 'Valor total da COFINS', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C100', 'C', 2, 'C001', 23, 'NOTA FISCAL (CÓDIGO 01), NOTA FISCAL AVULSA (CÓDIGO 1B), NOTA FISCAL DE PRODUTOR (CÓDIGO 04), NF-e (CÓDIGO 55) e NFC-e (CÓDIGO 65)', 28, 'VL_PIS_ST', 'Valor total do PIS retido por substituição', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C100', 'C', 2, 'C001', 23, 'NOTA FISCAL (CÓDIGO 01), NOTA FISCAL AVULSA (CÓDIGO 1B), NOTA FISCAL DE PRODUTOR (CÓDIGO 04), NF-e (CÓDIGO 55) e NFC-e (CÓDIGO 65)', 29, 'VL_COFINS_ST', 'Valor total da COFINS retido por substituição', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL);
-- C101 INFORMAÇÃO COMPLEMENTAR DOS DOCUMENTOS FISCAIS QUANDO DAS OPERAÇÕES INTERESTADUAIS DESTINADAS A CONSUMIDOR FINAL
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('C101', 'C', 3, 'C100', 24, 'INFORMAÇÃO COMPLEMENTAR DOS DOCUMENTOS FISCAIS QUANDO DAS OPERAÇÕES INTERESTADUAIS DESTINADAS A CONSUMIDOR FINAL', 1, 'REG', 'Texto fixo contendo “C101”', 'C', 4, 'N', NULL, 'O', 'O', '020', NULL),
('C101', 'C', 3, 'C100', 24, 'INFORMAÇÃO COMPLEMENTAR DOS DOCUMENTOS FISCAIS QUANDO DAS OPERAÇÕES INTERESTADUAIS DESTINADAS A CONSUMIDOR FINAL', 2, 'VL_FCP_UF_DEST', 'Valor total relativo ao Fundo de Combate à', 'N', NULL, 'N', 2, 'O', 'O', '020', NULL),
('C101', 'C', 3, 'C100', 24, 'INFORMAÇÃO COMPLEMENTAR DOS DOCUMENTOS FISCAIS QUANDO DAS OPERAÇÕES INTERESTADUAIS DESTINADAS A CONSUMIDOR FINAL', 3, 'VL_ICMS_UF_DEST', 'Valor total do ICMS Interestadual para a UF de', 'N', NULL, 'N', 2, 'O', 'O', '020', NULL),
('C101', 'C', 3, 'C100', 24, 'INFORMAÇÃO COMPLEMENTAR DOS DOCUMENTOS FISCAIS QUANDO DAS OPERAÇÕES INTERESTADUAIS DESTINADAS A CONSUMIDOR FINAL', 4, 'VL_ICMS_UF_REM', 'Valor total do ICMS Interestadual para a UF', 'N', NULL, 'N', 2, 'O', 'O', '020', NULL);
-- C110 INFORMAÇÃO COMPLEMENTAR DA NOTA FISCAL (CÓDIGO 01, 1B, 04
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('C110', 'C', 3, 'C100', 25, 'INFORMAÇÃO COMPLEMENTAR DA NOTA FISCAL (CÓDIGO 01, 1B, 04', 1, 'REG', 'Texto fixo contendo "C110"', 'C', 4, 'N', NULL, 'O', 'O', '020', NULL),
('C110', 'C', 3, 'C100', 25, 'INFORMAÇÃO COMPLEMENTAR DA NOTA FISCAL (CÓDIGO 01, 1B, 04', 2, 'COD_INF', 'Código da informação complementar do', 'C', 6, 'N', NULL, 'O', 'O', '020', NULL),
('C110', 'C', 3, 'C100', 25, 'INFORMAÇÃO COMPLEMENTAR DA NOTA FISCAL (CÓDIGO 01, 1B, 04', 3, 'TXT_COMPL', 'Descrição complementar do código de referência.', 'C', NULL, 'N', NULL, 'OC', 'OC', '020', NULL);
-- C112 DOCUMENTO DE ARRECADAÇÃO REFERENCIADO
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('C112', 'C', 4, 'C110', 26, 'DOCUMENTO DE ARRECADAÇÃO REFERENCIADO', 1, 'REG', 'Texto fixo contendo "C112"', 'C', 4, 'N', NULL, 'O', 'O', '020', NULL),
('C112', 'C', 4, 'C110', 26, 'DOCUMENTO DE ARRECADAÇÃO REFERENCIADO', 2, 'COD_DA', 'Código do modelo do documento de arrecadação (0 estadual, 1 GNRE)', 'C', 1, 'S', NULL, 'O', 'O', '020', NULL),
('C112', 'C', 4, 'C110', 26, 'DOCUMENTO DE ARRECADAÇÃO REFERENCIADO', 3, 'UF', 'Unidade federada beneficiária do recolhimento', 'C', 2, 'S', NULL, 'O', 'O', '020', NULL),
('C112', 'C', 4, 'C110', 26, 'DOCUMENTO DE ARRECADAÇÃO REFERENCIADO', 4, 'NUM_DA', 'Número do documento de arrecadação', 'C', NULL, 'N', NULL, 'OC', 'OC', '020', NULL),
('C112', 'C', 4, 'C110', 26, 'DOCUMENTO DE ARRECADAÇÃO REFERENCIADO', 5, 'COD_AUT', 'Código completo da autenticação bancária', 'C', NULL, 'N', NULL, 'OC', 'OC', '020', NULL),
('C112', 'C', 4, 'C110', 26, 'DOCUMENTO DE ARRECADAÇÃO REFERENCIADO', 6, 'VL_DA', 'Valor do total do documento de arrecadação (principal, atualização monetária, juros e multa)', 'N', NULL, 'N', 2, 'O', 'O', '020', NULL),
('C112', 'C', 4, 'C110', 26, 'DOCUMENTO DE ARRECADAÇÃO REFERENCIADO', 7, 'DT_VCTO', 'Data de vencimento do documento de arrecadação', 'N', 8, 'S', NULL, 'O', 'O', '020', NULL),
('C112', 'C', 4, 'C110', 26, 'DOCUMENTO DE ARRECADAÇÃO REFERENCIADO', 8, 'DT_PGTO', 'Data de pagamento do documento de arrecadação', 'N', 8, 'S', NULL, 'O', 'O', '020', NULL);
-- C113 DOCUMENTO FISCAL REFERENCIADO
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('C113', 'C', 4, 'C110', 27, 'DOCUMENTO FISCAL REFERENCIADO', 1, 'REG', 'Texto fixo contendo "C113"', 'C', 4, 'N', NULL, 'O', 'O', '020', NULL),
('C113', 'C', 4, 'C110', 27, 'DOCUMENTO FISCAL REFERENCIADO', 2, 'IND_OPER', 'Indicador do tipo de operação', 'C', 1, 'S', NULL, 'O', 'O', '020', NULL),
('C113', 'C', 4, 'C110', 27, 'DOCUMENTO FISCAL REFERENCIADO', 3, 'IND_EMIT', 'Indicador do emitente do título', 'C', 1, 'S', NULL, 'O', 'O', '020', NULL),
('C113', 'C', 4, 'C110', 27, 'DOCUMENTO FISCAL REFERENCIADO', 4, 'COD_PART', 'Código do participante emitente (campo 02', 'C', 60, 'N', NULL, 'O', 'O', '020', NULL),
('C113', 'C', 4, 'C110', 27, 'DOCUMENTO FISCAL REFERENCIADO', 5, 'COD_MOD', 'Código do documento fiscal, conforme a', 'C', 2, 'S', NULL, 'O', 'O', '020', NULL),
('C113', 'C', 4, 'C110', 27, 'DOCUMENTO FISCAL REFERENCIADO', 6, 'SER', 'Série do documento fiscal', 'C', 4, 'N', NULL, 'OC', 'OC', '020', NULL),
('C113', 'C', 4, 'C110', 27, 'DOCUMENTO FISCAL REFERENCIADO', 7, 'SUB', 'Subsérie do documento fiscal', 'N', 3, 'N', NULL, 'OC', 'OC', '020', NULL),
('C113', 'C', 4, 'C110', 27, 'DOCUMENTO FISCAL REFERENCIADO', 8, 'NUM_DOC', 'Número do documento fiscal', 'N', 9, 'N', NULL, 'O', 'O', '020', NULL),
('C113', 'C', 4, 'C110', 27, 'DOCUMENTO FISCAL REFERENCIADO', 9, 'DT_DOC', 'Data da emissão do documento fiscal.', 'N', 8, 'S', NULL, 'O', 'O', '020', NULL),
('C113', 'C', 4, 'C110', 27, 'DOCUMENTO FISCAL REFERENCIADO', 10, 'CHV_DOCE', 'e Chave do Documento Eletrônico', 'C', 44, 'S', NULL, 'OC', 'OC', '020', NULL);
-- C120 COMPLEMENTO DE DOCUMENTO - OPERAÇÕES DE IMPORTAÇÃO
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('C120', 'C', 3, 'C100', 28, 'COMPLEMENTO DE DOCUMENTO - OPERAÇÕES DE IMPORTAÇÃO', 1, 'REG', 'Texto fixo contendo "C120"', 'C', 4, 'N', NULL, 'O', 'O', '020', NULL),
('C120', 'C', 3, 'C100', 28, 'COMPLEMENTO DE DOCUMENTO - OPERAÇÕES DE IMPORTAÇÃO', 2, 'COD_DOC_IMP', 'Documento de importação', 'C', 1, 'S', NULL, 'O', 'O', '020', NULL),
('C120', 'C', 3, 'C100', 28, 'COMPLEMENTO DE DOCUMENTO - OPERAÇÕES DE IMPORTAÇÃO', 3, 'NUM_DOC_IMP', 'Número do documento de Importação.', 'C', 15, 'N', NULL, 'O', 'O', '020', NULL),
('C120', 'C', 3, 'C100', 28, 'COMPLEMENTO DE DOCUMENTO - OPERAÇÕES DE IMPORTAÇÃO', 4, 'PIS_IMP', 'Valor pago de PIS na importação', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C120', 'C', 3, 'C100', 28, 'COMPLEMENTO DE DOCUMENTO - OPERAÇÕES DE IMPORTAÇÃO', 5, 'COFINS_IMP', '', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C120', 'C', 3, 'C100', 28, 'COMPLEMENTO DE DOCUMENTO - OPERAÇÕES DE IMPORTAÇÃO', 6, 'NUM_ACDRAW', 'Número do Ato Concessório do regime', 'C', 20, 'N', NULL, 'OC', 'OC', '020', NULL);
-- C170 ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('C170', 'C', 3, 'C100', 29, 'ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)', 1, 'REG', 'Texto fixo contendo "C170"', 'C', 4, 'N', NULL, 'O', 'O', '020', NULL),
('C170', 'C', 3, 'C100', 29, 'ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)', 2, 'NUM_ITEM', 'Número sequencial do item no documento fiscal', 'N', 3, 'N', NULL, 'O', 'O', '020', NULL),
('C170', 'C', 3, 'C100', 29, 'ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)', 3, 'COD_ITEM', 'Código do item (campo 02 do Registro 0200)', 'C', 60, 'N', NULL, 'O', 'O', '020', NULL),
('C170', 'C', 3, 'C100', 29, 'ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)', 4, 'DESCR_COMPL', 'Descrição complementar do item como adotado', 'C', NULL, 'N', NULL, 'OC', 'OC', '020', NULL),
('C170', 'C', 3, 'C100', 29, 'ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)', 5, 'QTD', 'Quantidade do item', 'N', NULL, 'N', 5, 'O', 'O', '020', NULL),
('C170', 'C', 3, 'C100', 29, 'ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)', 6, 'UNID', 'Unidade do item (Campo 02 do registro 0190)', 'C', 6, 'N', NULL, 'O', 'O', '020', NULL),
('C170', 'C', 3, 'C100', 29, 'ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)', 7, 'VL_ITEM', 'Valor total do item (mercadorias ou serviços)', 'N', NULL, 'N', 2, 'O', 'O', '020', NULL),
('C170', 'C', 3, 'C100', 29, 'ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)', 8, 'VL_DESC', 'Valor do desconto comercial', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C170', 'C', 3, 'C100', 29, 'ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)', 9, 'IND_MOV', 'Movimentação física do ITEM/PRODUTO', 'C', 1, 'S', NULL, 'O', 'O', '020', NULL),
('C170', 'C', 3, 'C100', 29, 'ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)', 10, 'CST_ICMS', 'Código da Situação Tributária referente ao', 'N', 3, 'S', NULL, 'O', 'O', '020', NULL),
('C170', 'C', 3, 'C100', 29, 'ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)', 11, 'CFOP', 'Código Fiscal de Operação e Prestação', 'N', 4, 'S', NULL, 'O', 'O', '020', NULL),
('C170', 'C', 3, 'C100', 29, 'ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)', 12, 'COD_NAT', 'Código da natureza da operação (campo 02 do', 'C', 10, 'N', NULL, 'OC', 'OC', '020', NULL),
('C170', 'C', 3, 'C100', 29, 'ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)', 13, 'VL_BC_ICMS', 'Valor da base de cálculo do ICMS', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C170', 'C', 3, 'C100', 29, 'ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)', 14, 'ALIQ_ICMS', 'Alíquota do ICMS', 'N', 6, 'N', 2, 'OC', 'OC', '020', NULL),
('C170', 'C', 3, 'C100', 29, 'ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)', 15, 'VL_ICMS', 'Valor do ICMS creditado/debitado', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C170', 'C', 3, 'C100', 29, 'ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)', 16, 'VL_BC_ICMS_ST', 'Valor da base de cálculo referente à substituição', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C170', 'C', 3, 'C100', 29, 'ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)', 17, 'ALIQ_ST', 'Alíquota do ICMS da substituição tributária na', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C170', 'C', 3, 'C100', 29, 'ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)', 18, 'VL_ICMS_ST', 'Valor do ICMS referente à substituição tributária', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C170', 'C', 3, 'C100', 29, 'ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)', 19, 'IND_APUR', 'Indicador de período de apuração do IPI', 'C', 1, 'S', NULL, 'OC', 'OC', '020', NULL),
('C170', 'C', 3, 'C100', 29, 'ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)', 20, 'CST_IPI', 'Código da Situação Tributária referente ao IPI,', 'C', 2, 'S', NULL, 'OC', 'OC', '020', NULL),
('C170', 'C', 3, 'C100', 29, 'ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)', 21, 'COD_ENQ', 'Código de enquadramento legal do IPI,', 'C', 3, 'S', NULL, 'OC', 'OC', '020', NULL),
('C170', 'C', 3, 'C100', 29, 'ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)', 22, 'VL_BC_IPI', 'Valor da base de cálculo do IPI', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C170', 'C', 3, 'C100', 29, 'ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)', 23, 'ALIQ_IPI', 'Alíquota do IPI', 'N', 6, 'N', 2, 'OC', 'OC', '020', NULL),
('C170', 'C', 3, 'C100', 29, 'ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)', 24, 'VL_IPI', 'Valor do IPI creditado/debitado', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C170', 'C', 3, 'C100', 29, 'ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)', 25, 'CST_PIS', 'Código da Situação Tributária referente ao PIS.', 'N', 2, 'S', NULL, 'OC', 'OC', '020', NULL),
('C170', 'C', 3, 'C100', 29, 'ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)', 26, 'VL_BC_PIS', 'Valor da base de cálculo do PIS', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C170', 'C', 3, 'C100', 29, 'ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)', 27, 'ALIQ_PIS_PERC', 'Alíquota do PIS (em percentual)', 'N', 8, 'N', 4, 'OC', 'OC', '020', NULL),
('C170', 'C', 3, 'C100', 29, 'ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)', 28, 'QUANT_BC_PIS', 'Quantidade – Base de cálculo PIS', 'N', NULL, 'N', 3, 'OC', 'OC', '020', NULL),
('C170', 'C', 3, 'C100', 29, 'ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)', 29, 'ALIQ_PIS_QUANT', 'Alíquota do PIS (em reais)', 'N', NULL, 'N', 4, 'OC', 'OC', '020', NULL),
('C170', 'C', 3, 'C100', 29, 'ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)', 30, 'VL_PIS', 'Valor do PIS', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C170', 'C', 3, 'C100', 29, 'ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)', 31, 'CST_COFINS', 'Código da Situação Tributária referente ao', 'N', 2, 'S', NULL, 'OC', 'OC', '020', NULL),
('C170', 'C', 3, 'C100', 29, 'ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)', 32, 'VL_BC_COFINS', 'Valor da base de cálculo da COFINS', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C170', 'C', 3, 'C100', 29, 'ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)', 33, 'ALIQ_COFINS_PERC', 'Alíquota do COFINS (em percentual)', 'N', 8, 'N', 4, 'OC', 'OC', '020', NULL),
('C170', 'C', 3, 'C100', 29, 'ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)', 34, 'QUANT_BC_COFINS', 'Quantidade – Base de cálculo COFINS', 'N', NULL, 'N', 3, 'OC', 'OC', '020', NULL),
('C170', 'C', 3, 'C100', 29, 'ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)', 35, 'ALIQ_COFINS_QUANT', 'Alíquota da COFINS (em reais)', 'N', NULL, 'N', 4, 'OC', 'OC', '020', NULL),
('C170', 'C', 3, 'C100', 29, 'ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)', 36, 'VL_COFINS', 'Valor da COFINS', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C170', 'C', 3, 'C100', 29, 'ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)', 37, 'COD_CTA', 'Código da conta analítica contábil', 'C', NULL, 'N', NULL, 'OC', 'OC', '020', NULL),
('C170', 'C', 3, 'C100', 29, 'ITENS DO DOCUMENTO (CÓDIGO 01, 1B, 04 e 55)', 38, 'VL_ABAT_NT', 'Valor do abatimento não tributado e não', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL);
-- C176 RESSARCIMENTO DE ICMS E FUNDO DE COMBATE À POBREZA (FCP) EM OPERAÇÕES COM SUBSTITUIÇÃO TRIBUTÁRIA (CÓDIGO 01, 55)
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('C176', 'C', 4, 'C170', 30, 'RESSARCIMENTO DE ICMS E FUNDO DE COMBATE À POBREZA (FCP) EM OPERAÇÕES COM SUBSTITUIÇÃO TRIBUTÁRIA (CÓDIGO 01, 55)', 1, 'REG', 'Texto fixo contendo "C176”', 'C', 4, 'N', NULL, 'N', 'O', '020', NULL),
('C176', 'C', 4, 'C170', 30, 'RESSARCIMENTO DE ICMS E FUNDO DE COMBATE À POBREZA (FCP) EM OPERAÇÕES COM SUBSTITUIÇÃO TRIBUTÁRIA (CÓDIGO 01, 55)', 2, 'COD_MOD_ULT_E', 'Código do modelo do documento fiscal', 'C', 2, 'S', NULL, 'N', 'O', '020', NULL),
('C176', 'C', 4, 'C170', 30, 'RESSARCIMENTO DE ICMS E FUNDO DE COMBATE À POBREZA (FCP) EM OPERAÇÕES COM SUBSTITUIÇÃO TRIBUTÁRIA (CÓDIGO 01, 55)', 3, 'NUM_DOC_ULT_E', 'Número do documento fiscal relativa a', 'N', 9, 'N', NULL, 'N', 'O', '020', NULL),
('C176', 'C', 4, 'C170', 30, 'RESSARCIMENTO DE ICMS E FUNDO DE COMBATE À POBREZA (FCP) EM OPERAÇÕES COM SUBSTITUIÇÃO TRIBUTÁRIA (CÓDIGO 01, 55)', 4, 'SER_ULT_E', 'Série do documento fiscal relativa a última', 'C', 3, 'N', NULL, 'N', 'OC', '020', NULL),
('C176', 'C', 4, 'C170', 30, 'RESSARCIMENTO DE ICMS E FUNDO DE COMBATE À POBREZA (FCP) EM OPERAÇÕES COM SUBSTITUIÇÃO TRIBUTÁRIA (CÓDIGO 01, 55)', 5, 'DT_ULT_E', 'Data relativa a última entrada da mercadoria', 'N', 8, 'S', NULL, 'N', 'O', '020', NULL),
('C176', 'C', 4, 'C170', 30, 'RESSARCIMENTO DE ICMS E FUNDO DE COMBATE À POBREZA (FCP) EM OPERAÇÕES COM SUBSTITUIÇÃO TRIBUTÁRIA (CÓDIGO 01, 55)', 6, 'COD_PART_ULT_E', 'Código do participante (do emitente do', 'C', 60, 'N', NULL, 'N', 'O', '020', NULL),
('C176', 'C', 4, 'C170', 30, 'RESSARCIMENTO DE ICMS E FUNDO DE COMBATE À POBREZA (FCP) EM OPERAÇÕES COM SUBSTITUIÇÃO TRIBUTÁRIA (CÓDIGO 01, 55)', 7, 'QUANT_ULT_E', 'Quantidade do item relativa a última entrada', 'N', NULL, 'N', 3, 'N', 'O', '020', NULL),
('C176', 'C', 4, 'C170', 30, 'RESSARCIMENTO DE ICMS E FUNDO DE COMBATE À POBREZA (FCP) EM OPERAÇÕES COM SUBSTITUIÇÃO TRIBUTÁRIA (CÓDIGO 01, 55)', 8, 'VL_UNIT_ULT_E', 'Valor unitário da mercadoria constante na', 'N', NULL, 'N', 3, 'N', 'O', '020', NULL),
('C176', 'C', 4, 'C170', 30, 'RESSARCIMENTO DE ICMS E FUNDO DE COMBATE À POBREZA (FCP) EM OPERAÇÕES COM SUBSTITUIÇÃO TRIBUTÁRIA (CÓDIGO 01, 55)', 9, 'VL_UNIT_BC_ST', 'Valor unitário da base de cálculo do imposto', 'N', NULL, 'N', 3, 'N', 'O', '020', NULL),
('C176', 'C', 4, 'C170', 30, 'RESSARCIMENTO DE ICMS E FUNDO DE COMBATE À POBREZA (FCP) EM OPERAÇÕES COM SUBSTITUIÇÃO TRIBUTÁRIA (CÓDIGO 01, 55)', 10, 'CHAVE_NFE_ULT_E', 'Número completo da chave da NFe relativo', 'C', 44, 'S', NULL, 'N', 'OC', '020', NULL),
('C176', 'C', 4, 'C170', 30, 'RESSARCIMENTO DE ICMS E FUNDO DE COMBATE À POBREZA (FCP) EM OPERAÇÕES COM SUBSTITUIÇÃO TRIBUTÁRIA (CÓDIGO 01, 55)', 11, 'NUM_ITEM_ULT_E', 'Número sequencial do item na NF entrada', 'N', 3, 'N', NULL, 'N', 'OC', '020', NULL),
('C176', 'C', 4, 'C170', 30, 'RESSARCIMENTO DE ICMS E FUNDO DE COMBATE À POBREZA (FCP) EM OPERAÇÕES COM SUBSTITUIÇÃO TRIBUTÁRIA (CÓDIGO 01, 55)', 12, 'VL_UNIT_BC_ICMS_ULT_E', 'Valor unitário da base de cálculo da', 'N', NULL, 'N', 2, 'N', 'O', '020', NULL),
('C176', 'C', 4, 'C170', 30, 'RESSARCIMENTO DE ICMS E FUNDO DE COMBATE À POBREZA (FCP) EM OPERAÇÕES COM SUBSTITUIÇÃO TRIBUTÁRIA (CÓDIGO 01, 55)', 13, 'ALIQ_ICMS_ULT_E', 'Alíquota do ICMS aplicável à última entrada', 'N', NULL, 'N', 2, 'N', 'O', '020', NULL),
('C176', 'C', 4, 'C170', 30, 'RESSARCIMENTO DE ICMS E FUNDO DE COMBATE À POBREZA (FCP) EM OPERAÇÕES COM SUBSTITUIÇÃO TRIBUTÁRIA (CÓDIGO 01, 55)', 14, 'VL_UNIT_LIMITE_BC_ICMS_ULT_E', 'Valor unitário da base de cálculo do ICMS', 'N', NULL, 'N', 2, 'N', 'O', '020', NULL),
('C176', 'C', 4, 'C170', 30, 'RESSARCIMENTO DE ICMS E FUNDO DE COMBATE À POBREZA (FCP) EM OPERAÇÕES COM SUBSTITUIÇÃO TRIBUTÁRIA (CÓDIGO 01, 55)', 15, 'VL_UNIT_ICMS_ULT_E', 'Valor unitário do crédito de ICMS sobre', 'N', NULL, 'N', 3, 'N', 'O', '020', NULL),
('C176', 'C', 4, 'C170', 30, 'RESSARCIMENTO DE ICMS E FUNDO DE COMBATE À POBREZA (FCP) EM OPERAÇÕES COM SUBSTITUIÇÃO TRIBUTÁRIA (CÓDIGO 01, 55)', 16, 'ALIQ_ST_ULT_E', 'Alíquota do ICMS ST relativa à última', 'N', NULL, 'N', 2, 'N', 'OC', '020', NULL),
('C176', 'C', 4, 'C170', 30, 'RESSARCIMENTO DE ICMS E FUNDO DE COMBATE À POBREZA (FCP) EM OPERAÇÕES COM SUBSTITUIÇÃO TRIBUTÁRIA (CÓDIGO 01, 55)', 17, 'VL_UNIT_RES', 'Valor unitário do ressarcimento (parcial ou', 'N', NULL, 'N', 3, 'N', 'OC', '020', NULL),
('C176', 'C', 4, 'C170', 30, 'RESSARCIMENTO DE ICMS E FUNDO DE COMBATE À POBREZA (FCP) EM OPERAÇÕES COM SUBSTITUIÇÃO TRIBUTÁRIA (CÓDIGO 01, 55)', 18, 'COD_RESP_RET', 'Código que indica o responsável pela', 'N', 1, 'S', NULL, 'N', 'OC', '020', NULL),
('C176', 'C', 4, 'C170', 30, 'RESSARCIMENTO DE ICMS E FUNDO DE COMBATE À POBREZA (FCP) EM OPERAÇÕES COM SUBSTITUIÇÃO TRIBUTÁRIA (CÓDIGO 01, 55)', 19, 'COD_MOT_RES', 'Código do motivo do ressarcimento', 'N', 1, 'S', NULL, 'N', 'OC', '020', NULL),
('C176', 'C', 4, 'C170', 30, 'RESSARCIMENTO DE ICMS E FUNDO DE COMBATE À POBREZA (FCP) EM OPERAÇÕES COM SUBSTITUIÇÃO TRIBUTÁRIA (CÓDIGO 01, 55)', 20, 'CHAVE_NFE_RET', 'Número completo da chave da NF-e emitida', 'C', 44, 'S', NULL, 'N', 'OC', '020', NULL),
('C176', 'C', 4, 'C170', 30, 'RESSARCIMENTO DE ICMS E FUNDO DE COMBATE À POBREZA (FCP) EM OPERAÇÕES COM SUBSTITUIÇÃO TRIBUTÁRIA (CÓDIGO 01, 55)', 21, 'COD_PART_NFE_RET', 'Código do participante do emitente da NF-e', 'C', 60, 'N', NULL, 'N', 'OC', '020', NULL),
('C176', 'C', 4, 'C170', 30, 'RESSARCIMENTO DE ICMS E FUNDO DE COMBATE À POBREZA (FCP) EM OPERAÇÕES COM SUBSTITUIÇÃO TRIBUTÁRIA (CÓDIGO 01, 55)', 22, 'SER_NFE_RET', 'Série da NF-e em que houve a retenção do', 'C', 3, 'N', NULL, 'N', 'OC', '020', NULL),
('C176', 'C', 4, 'C170', 30, 'RESSARCIMENTO DE ICMS E FUNDO DE COMBATE À POBREZA (FCP) EM OPERAÇÕES COM SUBSTITUIÇÃO TRIBUTÁRIA (CÓDIGO 01, 55)', 23, 'NUM_NFE_RET', 'Número da NF-e em que houve a retenção', 'N', 9, 'N', NULL, 'N', 'OC', '020', NULL),
('C176', 'C', 4, 'C170', 30, 'RESSARCIMENTO DE ICMS E FUNDO DE COMBATE À POBREZA (FCP) EM OPERAÇÕES COM SUBSTITUIÇÃO TRIBUTÁRIA (CÓDIGO 01, 55)', 24, 'ITEM_NFE_RET', 'Número sequencial do item na NF-e em que', 'N', 3, 'N', NULL, 'N', 'OC', '020', NULL),
('C176', 'C', 4, 'C170', 30, 'RESSARCIMENTO DE ICMS E FUNDO DE COMBATE À POBREZA (FCP) EM OPERAÇÕES COM SUBSTITUIÇÃO TRIBUTÁRIA (CÓDIGO 01, 55)', 25, 'COD_DA', 'Código do modelo do documento de', 'C', 1, 'S', NULL, 'N', 'OC', '020', NULL),
('C176', 'C', 4, 'C170', 30, 'RESSARCIMENTO DE ICMS E FUNDO DE COMBATE À POBREZA (FCP) EM OPERAÇÕES COM SUBSTITUIÇÃO TRIBUTÁRIA (CÓDIGO 01, 55)', 26, 'NUM_DA', 'Número do documento de arrecadação', 'C', NULL, 'N', NULL, 'N', 'OC', '020', NULL),
('C176', 'C', 4, 'C170', 30, 'RESSARCIMENTO DE ICMS E FUNDO DE COMBATE À POBREZA (FCP) EM OPERAÇÕES COM SUBSTITUIÇÃO TRIBUTÁRIA (CÓDIGO 01, 55)', 27, 'VL_UNIT_RES_FCP_ST', 'Valor unitário do ressarcimento (parcial ou', 'N', NULL, 'N', 3, 'N', 'OC', '020', NULL);
-- C190 REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 01, 1B, 04, 55 e 65)
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('C190', 'C', 3, 'C100', 31, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 01, 1B, 04, 55 e 65)', 1, 'REG', 'Texto fixo contendo "C190"', 'C', 4, 'N', NULL, 'O', 'O', '020', NULL),
('C190', 'C', 3, 'C100', 31, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 01, 1B, 04, 55 e 65)', 2, 'CST_ICMS', 'Código da Situação Tributária, conforme a', 'N', 3, 'S', NULL, 'O', 'O', '020', NULL),
('C190', 'C', 3, 'C100', 31, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 01, 1B, 04, 55 e 65)', 3, 'CFOP', 'Código Fiscal de Operação e Prestação do', 'N', 4, 'S', NULL, 'O', 'O', '020', NULL),
('C190', 'C', 3, 'C100', 31, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 01, 1B, 04, 55 e 65)', 4, 'ALIQ_ICMS', 'Alíquota do ICMS', 'N', 6, 'N', 2, 'OC', 'OC', '020', NULL),
('C190', 'C', 3, 'C100', 31, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 01, 1B, 04, 55 e 65)', 5, 'VL_OPR', 'Valor da operação na combinação de', 'N', NULL, 'N', 2, 'O', 'O', '020', NULL),
('C190', 'C', 3, 'C100', 31, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 01, 1B, 04, 55 e 65)', 6, 'VL_BC_ICMS', 'Parcela correspondente ao "Valor da base de', 'N', NULL, 'N', 2, 'O', 'O', '020', NULL),
('C190', 'C', 3, 'C100', 31, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 01, 1B, 04, 55 e 65)', 7, 'VL_ICMS', 'Parcela correspondente ao "Valor do ICMS",', 'N', NULL, 'N', 2, 'O', 'O', '020', NULL),
('C190', 'C', 3, 'C100', 31, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 01, 1B, 04, 55 e 65)', 8, 'VL_BC_ICMS_ST', 'Parcela correspondente ao "Valor da base de', 'N', NULL, 'N', 2, 'O', 'O', '020', NULL),
('C190', 'C', 3, 'C100', 31, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 01, 1B, 04, 55 e 65)', 9, 'VL_ICMS_ST', 'Parcela correspondente ao valor', 'N', NULL, 'N', 2, 'O', 'O', '020', NULL),
('C190', 'C', 3, 'C100', 31, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 01, 1B, 04, 55 e 65)', 10, 'VL_RED_BC', 'Valor não tributado em função da redução da', 'N', NULL, 'N', 2, 'O', 'O', '020', NULL),
('C190', 'C', 3, 'C100', 31, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 01, 1B, 04, 55 e 65)', 11, 'VL_IPI', 'Parcela correspondente ao "Valor do IPI"', 'N', NULL, 'N', 2, 'O', 'O', '020', NULL),
('C190', 'C', 3, 'C100', 31, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 01, 1B, 04, 55 e 65)', 12, 'COD_OBS', 'Código da observação do lançamento fiscal', 'C', 6, 'N', NULL, 'OC', 'OC', '020', NULL);
-- C191 INFORMAÇÕES DO FUNDO DE COMBATE À POBREZA – FCP – NA NF-e (CÓDIGO 55) E NA NFC-e (CÓDIGO 65)
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('C191', 'C', 4, 'C190', 32, 'INFORMAÇÕES DO FUNDO DE COMBATE À POBREZA – FCP – NA NF-e (CÓDIGO 55) E NA NFC-e (CÓDIGO 65)', 1, 'REG', 'Texto fixo contendo "C191"', 'C', 4, 'N', NULL, 'O', 'O', '020', NULL),
('C191', 'C', 4, 'C190', 32, 'INFORMAÇÕES DO FUNDO DE COMBATE À POBREZA – FCP – NA NF-e (CÓDIGO 55) E NA NFC-e (CÓDIGO 65)', 2, 'VL_FCP_OP', 'Valor do FCP vinculado à operação própria', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C191', 'C', 4, 'C190', 32, 'INFORMAÇÕES DO FUNDO DE COMBATE À POBREZA – FCP – NA NF-e (CÓDIGO 55) E NA NFC-e (CÓDIGO 65)', 3, 'VL_FCP_ST', 'Valor do FCP vinculado à operação de substituição tributária', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C191', 'C', 4, 'C190', 32, 'INFORMAÇÕES DO FUNDO DE COMBATE À POBREZA – FCP – NA NF-e (CÓDIGO 55) E NA NFC-e (CÓDIGO 65)', 4, 'VL_FCP_RET', 'Valor do FCP retido anteriormente nas operações com substituição tributária', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL);
-- C195 OBSERVAÇÕES DO LANÇAMENTO FISCAL (CÓDIGO 01, 1B, 04, 55 E 65)
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('C195', 'C', 3, 'C100', 33, 'OBSERVAÇÕES DO LANÇAMENTO FISCAL (CÓDIGO 01, 1B, 04, 55 E 65)', 1, 'REG', 'Texto fixo contendo "C195"', 'C', 4, 'N', NULL, 'O', 'O', '020', NULL),
('C195', 'C', 3, 'C100', 33, 'OBSERVAÇÕES DO LANÇAMENTO FISCAL (CÓDIGO 01, 1B, 04, 55 E 65)', 2, 'COD_OBS', 'Código da observação do lançamento fiscal (campo 02 do', 'C', 6, 'N', NULL, 'O', 'O', '020', NULL),
('C195', 'C', 3, 'C100', 33, 'OBSERVAÇÕES DO LANÇAMENTO FISCAL (CÓDIGO 01, 1B, 04, 55 E 65)', 3, 'TXT_COMPL', 'Descrição complementar do código de observação.', 'C', NULL, 'N', NULL, 'OC', 'OC', '020', NULL);
-- C197 OUTRAS OBRIGAÇÕES TRIBUTÁRIAS, AJUSTES E INFORMAÇÕES DE VALORES PROVENIENTES DE DOCUMENTO FISCAL
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('C197', 'C', 4, 'C195', 34, 'OUTRAS OBRIGAÇÕES TRIBUTÁRIAS, AJUSTES E INFORMAÇÕES DE VALORES PROVENIENTES DE DOCUMENTO FISCAL', 1, 'REG', 'Texto fixo contendo "C197"', 'C', 4, 'N', NULL, 'O', 'O', '020', NULL),
('C197', 'C', 4, 'C195', 34, 'OUTRAS OBRIGAÇÕES TRIBUTÁRIAS, AJUSTES E INFORMAÇÕES DE VALORES PROVENIENTES DE DOCUMENTO FISCAL', 2, 'COD_AJ', 'Código dos ajustes/benefício/incentivo, conforme', 'C', 10, 'S', NULL, 'O', 'O', '020', NULL),
('C197', 'C', 4, 'C195', 34, 'OUTRAS OBRIGAÇÕES TRIBUTÁRIAS, AJUSTES E INFORMAÇÕES DE VALORES PROVENIENTES DE DOCUMENTO FISCAL', 3, 'DESCR_COMPL_AJ', 'Descrição complementar do ajuste do documento', 'C', NULL, 'N', NULL, 'OC', 'OC', '020', NULL),
('C197', 'C', 4, 'C195', 34, 'OUTRAS OBRIGAÇÕES TRIBUTÁRIAS, AJUSTES E INFORMAÇÕES DE VALORES PROVENIENTES DE DOCUMENTO FISCAL', 4, 'COD_ITEM', 'Código do item (campo 02 do Registro 0200)', 'C', 60, 'N', NULL, 'OC', 'OC', '020', NULL),
('C197', 'C', 4, 'C195', 34, 'OUTRAS OBRIGAÇÕES TRIBUTÁRIAS, AJUSTES E INFORMAÇÕES DE VALORES PROVENIENTES DE DOCUMENTO FISCAL', 5, 'VL_BC_ICMS', 'Base de cálculo do ICMS ou do ICMS ST', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C197', 'C', 4, 'C195', 34, 'OUTRAS OBRIGAÇÕES TRIBUTÁRIAS, AJUSTES E INFORMAÇÕES DE VALORES PROVENIENTES DE DOCUMENTO FISCAL', 6, 'ALIQ_ICMS', 'Alíquota do ICMS', 'N', 6, 'N', 2, 'OC', 'OC', '020', NULL),
('C197', 'C', 4, 'C195', 34, 'OUTRAS OBRIGAÇÕES TRIBUTÁRIAS, AJUSTES E INFORMAÇÕES DE VALORES PROVENIENTES DE DOCUMENTO FISCAL', 7, 'VL_ICMS', 'Valor do ICMS ou do ICMS ST', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C197', 'C', 4, 'C195', 34, 'OUTRAS OBRIGAÇÕES TRIBUTÁRIAS, AJUSTES E INFORMAÇÕES DE VALORES PROVENIENTES DE DOCUMENTO FISCAL', 8, 'VL_OUTROS', 'Outros valores', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C197', 'C', 4, 'C195', 34, 'OUTRAS OBRIGAÇÕES TRIBUTÁRIAS, AJUSTES E INFORMAÇÕES DE VALORES PROVENIENTES DE DOCUMENTO FISCAL', 9, 'IND_BENEFICIO', 'Indicador de benefício fiscal (repercussão econômica, art. 385, V, da LC 214/2025)', 'N', 1, 'N', NULL, 'OC', 'OC', '021', NULL);
-- C500 NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 1, 'REG', 'Texto fixo contendo "C500"', 'C', 4, 'N', NULL, 'O', 'O', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 2, 'IND_OPER', 'Indicador do tipo de operação', 'C', 1, 'S', NULL, 'O', 'O', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 3, 'IND_EMIT', 'Indicador do emitente do documento', 'C', 1, 'S', NULL, 'O', 'O', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 4, 'COD_PART', 'Código do participante (campo 02 do', 'C', 60, 'N', NULL, 'O', 'O', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 5, 'COD_MOD', 'Código do modelo do documento fiscal,', 'C', 2, 'S', NULL, 'O', 'O', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 6, 'COD_SIT', 'Código da situação do documento fiscal,', 'N', 2, 'S', NULL, 'O', 'O', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 7, 'SER', 'Série do documento fiscal', 'C', 4, 'N', NULL, 'OC', 'OC', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 8, 'SUB', 'Subsérie do documento fiscal', 'N', 3, 'N', NULL, 'OC', 'OC', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 9, 'COD_CONS', '- Código de classe de consumo de energia', 'C', 2, 'S', NULL, 'OC', 'OC', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 10, 'NUM_DOC', 'Número do documento fiscal', 'N', 9, 'N', NULL, 'O', 'O', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 11, 'DT_DOC', 'Data da emissão do documento fiscal', 'N', 8, 'S', NULL, 'O', 'O', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 12, 'DT_E_S', 'Data da entrada ou da saída', 'N', 8, 'S', NULL, 'O', 'O', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 13, 'VL_DOC', 'Valor total do documento fiscal', 'N', NULL, 'N', 2, 'O', 'O', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 14, 'VL_DESC', 'Valor total do desconto', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 15, 'VL_FORN', 'Valor total fornecido/consumido', 'N', NULL, 'N', 2, 'O', 'O', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 16, 'VL_SERV_NT', 'Valor total dos serviços não-tributados', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 17, 'VL_TERC', 'Valor total cobrado em nome de terceiros', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 18, 'VL_DA', 'Valor total de despesas acessórias', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 19, 'VL_BC_ICMS', 'Valor acumulado da base de cálculo do', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 20, 'VL_ICMS', 'Valor acumulado do ICMS', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 21, 'VL_BC_ICMS_ST', 'Valor acumulado da base de cálculo do', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 22, 'VL_ICMS_ST', 'Valor acumulado do ICMS retido por', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 23, 'COD_INF', 'Código da informação complementar do', 'C', 6, 'N', NULL, 'OC', 'OC', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 24, 'VL_PIS', 'Valor do PIS', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 25, 'VL_COFINS', 'Valor da COFINS', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 26, 'TP_LIGACAO', 'LIGACAO Código de tipo de Ligação', 'N', 1, 'S', NULL, 'OC', 'OC', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 27, 'COD_GRUPO_TENSAO', 'Código de grupo de tensão', 'C', 2, 'S', NULL, 'OC', 'OC', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 28, 'CHV_DOCE', 'Chave da Nota Fiscal de Energia Elétrica Eletrônica', 'C', 44, 'S', NULL, 'OC', 'OC', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 29, 'FIN_DOCE', 'Finalidade da emissão do documento eletrônico', 'N', 1, 'S', NULL, 'OC', 'OC', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 30, 'CHV_DOCE_REF', 'Chave da nota referenciada', 'C', 44, 'S', NULL, 'OC', 'OC', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 31, 'IND_DEST', 'Indicador do Destinatário/Acessante', 'N', 1, 'S', NULL, 'N', 'O', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 32, 'COD_MUN_DEST', 'Código do município do destinatário conforme a tabela do IBGE', 'N', 7, 'S', NULL, 'N', 'O', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 33, 'COD_CTA', 'Código da conta analítica contábil debitada/creditada', 'C', NULL, 'N', NULL, 'OC', 'OC', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 34, 'COD_MOD_DOC_REF', 'Código do modelo do documento fiscal referenciado', 'N', 2, 'S', NULL, 'OC', 'OC', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 35, 'HASH_DOC_REF', 'Código de autenticação digital do registro', 'C', 32, 'N', NULL, 'OC', 'OC', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 36, 'SER_DOC_REF', 'Série do documento fiscal referenciado', 'C', 4, 'N', NULL, 'OC', 'OC', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 37, 'NUM_DOC_REF', 'Número do documento fiscal referenciado', 'N', 9, 'N', NULL, 'OC', 'OC', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 38, 'MES_DOC_REF', 'Mês e ano da emissão do documento fiscal referenciado', 'N', 6, 'S', NULL, 'OC', 'OC', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 39, 'ENER_INJET', 'Energia injetada', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C500', 'C', 2, 'C001', 35, 'NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA ELETRÔNICA – NF3e (CÓDIGO 66), NOTA', 40, 'OUTRAS_DED', 'Outras deduções', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL);
-- C590 REGISTRO ANALÍTICO DO DOCUMENTO – NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('C590', 'C', 3, 'C500', 36, 'REGISTRO ANALÍTICO DO DOCUMENTO – NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA', 1, 'REG', 'Texto fixo contendo "C590"', 'C', 4, 'N', NULL, 'O', 'O', '020', NULL),
('C590', 'C', 3, 'C500', 36, 'REGISTRO ANALÍTICO DO DOCUMENTO – NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA', 2, 'CST_ICMS', 'Código da Situação Tributária, conforme a', 'N', 3, 'S', NULL, 'O', 'O', '020', NULL),
('C590', 'C', 3, 'C500', 36, 'REGISTRO ANALÍTICO DO DOCUMENTO – NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA', 3, 'CFOP', 'Código Fiscal de Operação e Prestação do', 'N', 4, 'S', NULL, 'O', 'O', '020', NULL),
('C590', 'C', 3, 'C500', 36, 'REGISTRO ANALÍTICO DO DOCUMENTO – NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA', 4, 'ALIQ_ICMS', 'Alíquota do ICMS', 'N', 6, 'N', 2, 'OC', 'OC', '020', NULL),
('C590', 'C', 3, 'C500', 36, 'REGISTRO ANALÍTICO DO DOCUMENTO – NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA', 5, 'VL_OPR', 'Valor da operação correspondente à', 'N', NULL, 'N', 2, 'O', 'O', '020', NULL),
('C590', 'C', 3, 'C500', 36, 'REGISTRO ANALÍTICO DO DOCUMENTO – NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA', 6, 'VL_BC_ICMS', 'Parcela correspondente ao "Valor da base de cálculo', 'N', NULL, 'N', 2, 'OC', 'O', '020', NULL),
('C590', 'C', 3, 'C500', 36, 'REGISTRO ANALÍTICO DO DOCUMENTO – NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA', 7, 'VL_ICMS', 'Parcela correspondente ao "Valor do ICMS"', 'N', NULL, 'N', 2, 'OC', 'O', '020', NULL),
('C590', 'C', 3, 'C500', 36, 'REGISTRO ANALÍTICO DO DOCUMENTO – NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA', 8, 'VL_BC_ICMS_ST', 'Parcela correspondente ao "Valor da base de', 'N', NULL, 'N', 2, 'OC', 'O', '020', NULL),
('C590', 'C', 3, 'C500', 36, 'REGISTRO ANALÍTICO DO DOCUMENTO – NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA', 9, 'VL_ICMS_ST', 'Parcela correspondente ao valor', 'N', NULL, 'N', 2, 'OC', 'O', '020', NULL),
('C590', 'C', 3, 'C500', 36, 'REGISTRO ANALÍTICO DO DOCUMENTO – NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA', 10, 'VL_RED_BC', 'Valor não tributado em função da redução da', 'N', NULL, 'N', 2, 'OC', 'O', '020', NULL),
('C590', 'C', 3, 'C500', 36, 'REGISTRO ANALÍTICO DO DOCUMENTO – NOTA FISCAL/CONTA DE ENERGIA ELÉTRICA (CÓDIGO 06), NOTA FISCAL DE ENERGIA ELÉTRICA', 11, 'COD_OBS', 'Código da observação do lançamento fiscal', 'C', 6, 'N', NULL, 'OC', 'OC', '020', NULL);
-- C591 INFORMAÇÕES DO FUNDO DE COMBATE À POBREZA – FCP NA NF3e (CÓDIGO 66) E NFGÁS (CÓDIGO 76)
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('C591', 'C', 4, 'C590', 37, 'INFORMAÇÕES DO FUNDO DE COMBATE À POBREZA – FCP NA NF3e (CÓDIGO 66) E NFGÁS (CÓDIGO 76)', 1, 'REG', 'exto fixo contendo "C591" REG', 'C', 4, 'N', NULL, 'O', 'O', '020', NULL),
('C591', 'C', 4, 'C590', 37, 'INFORMAÇÕES DO FUNDO DE COMBATE À POBREZA – FCP NA NF3e (CÓDIGO 66) E NFGÁS (CÓDIGO 76)', 2, 'VL_FCP_OP', 'operação própria, na combinação de CST_ICMS, CFOP e', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('C591', 'C', 4, 'C590', 37, 'INFORMAÇÕES DO FUNDO DE COMBATE À POBREZA – FCP NA NF3e (CÓDIGO 66) E NFGÁS (CÓDIGO 76)', 3, 'VL_FCP_ST', 'operação de substituição tributária, na combinação de', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL);
-- C990 ENCERRAMENTO DO BLOCO C
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('C990', 'C', 1, '0000', 38, 'ENCERRAMENTO DO BLOCO C', 1, 'REG', 'Texto fixo contendo "C990"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('C990', 'C', 1, '0000', 38, 'ENCERRAMENTO DO BLOCO C', 2, 'QTD_LIN_C', 'Quantidade total de linhas do Bloco C', 'N', NULL, 'N', NULL, 'O', NULL, '020', NULL);
-- D001 ABERTURA DO BLOCO D
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('D001', 'D', 1, '0000', 39, 'ABERTURA DO BLOCO D', 1, 'REG', 'Texto fixo contendo "D001"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('D001', 'D', 1, '0000', 39, 'ABERTURA DO BLOCO D', 2, 'IND_MOV', 'Indicador de movimento', 'C', 1, 'N', NULL, 'O', NULL, '020', NULL);
-- D100 NOTA FISCAL DE SERVIÇO DE TRANSPORTE (CÓDIGO 07) E CONHECIMENTOS DE TRANSPORTE RODOVIÁRIO DE CARGAS (CÓDIGO 08),
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('D100', 'D', 2, 'D001', 40, 'NOTA FISCAL DE SERVIÇO DE TRANSPORTE (CÓDIGO 07) E CONHECIMENTOS DE TRANSPORTE RODOVIÁRIO DE CARGAS (CÓDIGO 08),', 1, 'REG', 'Texto fixo contendo "D100"', 'C', 4, 'N', NULL, 'O', 'O', '020', NULL),
('D100', 'D', 2, 'D001', 40, 'NOTA FISCAL DE SERVIÇO DE TRANSPORTE (CÓDIGO 07) E CONHECIMENTOS DE TRANSPORTE RODOVIÁRIO DE CARGAS (CÓDIGO 08),', 2, 'IND_OPER', 'Indicador do tipo de operação', 'C', 1, 'S', NULL, 'O', 'O', '020', NULL),
('D100', 'D', 2, 'D001', 40, 'NOTA FISCAL DE SERVIÇO DE TRANSPORTE (CÓDIGO 07) E CONHECIMENTOS DE TRANSPORTE RODOVIÁRIO DE CARGAS (CÓDIGO 08),', 3, 'IND_EMIT', 'Indicador do emitente do documento fiscal', 'C', 1, 'S', NULL, 'O', 'O', '020', NULL),
('D100', 'D', 2, 'D001', 40, 'NOTA FISCAL DE SERVIÇO DE TRANSPORTE (CÓDIGO 07) E CONHECIMENTOS DE TRANSPORTE RODOVIÁRIO DE CARGAS (CÓDIGO 08),', 4, 'COD_PART', 'Código do participante (campo 02 do Registro 0150)', 'C', 60, 'N', NULL, 'O', 'O', '020', NULL),
('D100', 'D', 2, 'D001', 40, 'NOTA FISCAL DE SERVIÇO DE TRANSPORTE (CÓDIGO 07) E CONHECIMENTOS DE TRANSPORTE RODOVIÁRIO DE CARGAS (CÓDIGO 08),', 5, 'COD_MOD', 'Código do modelo do documento fiscal, conforme a', 'C', 2, 'S', NULL, 'O', 'O', '020', NULL),
('D100', 'D', 2, 'D001', 40, 'NOTA FISCAL DE SERVIÇO DE TRANSPORTE (CÓDIGO 07) E CONHECIMENTOS DE TRANSPORTE RODOVIÁRIO DE CARGAS (CÓDIGO 08),', 6, 'COD_SIT', 'Código da situação do documento fiscal, conforme a', 'N', 2, 'S', NULL, 'O', 'O', '020', NULL),
('D100', 'D', 2, 'D001', 40, 'NOTA FISCAL DE SERVIÇO DE TRANSPORTE (CÓDIGO 07) E CONHECIMENTOS DE TRANSPORTE RODOVIÁRIO DE CARGAS (CÓDIGO 08),', 7, 'SER', 'Série do documento fiscal', 'C', 4, 'N', NULL, 'OC', 'OC', '020', NULL),
('D100', 'D', 2, 'D001', 40, 'NOTA FISCAL DE SERVIÇO DE TRANSPORTE (CÓDIGO 07) E CONHECIMENTOS DE TRANSPORTE RODOVIÁRIO DE CARGAS (CÓDIGO 08),', 8, 'SUB', 'Subsérie do documento fiscal', 'C', 3, 'N', NULL, 'OC', 'OC', '020', NULL),
('D100', 'D', 2, 'D001', 40, 'NOTA FISCAL DE SERVIÇO DE TRANSPORTE (CÓDIGO 07) E CONHECIMENTOS DE TRANSPORTE RODOVIÁRIO DE CARGAS (CÓDIGO 08),', 9, 'NUM_DOC', 'Número do documento fiscal', 'N', 9, 'N', NULL, 'O', 'O', '020', NULL),
('D100', 'D', 2, 'D001', 40, 'NOTA FISCAL DE SERVIÇO DE TRANSPORTE (CÓDIGO 07) E CONHECIMENTOS DE TRANSPORTE RODOVIÁRIO DE CARGAS (CÓDIGO 08),', 10, 'CHV_CTE', 'Chave do Conhecimento de Transporte Eletrônico ou', 'C', 44, 'S', NULL, 'OC', 'OC', '020', NULL),
('D100', 'D', 2, 'D001', 40, 'NOTA FISCAL DE SERVIÇO DE TRANSPORTE (CÓDIGO 07) E CONHECIMENTOS DE TRANSPORTE RODOVIÁRIO DE CARGAS (CÓDIGO 08),', 11, 'DT_DOC', 'Data da emissão do documento fiscal', 'N', 8, 'S', NULL, 'O', 'O', '020', NULL),
('D100', 'D', 2, 'D001', 40, 'NOTA FISCAL DE SERVIÇO DE TRANSPORTE (CÓDIGO 07) E CONHECIMENTOS DE TRANSPORTE RODOVIÁRIO DE CARGAS (CÓDIGO 08),', 12, 'DT_A_P', 'Data da aquisição ou da prestação do serviço', 'N', 8, 'S', NULL, 'O', 'OC', '020', NULL),
('D100', 'D', 2, 'D001', 40, 'NOTA FISCAL DE SERVIÇO DE TRANSPORTE (CÓDIGO 07) E CONHECIMENTOS DE TRANSPORTE RODOVIÁRIO DE CARGAS (CÓDIGO 08),', 13, 'TP_CTE', '-e Tipo de Conhecimento de Transporte Eletrônico', 'N', 1, 'S', NULL, 'OC', 'OC', '020', NULL),
('D100', 'D', 2, 'D001', 40, 'NOTA FISCAL DE SERVIÇO DE TRANSPORTE (CÓDIGO 07) E CONHECIMENTOS DE TRANSPORTE RODOVIÁRIO DE CARGAS (CÓDIGO 08),', 14, 'CHV_CTE_REF', 'Chave do Documento Eletrônico Substituído', 'C', 44, 'S', NULL, 'OC', 'OC', '020', NULL),
('D100', 'D', 2, 'D001', 40, 'NOTA FISCAL DE SERVIÇO DE TRANSPORTE (CÓDIGO 07) E CONHECIMENTOS DE TRANSPORTE RODOVIÁRIO DE CARGAS (CÓDIGO 08),', 15, 'VL_DOC', 'Valor total do documento fiscal', 'N', NULL, 'N', 2, 'O', 'O', '020', NULL),
('D100', 'D', 2, 'D001', 40, 'NOTA FISCAL DE SERVIÇO DE TRANSPORTE (CÓDIGO 07) E CONHECIMENTOS DE TRANSPORTE RODOVIÁRIO DE CARGAS (CÓDIGO 08),', 16, 'VL_DESC', 'Valor total do desconto', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('D100', 'D', 2, 'D001', 40, 'NOTA FISCAL DE SERVIÇO DE TRANSPORTE (CÓDIGO 07) E CONHECIMENTOS DE TRANSPORTE RODOVIÁRIO DE CARGAS (CÓDIGO 08),', 17, 'IND_FRT', 'Indicador do tipo do frete', 'C', 1, 'S', NULL, 'O', 'OC', '020', NULL),
('D100', 'D', 2, 'D001', 40, 'NOTA FISCAL DE SERVIÇO DE TRANSPORTE (CÓDIGO 07) E CONHECIMENTOS DE TRANSPORTE RODOVIÁRIO DE CARGAS (CÓDIGO 08),', 18, 'VL_SERV', 'Valor total da prestação de serviço', 'N', NULL, 'N', 2, 'O', 'O', '020', NULL),
('D100', 'D', 2, 'D001', 40, 'NOTA FISCAL DE SERVIÇO DE TRANSPORTE (CÓDIGO 07) E CONHECIMENTOS DE TRANSPORTE RODOVIÁRIO DE CARGAS (CÓDIGO 08),', 19, 'VL_BC_ICMS', 'Valor da base de cálculo do ICMS', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('D100', 'D', 2, 'D001', 40, 'NOTA FISCAL DE SERVIÇO DE TRANSPORTE (CÓDIGO 07) E CONHECIMENTOS DE TRANSPORTE RODOVIÁRIO DE CARGAS (CÓDIGO 08),', 20, 'VL_ICMS', 'Valor do ICMS', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('D100', 'D', 2, 'D001', 40, 'NOTA FISCAL DE SERVIÇO DE TRANSPORTE (CÓDIGO 07) E CONHECIMENTOS DE TRANSPORTE RODOVIÁRIO DE CARGAS (CÓDIGO 08),', 21, 'VL_NT', 'Valor não-tributado', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('D100', 'D', 2, 'D001', 40, 'NOTA FISCAL DE SERVIÇO DE TRANSPORTE (CÓDIGO 07) E CONHECIMENTOS DE TRANSPORTE RODOVIÁRIO DE CARGAS (CÓDIGO 08),', 22, 'COD_INF', 'Código da informação complementar do documento', 'C', 6, 'N', NULL, 'OC', 'OC', '020', NULL),
('D100', 'D', 2, 'D001', 40, 'NOTA FISCAL DE SERVIÇO DE TRANSPORTE (CÓDIGO 07) E CONHECIMENTOS DE TRANSPORTE RODOVIÁRIO DE CARGAS (CÓDIGO 08),', 23, 'COD_CTA', 'Código da conta analítica contábil debitada/creditada', 'C', NULL, 'N', NULL, 'OC', 'OC', '020', NULL),
('D100', 'D', 2, 'D001', 40, 'NOTA FISCAL DE SERVIÇO DE TRANSPORTE (CÓDIGO 07) E CONHECIMENTOS DE TRANSPORTE RODOVIÁRIO DE CARGAS (CÓDIGO 08),', 24, 'COD_MUN_ORIG', 'Código do município de origem do serviço, conforme a', 'N', 7, 'S', NULL, 'OC', 'O', '020', NULL),
('D100', 'D', 2, 'D001', 40, 'NOTA FISCAL DE SERVIÇO DE TRANSPORTE (CÓDIGO 07) E CONHECIMENTOS DE TRANSPORTE RODOVIÁRIO DE CARGAS (CÓDIGO 08),', 25, 'COD_MUN_DEST', 'Código do município de destino, conforme a tabela', 'N', 7, 'S', NULL, 'OC', 'O', '020', NULL);
-- D190 REGISTRO ANALÍTICO DOS DOCUMENTOS (CÓDIGO 07, 08, 8B, 09, 10,
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('D190', 'D', 3, 'D100', 41, 'REGISTRO ANALÍTICO DOS DOCUMENTOS (CÓDIGO 07, 08, 8B, 09, 10,', 1, 'REG', 'Texto fixo contendo "D190"', 'C', 4, 'N', NULL, 'O', 'O', '020', NULL),
('D190', 'D', 3, 'D100', 41, 'REGISTRO ANALÍTICO DOS DOCUMENTOS (CÓDIGO 07, 08, 8B, 09, 10,', 2, 'CST_ICMS', 'Código da Situação Tributária, conforme a tabela', 'N', 3, 'S', NULL, 'O', 'O', '020', NULL),
('D190', 'D', 3, 'D100', 41, 'REGISTRO ANALÍTICO DOS DOCUMENTOS (CÓDIGO 07, 08, 8B, 09, 10,', 3, 'CFOP', '', 'N', 4, 'S', NULL, 'O', 'O', '020', NULL),
('D190', 'D', 3, 'D100', 41, 'REGISTRO ANALÍTICO DOS DOCUMENTOS (CÓDIGO 07, 08, 8B, 09, 10,', 4, 'ALIQ_ICMS', 'Alíquota do ICMS', 'N', 6, 'N', 2, 'OC', 'OC', '020', NULL),
('D190', 'D', 3, 'D100', 41, 'REGISTRO ANALÍTICO DOS DOCUMENTOS (CÓDIGO 07, 08, 8B, 09, 10,', 5, 'VL_OPR', '', 'N', NULL, 'N', 2, 'O', 'O', '020', NULL),
('D190', 'D', 3, 'D100', 41, 'REGISTRO ANALÍTICO DOS DOCUMENTOS (CÓDIGO 07, 08, 8B, 09, 10,', 6, 'VL_BC_ICMS', 'do ICMS" referente à combinação CST_ICMS,', 'N', NULL, 'N', 2, 'O', 'O', '020', NULL),
('D190', 'D', 3, 'D100', 41, 'REGISTRO ANALÍTICO DOS DOCUMENTOS (CÓDIGO 07, 08, 8B, 09, 10,', 7, 'VL_ICMS', 'referente à combinação CST_ICMS, CFOP e', 'N', NULL, 'N', 2, 'O', 'O', '020', NULL),
('D190', 'D', 3, 'D100', 41, 'REGISTRO ANALÍTICO DOS DOCUMENTOS (CÓDIGO 07, 08, 8B, 09, 10,', 8, 'VL_RED_BC', 'Valor não tributado em função da redução da base de', 'N', NULL, 'N', 2, 'O', 'O', '020', NULL),
('D190', 'D', 3, 'D100', 41, 'REGISTRO ANALÍTICO DOS DOCUMENTOS (CÓDIGO 07, 08, 8B, 09, 10,', 9, 'COD_OBS', 'Código da observação do lançamento fiscal (campo', 'C', 6, 'N', NULL, 'OC', 'OC', '020', NULL);
-- D500 NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO (CÓDIGO 21) E NOTA FISCAL DE SERVIÇO DE TELECOMUNICAÇÃO (CÓDIGO 22)
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('D500', 'D', 2, 'D001', 42, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO (CÓDIGO 21) E NOTA FISCAL DE SERVIÇO DE TELECOMUNICAÇÃO (CÓDIGO 22)', 1, 'REG', 'Texto fixo contendo "D500"', 'C', 4, 'N', NULL, 'O', 'O', '020', NULL),
('D500', 'D', 2, 'D001', 42, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO (CÓDIGO 21) E NOTA FISCAL DE SERVIÇO DE TELECOMUNICAÇÃO (CÓDIGO 22)', 2, 'IND_OPER', 'Indicador do tipo de operação', 'C', 1, 'S', NULL, 'O', 'O', '020', NULL),
('D500', 'D', 2, 'D001', 42, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO (CÓDIGO 21) E NOTA FISCAL DE SERVIÇO DE TELECOMUNICAÇÃO (CÓDIGO 22)', 3, 'IND_EMIT', 'Indicador do emitente do documento fiscal', 'C', 1, 'S', NULL, 'O', 'O', '020', NULL),
('D500', 'D', 2, 'D001', 42, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO (CÓDIGO 21) E NOTA FISCAL DE SERVIÇO DE TELECOMUNICAÇÃO (CÓDIGO 22)', 4, 'COD_PART', 'Código do participante (campo 02 do Registro 0150)', 'C', 60, 'N', NULL, 'O', 'O', '020', NULL),
('D500', 'D', 2, 'D001', 42, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO (CÓDIGO 21) E NOTA FISCAL DE SERVIÇO DE TELECOMUNICAÇÃO (CÓDIGO 22)', 5, 'COD_MOD', 'Código do modelo do documento fiscal, conforme a', 'C', 2, 'S', NULL, 'O', 'O', '020', NULL),
('D500', 'D', 2, 'D001', 42, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO (CÓDIGO 21) E NOTA FISCAL DE SERVIÇO DE TELECOMUNICAÇÃO (CÓDIGO 22)', 6, 'COD_SIT', 'Código da situação do documento fiscal, conforme a', 'N', 2, 'S', NULL, 'O', 'O', '020', NULL),
('D500', 'D', 2, 'D001', 42, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO (CÓDIGO 21) E NOTA FISCAL DE SERVIÇO DE TELECOMUNICAÇÃO (CÓDIGO 22)', 7, 'SER', 'Série do documento fiscal', 'C', 4, 'N', NULL, 'OC', 'OC', '020', NULL),
('D500', 'D', 2, 'D001', 42, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO (CÓDIGO 21) E NOTA FISCAL DE SERVIÇO DE TELECOMUNICAÇÃO (CÓDIGO 22)', 8, 'SUB', 'Subsérie do documento fiscal', 'C', 3, 'N', NULL, 'OC', 'OC', '020', NULL),
('D500', 'D', 2, 'D001', 42, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO (CÓDIGO 21) E NOTA FISCAL DE SERVIÇO DE TELECOMUNICAÇÃO (CÓDIGO 22)', 9, 'NUM_DOC', 'Número do documento fiscal', 'N', 9, 'N', NULL, 'O', 'O', '020', NULL),
('D500', 'D', 2, 'D001', 42, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO (CÓDIGO 21) E NOTA FISCAL DE SERVIÇO DE TELECOMUNICAÇÃO (CÓDIGO 22)', 10, 'DT_DOC', 'Data da emissão do documento fiscal', 'N', 8, 'S', NULL, 'O', 'O', '020', NULL),
('D500', 'D', 2, 'D001', 42, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO (CÓDIGO 21) E NOTA FISCAL DE SERVIÇO DE TELECOMUNICAÇÃO (CÓDIGO 22)', 11, 'DT_A_P', 'Data da entrada (aquisição) ou da saída (prestação do', 'N', 8, 'S', NULL, 'OC', 'OC', '020', NULL),
('D500', 'D', 2, 'D001', 42, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO (CÓDIGO 21) E NOTA FISCAL DE SERVIÇO DE TELECOMUNICAÇÃO (CÓDIGO 22)', 12, 'VL_DOC', 'Valor total do documento fiscal', 'N', NULL, 'N', 2, 'O', 'O', '020', NULL),
('D500', 'D', 2, 'D001', 42, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO (CÓDIGO 21) E NOTA FISCAL DE SERVIÇO DE TELECOMUNICAÇÃO (CÓDIGO 22)', 13, 'VL_DESC', 'Valor total do desconto', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('D500', 'D', 2, 'D001', 42, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO (CÓDIGO 21) E NOTA FISCAL DE SERVIÇO DE TELECOMUNICAÇÃO (CÓDIGO 22)', 14, 'VL_SERV', 'Valor da prestação de serviços', 'N', NULL, 'N', 2, 'O', 'O', '020', NULL),
('D500', 'D', 2, 'D001', 42, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO (CÓDIGO 21) E NOTA FISCAL DE SERVIÇO DE TELECOMUNICAÇÃO (CÓDIGO 22)', 15, 'VL_SERV_NT', 'Valor total dos serviços não-tributados pelo ICMS', 'N', NULL, 'N', 2, 'OC', 'O', '020', NULL),
('D500', 'D', 2, 'D001', 42, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO (CÓDIGO 21) E NOTA FISCAL DE SERVIÇO DE TELECOMUNICAÇÃO (CÓDIGO 22)', 16, 'VL_TERC', 'Valores cobrados em nome de terceiros', 'N', NULL, 'N', 2, 'OC', 'O', '020', NULL),
('D500', 'D', 2, 'D001', 42, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO (CÓDIGO 21) E NOTA FISCAL DE SERVIÇO DE TELECOMUNICAÇÃO (CÓDIGO 22)', 17, 'VL_DA', 'Valor de outras despesas indicadas no documento', 'N', NULL, 'N', 2, 'OC', 'O', '020', NULL),
('D500', 'D', 2, 'D001', 42, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO (CÓDIGO 21) E NOTA FISCAL DE SERVIÇO DE TELECOMUNICAÇÃO (CÓDIGO 22)', 18, 'VL_BC_ICMS', 'Valor da base de cálculo do ICMS', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('D500', 'D', 2, 'D001', 42, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO (CÓDIGO 21) E NOTA FISCAL DE SERVIÇO DE TELECOMUNICAÇÃO (CÓDIGO 22)', 19, 'VL_ICMS', 'Valor do ICMS', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('D500', 'D', 2, 'D001', 42, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO (CÓDIGO 21) E NOTA FISCAL DE SERVIÇO DE TELECOMUNICAÇÃO (CÓDIGO 22)', 20, 'COD_INF', 'Código da informação complementar (campo 02 do', 'C', 6, 'N', NULL, 'OC', 'OC', '020', NULL),
('D500', 'D', 2, 'D001', 42, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO (CÓDIGO 21) E NOTA FISCAL DE SERVIÇO DE TELECOMUNICAÇÃO (CÓDIGO 22)', 21, 'VL_PIS', 'Valor do PIS', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('D500', 'D', 2, 'D001', 42, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO (CÓDIGO 21) E NOTA FISCAL DE SERVIÇO DE TELECOMUNICAÇÃO (CÓDIGO 22)', 22, 'VL_COFINS', 'Valor da COFINS', 'N', NULL, 'N', 2, 'OC', 'OC', '020', NULL),
('D500', 'D', 2, 'D001', 42, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO (CÓDIGO 21) E NOTA FISCAL DE SERVIÇO DE TELECOMUNICAÇÃO (CÓDIGO 22)', 23, 'COD_CTA', 'Código da conta analítica contábil debitada/creditada', 'C', NULL, 'N', NULL, 'OC', 'OC', '020', NULL),
('D500', 'D', 2, 'D001', 42, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO (CÓDIGO 21) E NOTA FISCAL DE SERVIÇO DE TELECOMUNICAÇÃO (CÓDIGO 22)', 24, 'TP_ASSINANTE', 'Código do Tipo de Assinante', 'N', 1, 'S', NULL, 'OC', 'O', '020', NULL);
-- D590 REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 21 E 22)
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('D590', 'D', 3, 'D500', 43, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 21 E 22)', 1, 'REG', 'Texto fixo contendo "D590"', 'C', 4, 'N', NULL, 'O', 'O', '020', NULL),
('D590', 'D', 3, 'D500', 43, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 21 E 22)', 2, 'CST_ICMS', 'Código da Situação Tributária, conforme a tabela', 'N', 3, 'S', NULL, 'O', 'O', '020', NULL),
('D590', 'D', 3, 'D500', 43, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 21 E 22)', 3, 'CFOP', 'Código Fiscal de Operação e Prestação, conforme a', 'N', 4, 'S', NULL, 'O', 'O', '020', NULL),
('D590', 'D', 3, 'D500', 43, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 21 E 22)', 4, 'ALIQ_ICMS', 'Alíquota do ICMS', 'N', 6, 'N', 2, 'OC', 'OC', '020', NULL),
('D590', 'D', 3, 'D500', 43, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 21 E 22)', 5, 'VL_OPR', 'Valor da operação correspondente à combinação de', 'N', NULL, 'N', 2, 'O', 'O', '020', NULL),
('D590', 'D', 3, 'D500', 43, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 21 E 22)', 6, 'VL_BC_ICMS', 'Parcela correspondente ao "Valor da base de cálculo', 'N', NULL, 'N', 2, 'O', 'O', '020', NULL),
('D590', 'D', 3, 'D500', 43, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 21 E 22)', 7, 'VL_ICMS', 'Parcela correspondente ao "Valor do ICMS"', 'N', NULL, 'N', 2, 'O', 'O', '020', NULL),
('D590', 'D', 3, 'D500', 43, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 21 E 22)', 8, 'VL_BC_ICMS_UF', 'Parcela correspondente ao valor da base de cálculo', 'N', NULL, 'N', 2, 'O', 'O', '020', NULL),
('D590', 'D', 3, 'D500', 43, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 21 E 22)', 9, 'VL_ICMS_UF', 'Parcela correspondente ao valor do ICMS de outras', 'N', NULL, 'N', 2, 'O', 'O', '020', NULL),
('D590', 'D', 3, 'D500', 43, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 21 E 22)', 10, 'VL_RED_BC', 'Valor não tributado em função da redução da base de', 'N', NULL, 'N', 2, 'O', 'O', '020', NULL),
('D590', 'D', 3, 'D500', 43, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 21 E 22)', 11, 'COD_OBS', 'Código da observação (campo 02 do Registro 0460)', 'C', 6, 'N', NULL, 'OC', 'OC', '020', NULL);
-- D990 ENCERRAMENTO DO BLOCO D
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('D990', 'D', 1, '0000', 44, 'ENCERRAMENTO DO BLOCO D', 1, 'REG', 'Texto fixo contendo "D990"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('D990', 'D', 1, '0000', 44, 'ENCERRAMENTO DO BLOCO D', 2, 'QTD_LIN_D', 'Quantidade total de linhas do Bloco D', 'N', NULL, 'N', NULL, 'O', NULL, '020', NULL);
-- E001 ABERTURA DO BLOCO E
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('E001', 'E', 1, '0000', 45, 'ABERTURA DO BLOCO E', 1, 'REG', 'Texto fixo contendo "E001"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('E001', 'E', 1, '0000', 45, 'ABERTURA DO BLOCO E', 2, 'IND_MOV', 'Indicador de movimento', 'C', 1, 'N', NULL, 'O', NULL, '020', NULL);
-- E100 PERÍODO DA APURAÇÃO DO ICMS
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('E100', 'E', 2, 'E001', 46, 'PERÍODO DA APURAÇÃO DO ICMS', 1, 'REG', 'Texto fixo contendo "E100"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('E100', 'E', 2, 'E001', 46, 'PERÍODO DA APURAÇÃO DO ICMS', 2, 'DT_INI', 'Data inicial a que a apuração se refere', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL),
('E100', 'E', 2, 'E001', 46, 'PERÍODO DA APURAÇÃO DO ICMS', 3, 'DT_FIN', 'Data final a que a apuração se refere', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL);
-- E110 APURAÇÃO DO ICMS – OPERAÇÕES PRÓPRIAS
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('E110', 'E', 3, 'E100', 47, 'APURAÇÃO DO ICMS – OPERAÇÕES PRÓPRIAS', 1, 'REG', 'Texto fixo contendo "E110"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('E110', 'E', 3, 'E100', 47, 'APURAÇÃO DO ICMS – OPERAÇÕES PRÓPRIAS', 2, 'VL_TOT_DEBITOS', 'Valor total dos débitos por "Saídas e prestações com', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E110', 'E', 3, 'E100', 47, 'APURAÇÃO DO ICMS – OPERAÇÕES PRÓPRIAS', 3, 'VL_AJ_DEBITOS', 'Valor total dos ajustes a débito decorrentes do documento', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E110', 'E', 3, 'E100', 47, 'APURAÇÃO DO ICMS – OPERAÇÕES PRÓPRIAS', 4, 'VL_TOT_AJ_DEBITOS', 'Valor total de "Ajustes a débito"', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E110', 'E', 3, 'E100', 47, 'APURAÇÃO DO ICMS – OPERAÇÕES PRÓPRIAS', 5, 'VL_ESTORNOS_CRED', 'Valor total de Ajustes “Estornos de créditos”', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E110', 'E', 3, 'E100', 47, 'APURAÇÃO DO ICMS – OPERAÇÕES PRÓPRIAS', 6, 'VL_TOT_CREDITOS', 'Valor total dos créditos por "Entradas e aquisições com', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E110', 'E', 3, 'E100', 47, 'APURAÇÃO DO ICMS – OPERAÇÕES PRÓPRIAS', 7, 'VL_AJ_CREDITOS', 'Valor total dos ajustes a crédito decorrentes do', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E110', 'E', 3, 'E100', 47, 'APURAÇÃO DO ICMS – OPERAÇÕES PRÓPRIAS', 8, 'VL_TOT_AJ_CREDITOS', 'Valor total de "Ajustes a crédito"', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E110', 'E', 3, 'E100', 47, 'APURAÇÃO DO ICMS – OPERAÇÕES PRÓPRIAS', 9, 'VL_ESTORNOS_DEB', 'Valor total de Ajustes “Estornos de Débitos”', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E110', 'E', 3, 'E100', 47, 'APURAÇÃO DO ICMS – OPERAÇÕES PRÓPRIAS', 10, 'VL_SLD_CREDOR_ANT', 'Valor total de "Saldo credor do período anterior"', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E110', 'E', 3, 'E100', 47, 'APURAÇÃO DO ICMS – OPERAÇÕES PRÓPRIAS', 11, 'VL_SLD_APURADO', 'Valor do saldo devedor apurado', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E110', 'E', 3, 'E100', 47, 'APURAÇÃO DO ICMS – OPERAÇÕES PRÓPRIAS', 12, 'VL_TOT_DED', 'Valor total de "Deduções"', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E110', 'E', 3, 'E100', 47, 'APURAÇÃO DO ICMS – OPERAÇÕES PRÓPRIAS', 13, 'VL_ICMS_RECOLHER', 'Valor total de "ICMS a recolher (11-12)', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E110', 'E', 3, 'E100', 47, 'APURAÇÃO DO ICMS – OPERAÇÕES PRÓPRIAS', 14, 'VL_SLD_CREDOR_TRANSPORTAR', 'Valor total de "Saldo credor a transportar para o período', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E110', 'E', 3, 'E100', 47, 'APURAÇÃO DO ICMS – OPERAÇÕES PRÓPRIAS', 15, 'DEB_ESP', 'Valores recolhidos ou a recolher, extra-apuração.', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL);
-- E111 AJUSTE/BENEFÍCIO/INCENTIVO DA APURAÇÃO DO ICMS
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('E111', 'E', 4, 'E110', 48, 'AJUSTE/BENEFÍCIO/INCENTIVO DA APURAÇÃO DO ICMS', 1, 'REG', 'Texto fixo contendo "E111"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('E111', 'E', 4, 'E110', 48, 'AJUSTE/BENEFÍCIO/INCENTIVO DA APURAÇÃO DO ICMS', 2, 'COD_AJ_APUR', 'Código do ajuste da apuração e dedução, conforme a Tabela', 'C', 8, 'S', NULL, 'O', NULL, '020', NULL),
('E111', 'E', 4, 'E110', 48, 'AJUSTE/BENEFÍCIO/INCENTIVO DA APURAÇÃO DO ICMS', 3, 'DESCR_COMPL_AJ', 'Descrição complementar do ajuste da apuração', 'C', NULL, 'N', NULL, 'OC', NULL, '020', NULL),
('E111', 'E', 4, 'E110', 48, 'AJUSTE/BENEFÍCIO/INCENTIVO DA APURAÇÃO DO ICMS', 4, 'VL_AJ_APUR', 'Valor do ajuste da apuração', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E111', 'E', 4, 'E110', 48, 'AJUSTE/BENEFÍCIO/INCENTIVO DA APURAÇÃO DO ICMS', 5, 'IND_BENEFICIO', 'Indicador de benefício fiscal (repercussão econômica, art. 385, V, da LC 214/2025)', 'N', 1, 'N', NULL, 'O', NULL, '021', NULL);
-- E112 INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO ICMS
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('E112', 'E', 5, 'E111', 49, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO ICMS', 1, 'REG', 'Texto fixo contendo "E112"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('E112', 'E', 5, 'E111', 49, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO ICMS', 2, 'NUM_DA', 'Número do documento de arrecadação estadual, se houver', 'C', NULL, 'N', NULL, 'OC', NULL, '020', NULL),
('E112', 'E', 5, 'E111', 49, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO ICMS', 3, 'NUM_PROC', 'Número do processo ao qual o ajuste está vinculado, se houver', 'C', 60, 'N', NULL, 'OC', NULL, '020', NULL),
('E112', 'E', 5, 'E111', 49, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO ICMS', 4, 'IND_PROC', 'Indicador da origem do processo', 'C', 1, 'S', NULL, 'OC', NULL, '020', NULL),
('E112', 'E', 5, 'E111', 49, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO ICMS', 5, 'PROC', 'Descrição resumida do processo que embasou o lançamento', 'C', NULL, 'N', NULL, 'OC', NULL, '020', NULL),
('E112', 'E', 5, 'E111', 49, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO ICMS', 6, 'TXT_COMPL', 'Descrição complementar', 'C', NULL, 'N', NULL, 'OC', NULL, '020', NULL);
-- E113 INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO ICMS – IDENTIFICAÇÃO DOS DOCUMENTOS FISCAIS
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('E113', 'E', 5, 'E111', 50, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO ICMS – IDENTIFICAÇÃO DOS DOCUMENTOS FISCAIS', 1, 'REG', 'Texto fixo contendo "E113"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('E113', 'E', 5, 'E111', 50, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO ICMS – IDENTIFICAÇÃO DOS DOCUMENTOS FISCAIS', 2, 'COD_PART', 'Código do participante (campo 02 do Registro 0150)', 'C', 60, 'N', NULL, 'OC', NULL, '020', NULL),
('E113', 'E', 5, 'E111', 50, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO ICMS – IDENTIFICAÇÃO DOS DOCUMENTOS FISCAIS', 3, 'COD_MOD', 'Código do modelo do documento fiscal, conforme a Tabela 4.1.1', 'C', 2, 'S', NULL, 'O', NULL, '020', NULL),
('E113', 'E', 5, 'E111', 50, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO ICMS – IDENTIFICAÇÃO DOS DOCUMENTOS FISCAIS', 4, 'SER', 'Série do documento fiscal', 'C', 4, 'N', NULL, 'OC', NULL, '020', NULL),
('E113', 'E', 5, 'E111', 50, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO ICMS – IDENTIFICAÇÃO DOS DOCUMENTOS FISCAIS', 5, 'SUB', 'Subsérie do documento fiscal', 'N', 3, 'N', NULL, 'OC', NULL, '020', NULL),
('E113', 'E', 5, 'E111', 50, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO ICMS – IDENTIFICAÇÃO DOS DOCUMENTOS FISCAIS', 6, 'NUM_DOC', 'Número do documento fiscal', 'N', 9, 'N', NULL, 'O', NULL, '020', NULL),
('E113', 'E', 5, 'E111', 50, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO ICMS – IDENTIFICAÇÃO DOS DOCUMENTOS FISCAIS', 7, 'DT_DOC', 'Data da emissão do documento fiscal', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL),
('E113', 'E', 5, 'E111', 50, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO ICMS – IDENTIFICAÇÃO DOS DOCUMENTOS FISCAIS', 8, 'COD_ITEM', 'Código do item (campo 02 do Registro 0200)', 'C', 60, 'N', NULL, 'OC', NULL, '020', NULL),
('E113', 'E', 5, 'E111', 50, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO ICMS – IDENTIFICAÇÃO DOS DOCUMENTOS FISCAIS', 9, 'VL_AJ_ITEM', 'Valor do ajuste para a operação/item', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E113', 'E', 5, 'E111', 50, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO ICMS – IDENTIFICAÇÃO DOS DOCUMENTOS FISCAIS', 10, 'CHV_DOCE', 'e Chave do Documento Eletrônico', 'C', 44, 'S', NULL, 'OC', NULL, '020', NULL);
-- E115 INFORMAÇÕES ADICIONAIS DA APURAÇÃO – VALORES DECLARATÓRIOS
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('E115', 'E', 4, 'E110', 51, 'INFORMAÇÕES ADICIONAIS DA APURAÇÃO – VALORES DECLARATÓRIOS', 1, 'REG', 'Texto fixo contendo "E115"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('E115', 'E', 4, 'E110', 51, 'INFORMAÇÕES ADICIONAIS DA APURAÇÃO – VALORES DECLARATÓRIOS', 2, 'COD_INF_ADIC', 'Código da informação adicional conforme tabela a ser', 'C', 8, 'S', NULL, 'O', NULL, '020', NULL),
('E115', 'E', 4, 'E110', 51, 'INFORMAÇÕES ADICIONAIS DA APURAÇÃO – VALORES DECLARATÓRIOS', 3, 'VL_INF_ADIC', 'Valor referente à informação adicional', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E115', 'E', 4, 'E110', 51, 'INFORMAÇÕES ADICIONAIS DA APURAÇÃO – VALORES DECLARATÓRIOS', 4, 'DESCR_COMPL_AJ', 'Descrição complementar do ajuste', 'C', NULL, 'N', NULL, 'OC', NULL, '020', NULL);
-- E116 OBRIGAÇÕES DO ICMS RECOLHIDO OU A RECOLHER – OPERAÇÕES PRÓPRIAS
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('E116', 'E', 4, 'E110', 52, 'OBRIGAÇÕES DO ICMS RECOLHIDO OU A RECOLHER – OPERAÇÕES PRÓPRIAS', 1, 'REG', 'Texto fixo contendo "E116"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('E116', 'E', 4, 'E110', 52, 'OBRIGAÇÕES DO ICMS RECOLHIDO OU A RECOLHER – OPERAÇÕES PRÓPRIAS', 2, 'COD_OR', 'Código da obrigação a recolher, conforme a Tabela 5.4', 'C', 3, 'S', NULL, 'O', NULL, '020', NULL),
('E116', 'E', 4, 'E110', 52, 'OBRIGAÇÕES DO ICMS RECOLHIDO OU A RECOLHER – OPERAÇÕES PRÓPRIAS', 3, 'VL_OR', 'Valor da obrigação a recolher', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E116', 'E', 4, 'E110', 52, 'OBRIGAÇÕES DO ICMS RECOLHIDO OU A RECOLHER – OPERAÇÕES PRÓPRIAS', 4, 'DT_VCTO', 'Data de vencimento da obrigação', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL),
('E116', 'E', 4, 'E110', 52, 'OBRIGAÇÕES DO ICMS RECOLHIDO OU A RECOLHER – OPERAÇÕES PRÓPRIAS', 5, 'COD_REC', 'Código de receita referente à obrigação, próprio da unidade da', 'C', NULL, 'N', NULL, 'O', NULL, '020', NULL),
('E116', 'E', 4, 'E110', 52, 'OBRIGAÇÕES DO ICMS RECOLHIDO OU A RECOLHER – OPERAÇÕES PRÓPRIAS', 6, 'NUM_PROC', 'Número do processo ou auto de infração ao qual a obrigação está', 'C', 60, 'N', NULL, 'OC', NULL, '020', NULL),
('E116', 'E', 4, 'E110', 52, 'OBRIGAÇÕES DO ICMS RECOLHIDO OU A RECOLHER – OPERAÇÕES PRÓPRIAS', 7, 'IND_PROC', 'Indicador da origem do processo', 'C', 1, 'S', NULL, 'OC', NULL, '020', NULL),
('E116', 'E', 4, 'E110', 52, 'OBRIGAÇÕES DO ICMS RECOLHIDO OU A RECOLHER – OPERAÇÕES PRÓPRIAS', 8, 'PROC', 'Descrição resumida do processo que embasou o lançamento', 'C', NULL, 'N', NULL, 'OC', NULL, '020', NULL),
('E116', 'E', 4, 'E110', 52, 'OBRIGAÇÕES DO ICMS RECOLHIDO OU A RECOLHER – OPERAÇÕES PRÓPRIAS', 9, 'TXT_COMPL', 'Descrição complementar das obrigações a recolher.', 'C', NULL, 'N', NULL, 'OC', NULL, '020', NULL),
('E116', 'E', 4, 'E110', 52, 'OBRIGAÇÕES DO ICMS RECOLHIDO OU A RECOLHER – OPERAÇÕES PRÓPRIAS', 10, 'MES_REF', '* Informe o mês de referência no formato “mmaaaa”', 'N', 6, 'S', NULL, 'O', NULL, '020', NULL);
-- E200 PERÍODO DA APURAÇÃO DO ICMS - SUBSTITUIÇÃO TRIBUTÁRIA
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('E200', 'E', 2, 'E001', 53, 'PERÍODO DA APURAÇÃO DO ICMS - SUBSTITUIÇÃO TRIBUTÁRIA', 1, 'REG', 'Texto fixo contendo "E200"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('E200', 'E', 2, 'E001', 53, 'PERÍODO DA APURAÇÃO DO ICMS - SUBSTITUIÇÃO TRIBUTÁRIA', 2, 'UF', 'Sigla da unidade da federação a que se refere a apuração do ICMS ST', 'C', 2, 'S', NULL, 'O', NULL, '020', NULL),
('E200', 'E', 2, 'E001', 53, 'PERÍODO DA APURAÇÃO DO ICMS - SUBSTITUIÇÃO TRIBUTÁRIA', 3, 'DT_INI', 'Data inicial a que a apuração se refere', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL),
('E200', 'E', 2, 'E001', 53, 'PERÍODO DA APURAÇÃO DO ICMS - SUBSTITUIÇÃO TRIBUTÁRIA', 4, 'DT_FIN', 'Data final a que a apuração se refere', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL);
-- E210 APURAÇÃO DO ICMS – SUBSTITUIÇÃO TRIBUTÁRIA
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('E210', 'E', 3, 'E200', 54, 'APURAÇÃO DO ICMS – SUBSTITUIÇÃO TRIBUTÁRIA', 1, 'REG', 'Texto fixo contendo "E210"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('E210', 'E', 3, 'E200', 54, 'APURAÇÃO DO ICMS – SUBSTITUIÇÃO TRIBUTÁRIA', 2, 'IND_MOV_ST', 'Indicador de movimento', 'C', 1, 'N', NULL, 'O', NULL, '020', NULL),
('E210', 'E', 3, 'E200', 54, 'APURAÇÃO DO ICMS – SUBSTITUIÇÃO TRIBUTÁRIA', 3, 'VL_SLD_CRED_ANT_ST', 'Valor do "Saldo credor de período anterior –', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E210', 'E', 3, 'E200', 54, 'APURAÇÃO DO ICMS – SUBSTITUIÇÃO TRIBUTÁRIA', 4, 'VL_DEVOL_ST', 'Valor total do ICMS ST de devolução de mercadorias', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E210', 'E', 3, 'E200', 54, 'APURAÇÃO DO ICMS – SUBSTITUIÇÃO TRIBUTÁRIA', 5, 'VL_RESSARC_ST', 'Valor total do ICMS ST de ressarcimentos', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E210', 'E', 3, 'E200', 54, 'APURAÇÃO DO ICMS – SUBSTITUIÇÃO TRIBUTÁRIA', 6, 'VL_OUT_CRED_ST', 'Valor total de Ajustes "Outros créditos ST" e', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E210', 'E', 3, 'E200', 54, 'APURAÇÃO DO ICMS – SUBSTITUIÇÃO TRIBUTÁRIA', 7, 'VL_AJ_CREDITOS_ST', 'Valor total dos ajustes a crédito de ICMS ST,', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E210', 'E', 3, 'E200', 54, 'APURAÇÃO DO ICMS – SUBSTITUIÇÃO TRIBUTÁRIA', 8, 'VL_RETENCAO_ST', 'Valor Total do ICMS retido por Substituição', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E210', 'E', 3, 'E200', 54, 'APURAÇÃO DO ICMS – SUBSTITUIÇÃO TRIBUTÁRIA', 9, 'VL_OUT_DEB_ST', 'Valor Total dos ajustes "Outros débitos ST" " e', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E210', 'E', 3, 'E200', 54, 'APURAÇÃO DO ICMS – SUBSTITUIÇÃO TRIBUTÁRIA', 10, 'VL_AJ_DEBITOS_ST', 'Valor total dos ajustes a débito de ICMS ST,', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E210', 'E', 3, 'E200', 54, 'APURAÇÃO DO ICMS – SUBSTITUIÇÃO TRIBUTÁRIA', 11, 'VL_SLD_DEV_ANT_ST', 'Valor total de Saldo devedor antes das deduções', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E210', 'E', 3, 'E200', 54, 'APURAÇÃO DO ICMS – SUBSTITUIÇÃO TRIBUTÁRIA', 12, 'VL_DEDUCOES_ST', 'Valor total dos ajustes "Deduções ST"', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E210', 'E', 3, 'E200', 54, 'APURAÇÃO DO ICMS – SUBSTITUIÇÃO TRIBUTÁRIA', 13, 'VL_ICMS_RECOL_ST', 'Imposto a recolher ST (11-12)', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E210', 'E', 3, 'E200', 54, 'APURAÇÃO DO ICMS – SUBSTITUIÇÃO TRIBUTÁRIA', 14, 'VL_SLD_CRED_ST_TRANSPORTAR', 'Saldo credor de ST a transportar para o período', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E210', 'E', 3, 'E200', 54, 'APURAÇÃO DO ICMS – SUBSTITUIÇÃO TRIBUTÁRIA', 15, 'DEB_ESP_ST', 'Valores recolhidos ou a recolher, extra-apuração.', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL);
-- E220 AJUSTE/BENEFÍCIO/INCENTIVO DA APURAÇÃO DO ICMS SUBSTITUIÇÃO TRIBUTÁRIA
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('E220', 'E', 4, 'E210', 55, 'AJUSTE/BENEFÍCIO/INCENTIVO DA APURAÇÃO DO ICMS SUBSTITUIÇÃO TRIBUTÁRIA', 1, 'REG', 'Texto fixo contendo "E220"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('E220', 'E', 4, 'E210', 55, 'AJUSTE/BENEFÍCIO/INCENTIVO DA APURAÇÃO DO ICMS SUBSTITUIÇÃO TRIBUTÁRIA', 2, 'COD_AJ_APUR', 'Código do ajuste da apuração e dedução, conforme a', 'C', 8, 'S', NULL, 'O', NULL, '020', NULL),
('E220', 'E', 4, 'E210', 55, 'AJUSTE/BENEFÍCIO/INCENTIVO DA APURAÇÃO DO ICMS SUBSTITUIÇÃO TRIBUTÁRIA', 3, 'DESCR_COMPL_AJ', 'Descrição complementar do ajuste da apuração', 'C', NULL, 'N', NULL, 'OC', NULL, '020', NULL),
('E220', 'E', 4, 'E210', 55, 'AJUSTE/BENEFÍCIO/INCENTIVO DA APURAÇÃO DO ICMS SUBSTITUIÇÃO TRIBUTÁRIA', 4, 'VL_AJ_APUR', 'Valor do ajuste da apuração', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E220', 'E', 4, 'E210', 55, 'AJUSTE/BENEFÍCIO/INCENTIVO DA APURAÇÃO DO ICMS SUBSTITUIÇÃO TRIBUTÁRIA', 5, 'IND_BENEFICIO', 'Indicador de benefício fiscal (repercussão econômica, art. 385, V, da LC 214/2025)', 'N', 1, 'N', NULL, 'O', NULL, '021', NULL);
-- E230 INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO ICMS SUBSTITUIÇÃO TRIBUTÁRIA
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('E230', 'E', 5, 'E220', 56, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO ICMS SUBSTITUIÇÃO TRIBUTÁRIA', 1, 'REG', 'Texto fixo contendo "E230"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('E230', 'E', 5, 'E220', 56, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO ICMS SUBSTITUIÇÃO TRIBUTÁRIA', 2, 'NUM_DA', 'Número do documento de arrecadação estadual, se houver', 'C', NULL, 'N', NULL, 'OC', NULL, '020', NULL),
('E230', 'E', 5, 'E220', 56, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO ICMS SUBSTITUIÇÃO TRIBUTÁRIA', 3, 'NUM_PROC', 'Número do processo ao qual o ajuste está vinculado, se houver', 'C', 60, 'N', NULL, 'OC', NULL, '020', NULL),
('E230', 'E', 5, 'E220', 56, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO ICMS SUBSTITUIÇÃO TRIBUTÁRIA', 4, 'IND_PROC', 'Indicador da origem do processo', 'N', 1, 'S', NULL, 'OC', NULL, '020', NULL),
('E230', 'E', 5, 'E220', 56, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO ICMS SUBSTITUIÇÃO TRIBUTÁRIA', 5, 'PROC', 'Descrição resumida do processo que embasou o lançamento', 'C', NULL, 'N', NULL, 'OC', NULL, '020', NULL),
('E230', 'E', 5, 'E220', 56, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO ICMS SUBSTITUIÇÃO TRIBUTÁRIA', 6, 'TXT_COMPL', 'Descrição complementar', 'C', NULL, 'N', NULL, 'OC', NULL, '020', NULL);
-- E240 INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO ICMS SUBSTITUIÇÃO TRIBUTÁRIA – IDENTIFICAÇÃO DOS DOCUMENTOS FISCAIS
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('E240', 'E', 5, 'E220', 57, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO ICMS SUBSTITUIÇÃO TRIBUTÁRIA – IDENTIFICAÇÃO DOS DOCUMENTOS FISCAIS', 1, 'REG', 'Texto fixo contendo "E240"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('E240', 'E', 5, 'E220', 57, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO ICMS SUBSTITUIÇÃO TRIBUTÁRIA – IDENTIFICAÇÃO DOS DOCUMENTOS FISCAIS', 2, 'COD_PART', 'Código do participante (campo 02 do Registro 0150)', 'C', 60, 'N', NULL, 'O', NULL, '020', NULL),
('E240', 'E', 5, 'E220', 57, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO ICMS SUBSTITUIÇÃO TRIBUTÁRIA – IDENTIFICAÇÃO DOS DOCUMENTOS FISCAIS', 3, 'COD_MOD', 'Código do modelo do documento fiscal, conforme a Tabela', 'C', 2, 'S', NULL, 'O', NULL, '020', NULL),
('E240', 'E', 5, 'E220', 57, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO ICMS SUBSTITUIÇÃO TRIBUTÁRIA – IDENTIFICAÇÃO DOS DOCUMENTOS FISCAIS', 4, 'SER', 'Série do documento fiscal', 'C', 4, 'N', NULL, 'OC', NULL, '020', NULL),
('E240', 'E', 5, 'E220', 57, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO ICMS SUBSTITUIÇÃO TRIBUTÁRIA – IDENTIFICAÇÃO DOS DOCUMENTOS FISCAIS', 5, 'SUB', 'Subsérie do documento fiscal', 'N', 3, 'N', NULL, 'OC', NULL, '020', NULL),
('E240', 'E', 5, 'E220', 57, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO ICMS SUBSTITUIÇÃO TRIBUTÁRIA – IDENTIFICAÇÃO DOS DOCUMENTOS FISCAIS', 6, 'NUM_DOC', 'Número do documento fiscal', 'N', 9, 'N', NULL, 'O', NULL, '020', NULL),
('E240', 'E', 5, 'E220', 57, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO ICMS SUBSTITUIÇÃO TRIBUTÁRIA – IDENTIFICAÇÃO DOS DOCUMENTOS FISCAIS', 7, 'DT_DOC', 'Data da emissão do documento fiscal', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL),
('E240', 'E', 5, 'E220', 57, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO ICMS SUBSTITUIÇÃO TRIBUTÁRIA – IDENTIFICAÇÃO DOS DOCUMENTOS FISCAIS', 8, 'COD_ITEM', 'Código do item (campo 02 do Registro 0200)', 'C', 60, 'N', NULL, 'OC', NULL, '020', NULL),
('E240', 'E', 5, 'E220', 57, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO ICMS SUBSTITUIÇÃO TRIBUTÁRIA – IDENTIFICAÇÃO DOS DOCUMENTOS FISCAIS', 9, 'VL_AJ_ITEM', 'Valor do ajuste para a operação/item', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E240', 'E', 5, 'E220', 57, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO ICMS SUBSTITUIÇÃO TRIBUTÁRIA – IDENTIFICAÇÃO DOS DOCUMENTOS FISCAIS', 10, 'CHV_DOCE', 'e Chave do Documento Eletrônico', 'C', 44, 'S', NULL, 'OC', NULL, '020', NULL);
-- E250 OBRIGAÇÕES DO ICMS RECOLHIDO OU A RECOLHER – SUBSTITUIÇÃO TRIBUTÁRIA
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('E250', 'E', 4, 'E210', 58, 'OBRIGAÇÕES DO ICMS RECOLHIDO OU A RECOLHER – SUBSTITUIÇÃO TRIBUTÁRIA', 1, 'REG', 'Texto fixo contendo "E250"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('E250', 'E', 4, 'E210', 58, 'OBRIGAÇÕES DO ICMS RECOLHIDO OU A RECOLHER – SUBSTITUIÇÃO TRIBUTÁRIA', 2, 'COD_OR', 'Código da obrigação a recolher, conforme a Tabela 5.4', 'C', 3, 'S', NULL, 'O', NULL, '020', NULL),
('E250', 'E', 4, 'E210', 58, 'OBRIGAÇÕES DO ICMS RECOLHIDO OU A RECOLHER – SUBSTITUIÇÃO TRIBUTÁRIA', 3, 'VL_OR', 'Valor da obrigação ICMS ST a recolher', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E250', 'E', 4, 'E210', 58, 'OBRIGAÇÕES DO ICMS RECOLHIDO OU A RECOLHER – SUBSTITUIÇÃO TRIBUTÁRIA', 4, 'DT_VCTO', 'Data de vencimento da obrigação', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL),
('E250', 'E', 4, 'E210', 58, 'OBRIGAÇÕES DO ICMS RECOLHIDO OU A RECOLHER – SUBSTITUIÇÃO TRIBUTÁRIA', 5, 'COD_REC', 'Código de receita referente à obrigação, próprio da unidade da', 'C', NULL, 'N', NULL, 'O', NULL, '020', NULL),
('E250', 'E', 4, 'E210', 58, 'OBRIGAÇÕES DO ICMS RECOLHIDO OU A RECOLHER – SUBSTITUIÇÃO TRIBUTÁRIA', 6, 'NUM_PROC', 'Número do processo ou auto de infração ao qual a obrigação está', 'C', 60, 'N', NULL, 'OC', NULL, '020', NULL),
('E250', 'E', 4, 'E210', 58, 'OBRIGAÇÕES DO ICMS RECOLHIDO OU A RECOLHER – SUBSTITUIÇÃO TRIBUTÁRIA', 7, 'IND_PROC', 'Indicador da origem do processo', 'C', 1, 'S', NULL, 'OC', NULL, '020', NULL),
('E250', 'E', 4, 'E210', 58, 'OBRIGAÇÕES DO ICMS RECOLHIDO OU A RECOLHER – SUBSTITUIÇÃO TRIBUTÁRIA', 8, 'PROC', 'Descrição resumida do processo que embasou o lançamento', 'C', NULL, 'N', NULL, 'OC', NULL, '020', NULL),
('E250', 'E', 4, 'E210', 58, 'OBRIGAÇÕES DO ICMS RECOLHIDO OU A RECOLHER – SUBSTITUIÇÃO TRIBUTÁRIA', 9, 'TXT_COMPL', 'Descrição complementar das obrigações a recolher', 'C', NULL, 'N', NULL, 'OC', NULL, '020', NULL),
('E250', 'E', 4, 'E210', 58, 'OBRIGAÇÕES DO ICMS RECOLHIDO OU A RECOLHER – SUBSTITUIÇÃO TRIBUTÁRIA', 10, 'MES_REF', '* Informe o mês de referência no formato “mmaaaa”', 'N', 6, 'S', NULL, 'O', NULL, '020', NULL);
-- E300 PERÍODO DE APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA – UF ORIGEM/DESTINO EC 87/15
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('E300', 'E', 2, 'E001', 59, 'PERÍODO DE APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA – UF ORIGEM/DESTINO EC 87/15', 1, 'REG', 'Texto fixo contendo "E300"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('E300', 'E', 2, 'E001', 59, 'PERÍODO DE APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA – UF ORIGEM/DESTINO EC 87/15', 2, 'UF', 'Sigla da unidade da federação a que se refere à apuração do FCP e do', 'C', 2, 'N', NULL, 'O', NULL, '020', NULL),
('E300', 'E', 2, 'E001', 59, 'PERÍODO DE APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA – UF ORIGEM/DESTINO EC 87/15', 3, 'DT_INI', 'Data inicial a que a apuração se refere', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL),
('E300', 'E', 2, 'E001', 59, 'PERÍODO DE APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA – UF ORIGEM/DESTINO EC 87/15', 4, 'DT_FIN', 'Data final a que a apuração se refere', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL);
-- E310 APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA – UF ORIGEM/DESTINO EC 87/15. (VÁLIDO A PARTIR DE
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('E310', 'E', 3, 'E300', 60, 'APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA – UF ORIGEM/DESTINO EC 87/15. (VÁLIDO A PARTIR DE', 1, 'REG', 'Texto fixo contendo "E310"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('E310', 'E', 3, 'E300', 60, 'APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA – UF ORIGEM/DESTINO EC 87/15. (VÁLIDO A PARTIR DE', 2, 'IND_MOV_FCP_DIFAL', 'Indicador de movimento', 'C', NULL, 'N', NULL, 'O', NULL, '020', NULL),
('E310', 'E', 3, 'E300', 60, 'APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA – UF ORIGEM/DESTINO EC 87/15. (VÁLIDO A PARTIR DE', 3, 'VL_SLD_CRED_ANT_DIFAL', 'Valor do "Saldo credor de período anterior – ICMS', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E310', 'E', 3, 'E300', 60, 'APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA – UF ORIGEM/DESTINO EC 87/15. (VÁLIDO A PARTIR DE', 4, 'VL_TOT_DEBITOS_DIFAL', 'Valor total dos débitos por "Saídas e prestações com', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E310', 'E', 3, 'E300', 60, 'APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA – UF ORIGEM/DESTINO EC 87/15. (VÁLIDO A PARTIR DE', 5, 'VL_OUT_DEB_DIFAL', 'Valor total dos ajustes "Outros débitos ICMS', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E310', 'E', 3, 'E300', 60, 'APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA – UF ORIGEM/DESTINO EC 87/15. (VÁLIDO A PARTIR DE', 6, 'VL_TOT_CREDITOS_DIFAL', 'Valor total dos créditos do ICMS referente ao', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E310', 'E', 3, 'E300', 60, 'APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA – UF ORIGEM/DESTINO EC 87/15. (VÁLIDO A PARTIR DE', 7, 'VL_OUT_CRED_DIFAL', 'Valor total de Ajustes "Outros créditos ICMS', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E310', 'E', 3, 'E300', 60, 'APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA – UF ORIGEM/DESTINO EC 87/15. (VÁLIDO A PARTIR DE', 8, 'VL_SLD_DEV_ANT_DIFAL', 'Valor total de “Saldo devedor ICMS Diferencial de', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E310', 'E', 3, 'E300', 60, 'APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA – UF ORIGEM/DESTINO EC 87/15. (VÁLIDO A PARTIR DE', 9, 'VL_DEDUCOES_DIFAL', 'Valor total dos ajustes "Deduções ICMS Diferencial', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E310', 'E', 3, 'E300', 60, 'APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA – UF ORIGEM/DESTINO EC 87/15. (VÁLIDO A PARTIR DE', 10, 'VL_RECOL_DIFAL', 'Valor recolhido ou a recolher referente ao ICMS', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E310', 'E', 3, 'E300', 60, 'APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA – UF ORIGEM/DESTINO EC 87/15. (VÁLIDO A PARTIR DE', 11, 'VL_SLD_CRED_TRANSPORTAR_DIFAL', 'Saldo credor a transportar para o período seguinte', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E310', 'E', 3, 'E300', 60, 'APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA – UF ORIGEM/DESTINO EC 87/15. (VÁLIDO A PARTIR DE', 12, 'DEB_ESP_DIFAL', 'Valores recolhidos ou a recolher, extra-apuração -', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E310', 'E', 3, 'E300', 60, 'APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA – UF ORIGEM/DESTINO EC 87/15. (VÁLIDO A PARTIR DE', 13, 'VL_SLD_CRED_ANT_FCP', 'Valor do "Saldo credor de período anterior – FCP"', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E310', 'E', 3, 'E300', 60, 'APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA – UF ORIGEM/DESTINO EC 87/15. (VÁLIDO A PARTIR DE', 14, 'VL_TOT_DEB_FCP', 'Valor total dos débitos FCP por "Saídas e prestações”', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E310', 'E', 3, 'E300', 60, 'APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA – UF ORIGEM/DESTINO EC 87/15. (VÁLIDO A PARTIR DE', 15, 'VL_OUT_DEB_FCP', 'Valor total dos ajustes "Outros débitos FCP" e', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E310', 'E', 3, 'E300', 60, 'APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA – UF ORIGEM/DESTINO EC 87/15. (VÁLIDO A PARTIR DE', 16, 'VL_TOT_CRED_FCP', 'Valor total dos créditos FCP por Entradas', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E310', 'E', 3, 'E300', 60, 'APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA – UF ORIGEM/DESTINO EC 87/15. (VÁLIDO A PARTIR DE', 17, 'VL_OUT_CRED_FCP', 'Valor total de Ajustes "Outros créditos FCP" e', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E310', 'E', 3, 'E300', 60, 'APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA – UF ORIGEM/DESTINO EC 87/15. (VÁLIDO A PARTIR DE', 18, 'VL_SLD_DEV_ANT_FCP', 'Valor total de Saldo devedor FCP antes das deduções', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E310', 'E', 3, 'E300', 60, 'APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA – UF ORIGEM/DESTINO EC 87/15. (VÁLIDO A PARTIR DE', 19, 'VL_DEDUCOES_FCP', 'Valor total das deduções "FCP"', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E310', 'E', 3, 'E300', 60, 'APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA – UF ORIGEM/DESTINO EC 87/15. (VÁLIDO A PARTIR DE', 20, 'VL_RECOL_FCP', 'Valor recolhido ou a recolher referente ao FCP (18–', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E310', 'E', 3, 'E300', 60, 'APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA – UF ORIGEM/DESTINO EC 87/15. (VÁLIDO A PARTIR DE', 21, 'VL_SLD_CRED_TRANSPORTAR_FCP', 'Saldo credor a transportar para o período seguinte', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E310', 'E', 3, 'E300', 60, 'APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA – UF ORIGEM/DESTINO EC 87/15. (VÁLIDO A PARTIR DE', 22, 'DEB_ESP_FCP', 'Valores recolhidos ou a recolher, extra-apuração -', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL);
-- E311 AJUSTE/BENEFÍCIO/INCENTIVO DA APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA UF ORIGEM/DESTINO
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('E311', 'E', 4, 'E310', 61, 'AJUSTE/BENEFÍCIO/INCENTIVO DA APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA UF ORIGEM/DESTINO', 1, 'REG', 'Texto fixo contendo "E311"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('E311', 'E', 4, 'E310', 61, 'AJUSTE/BENEFÍCIO/INCENTIVO DA APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA UF ORIGEM/DESTINO', 2, 'COD_AJ_APUR', 'Código do ajuste da apuração e dedução, conforme a Tabela', 'C', 8, 'S', NULL, 'O', NULL, '020', NULL),
('E311', 'E', 4, 'E310', 61, 'AJUSTE/BENEFÍCIO/INCENTIVO DA APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA UF ORIGEM/DESTINO', 3, 'DESCR_COMPL_AJ', 'Descrição complementar do ajuste da apuração', 'C', NULL, 'N', NULL, 'OC', NULL, '020', NULL),
('E311', 'E', 4, 'E310', 61, 'AJUSTE/BENEFÍCIO/INCENTIVO DA APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA UF ORIGEM/DESTINO', 4, 'VL_AJ_APUR', 'Valor do ajuste da apuração', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL);
-- E312 INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA UF
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('E312', 'E', 5, 'E311', 62, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA UF', 1, 'REG', 'Texto fixo contendo "E312"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('E312', 'E', 5, 'E311', 62, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA UF', 2, 'NUM_DA', 'Número do documento de arrecadação estadual, se houver', 'C', NULL, 'N', NULL, 'OC', NULL, '020', NULL),
('E312', 'E', 5, 'E311', 62, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA UF', 3, 'NUM_PROC', 'Número do processo ao qual o ajuste está vinculado, se houver', 'C', 60, 'N', NULL, 'OC', NULL, '020', NULL),
('E312', 'E', 5, 'E311', 62, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA UF', 4, 'IND_PROC', 'Indicador da origem do processo', 'N', 1, 'S', NULL, 'OC', NULL, '020', NULL),
('E312', 'E', 5, 'E311', 62, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA UF', 5, 'PROC', 'Descrição resumida do processo que embasou o lançamento', 'C', NULL, 'N', NULL, 'OC', NULL, '020', NULL),
('E312', 'E', 5, 'E311', 62, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA UF', 6, 'TXT_COMPL', 'Descrição complementar', 'C', NULL, 'N', NULL, 'OC', NULL, '020', NULL);
-- E313 INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA UF
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('E313', 'E', 5, 'E311', 63, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA UF', 1, 'REG', 'Texto fixo contendo "E313"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('E313', 'E', 5, 'E311', 63, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA UF', 2, 'COD_PART', 'Código do participante (campo 02 do Registro 0150)', 'C', 60, 'N', NULL, 'OC', NULL, '020', NULL),
('E313', 'E', 5, 'E311', 63, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA UF', 3, 'COD_MOD', 'Código do modelo do documento fiscal, conforme a Tabela 4.1.1', 'C', 2, 'S', NULL, 'O', NULL, '020', NULL),
('E313', 'E', 5, 'E311', 63, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA UF', 4, 'SER', 'Série do documento fiscal', 'C', 4, 'N', NULL, 'OC', NULL, '020', NULL),
('E313', 'E', 5, 'E311', 63, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA UF', 5, 'SUB', 'Subsérie do documento fiscal', 'N', 3, 'N', NULL, 'OC', NULL, '020', NULL),
('E313', 'E', 5, 'E311', 63, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA UF', 6, 'NUM_DOC', 'Número do documento fiscal', 'N', 9, 'N', NULL, 'O', NULL, '020', NULL),
('E313', 'E', 5, 'E311', 63, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA UF', 7, 'CHV_DOCE', 'e Chave do Documento Eletrônico', 'C', 44, 'S', NULL, 'OC', NULL, '020', NULL),
('E313', 'E', 5, 'E311', 63, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA UF', 8, 'DT_DOC', 'Data da emissão do documento fiscal', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL),
('E313', 'E', 5, 'E311', 63, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA UF', 9, 'COD_ITEM', 'Código do item (campo 02 do Registro 0200)', 'C', 60, 'N', NULL, 'OC', NULL, '020', NULL),
('E313', 'E', 5, 'E311', 63, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA APURAÇÃO DO FUNDO DE COMBATE À POBREZA E DO ICMS DIFERENCIAL DE ALÍQUOTA UF', 10, 'VL_AJ_ITEM', 'Valor do ajuste para a operação/item', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL);
-- E316 OBRIGAÇÕES RECOLHIDAS OU A RECOLHER – FUNDO DE COMBATE À POBREZA E ICMS DIFERENCIAL DE ALÍQUOTA UF ORIGEM/DESTINO EC 87/15
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('E316', 'E', 4, 'E310', 64, 'OBRIGAÇÕES RECOLHIDAS OU A RECOLHER – FUNDO DE COMBATE À POBREZA E ICMS DIFERENCIAL DE ALÍQUOTA UF ORIGEM/DESTINO EC 87/15', 1, 'REG', 'Texto fixo contendo "E316"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('E316', 'E', 4, 'E310', 64, 'OBRIGAÇÕES RECOLHIDAS OU A RECOLHER – FUNDO DE COMBATE À POBREZA E ICMS DIFERENCIAL DE ALÍQUOTA UF ORIGEM/DESTINO EC 87/15', 2, 'COD_OR', 'Código da obrigação recolhida ou a recolher, conforme a Tabela 5.4', 'C', 3, 'S', NULL, 'O', NULL, '020', NULL),
('E316', 'E', 4, 'E310', 64, 'OBRIGAÇÕES RECOLHIDAS OU A RECOLHER – FUNDO DE COMBATE À POBREZA E ICMS DIFERENCIAL DE ALÍQUOTA UF ORIGEM/DESTINO EC 87/15', 3, 'VL_OR', 'Valor da obrigação recolhida ou a recolher', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E316', 'E', 4, 'E310', 64, 'OBRIGAÇÕES RECOLHIDAS OU A RECOLHER – FUNDO DE COMBATE À POBREZA E ICMS DIFERENCIAL DE ALÍQUOTA UF ORIGEM/DESTINO EC 87/15', 4, 'DT_VCTO', 'Data de vencimento da obrigação', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL),
('E316', 'E', 4, 'E310', 64, 'OBRIGAÇÕES RECOLHIDAS OU A RECOLHER – FUNDO DE COMBATE À POBREZA E ICMS DIFERENCIAL DE ALÍQUOTA UF ORIGEM/DESTINO EC 87/15', 5, 'COD_REC', 'Código de receita referente à obrigação, próprio da unidade da', 'C', NULL, 'N', NULL, 'O', NULL, '020', NULL),
('E316', 'E', 4, 'E310', 64, 'OBRIGAÇÕES RECOLHIDAS OU A RECOLHER – FUNDO DE COMBATE À POBREZA E ICMS DIFERENCIAL DE ALÍQUOTA UF ORIGEM/DESTINO EC 87/15', 6, 'NUM_PROC', 'Número do processo ou auto de infração ao qual a obrigação está', 'C', 60, 'N', NULL, 'OC', NULL, '020', NULL),
('E316', 'E', 4, 'E310', 64, 'OBRIGAÇÕES RECOLHIDAS OU A RECOLHER – FUNDO DE COMBATE À POBREZA E ICMS DIFERENCIAL DE ALÍQUOTA UF ORIGEM/DESTINO EC 87/15', 7, 'IND_PROC', 'Indicador da origem do processo', 'C', 1, 'S', NULL, 'OC', NULL, '020', NULL),
('E316', 'E', 4, 'E310', 64, 'OBRIGAÇÕES RECOLHIDAS OU A RECOLHER – FUNDO DE COMBATE À POBREZA E ICMS DIFERENCIAL DE ALÍQUOTA UF ORIGEM/DESTINO EC 87/15', 8, 'PROC', 'Descrição resumida do processo que embasou o lançamento', 'C', NULL, 'N', NULL, 'OC', NULL, '020', NULL),
('E316', 'E', 4, 'E310', 64, 'OBRIGAÇÕES RECOLHIDAS OU A RECOLHER – FUNDO DE COMBATE À POBREZA E ICMS DIFERENCIAL DE ALÍQUOTA UF ORIGEM/DESTINO EC 87/15', 9, 'TXT_COMPL', 'Descrição complementar das obrigações recolhidas ou a recolher', 'C', NULL, 'N', NULL, 'OC', NULL, '020', NULL),
('E316', 'E', 4, 'E310', 64, 'OBRIGAÇÕES RECOLHIDAS OU A RECOLHER – FUNDO DE COMBATE À POBREZA E ICMS DIFERENCIAL DE ALÍQUOTA UF ORIGEM/DESTINO EC 87/15', 10, 'MES_REF', '* Informe o mês de referência no formato “mmaaaa”', 'N', 6, 'S', NULL, 'O', NULL, '020', NULL);
-- E500 PERÍODO DE APURAÇÃO DO IPI
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('E500', 'E', 2, 'E001', 65, 'PERÍODO DE APURAÇÃO DO IPI', 1, 'REG', 'Texto fixo contendo "E500"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('E500', 'E', 2, 'E001', 65, 'PERÍODO DE APURAÇÃO DO IPI', 2, 'IND_APUR', 'Indicador de período de apuração do IPI', 'C', 1, 'S', NULL, 'O', NULL, '020', NULL),
('E500', 'E', 2, 'E001', 65, 'PERÍODO DE APURAÇÃO DO IPI', 3, 'DT_INI', 'Data inicial a que a apuração se refere', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL),
('E500', 'E', 2, 'E001', 65, 'PERÍODO DE APURAÇÃO DO IPI', 4, 'DT_FIN', 'Data final a que a apuração se refere', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL);
-- E510 CONSOLIDAÇÃO DOS VALORES DO IPI
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('E510', 'E', 3, 'E500', 66, 'CONSOLIDAÇÃO DOS VALORES DO IPI', 1, 'REG', 'Texto fixo contendo "E510"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('E510', 'E', 3, 'E500', 66, 'CONSOLIDAÇÃO DOS VALORES DO IPI', 2, 'CFOP', 'Código Fiscal de Operação e Prestação do agrupamento de itens', 'N', 4, 'S', NULL, 'O', NULL, '020', NULL),
('E510', 'E', 3, 'E500', 66, 'CONSOLIDAÇÃO DOS VALORES DO IPI', 3, 'CST_IPI', 'Código da Situação Tributária referente ao IPI, conforme a Tabela', 'C', 2, 'S', NULL, 'O', NULL, '020', NULL),
('E510', 'E', 3, 'E500', 66, 'CONSOLIDAÇÃO DOS VALORES DO IPI', 4, 'VL_CONT_IPI', 'Parcela correspondente ao "Valor Contábil" referente ao CFOP e', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E510', 'E', 3, 'E500', 66, 'CONSOLIDAÇÃO DOS VALORES DO IPI', 5, 'VL_BC_IPI', 'Parcela correspondente ao "Valor da base de cálculo do IPI"', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E510', 'E', 3, 'E500', 66, 'CONSOLIDAÇÃO DOS VALORES DO IPI', 6, 'VL_IPI', 'Parcela correspondente ao "Valor do IPI" referente ao CFOP e ao', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL);
-- E520 APURAÇÃO DO IPI
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('E520', 'E', 3, 'E500', 67, 'APURAÇÃO DO IPI', 1, 'REG', 'Texto fixo contendo "E520"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('E520', 'E', 3, 'E500', 67, 'APURAÇÃO DO IPI', 2, 'VL_SD_ANT_IPI', 'Saldo credor do IPI transferido do período anterior', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E520', 'E', 3, 'E500', 67, 'APURAÇÃO DO IPI', 3, 'VL_DEB_IPI', 'Valor total dos débitos por "Saídas com débito do imposto"', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E520', 'E', 3, 'E500', 67, 'APURAÇÃO DO IPI', 4, 'VL_CRED_IPI', 'Valor total dos créditos por "Entradas e aquisições com crédito do', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E520', 'E', 3, 'E500', 67, 'APURAÇÃO DO IPI', 5, 'VL_OD_IPI', 'Valor de "Outros débitos" do IPI (inclusive estornos de crédito)', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E520', 'E', 3, 'E500', 67, 'APURAÇÃO DO IPI', 6, 'VL_OC_IPI', 'Valor de "Outros créditos" do IPI (inclusive estornos de débitos)', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E520', 'E', 3, 'E500', 67, 'APURAÇÃO DO IPI', 7, 'VL_SC_IPI', 'Valor do saldo credor do IPI a transportar para o período seguinte', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('E520', 'E', 3, 'E500', 67, 'APURAÇÃO DO IPI', 8, 'VL_SD_IPI', 'Valor do saldo devedor do IPI a recolher', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL);
-- E990 ENCERRAMENTO DO BLOCO E
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('E990', 'E', 1, '0000', 68, 'ENCERRAMENTO DO BLOCO E', 1, 'REG', 'Texto fixo contendo "E990"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('E990', 'E', 1, '0000', 68, 'ENCERRAMENTO DO BLOCO E', 2, 'QTD_LIN_E', 'Quantidade total de linhas do Bloco E', 'N', NULL, 'N', NULL, 'O', NULL, '020', NULL);
-- G001 ABERTURA DO BLOCO G
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('G001', 'G', 1, '0000', 69, 'ABERTURA DO BLOCO G', 1, 'REG', 'Texto fixo contendo "G001"', 'C', 4, 'S', NULL, 'O', NULL, '020', NULL),
('G001', 'G', 1, '0000', 69, 'ABERTURA DO BLOCO G', 2, 'IND_MOV', '1- Bloco sem dados informados', 'C', 1, 'S', NULL, 'O', NULL, '020', NULL);
-- G110 ICMS – ATIVO PERMANENTE – CIAP
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('G110', 'G', 2, 'G001', 70, 'ICMS – ATIVO PERMANENTE – CIAP', 1, 'REG', 'Texto fixo contendo "G110"', 'C', 4, 'S', NULL, 'O', NULL, '020', NULL),
('G110', 'G', 2, 'G001', 70, 'ICMS – ATIVO PERMANENTE – CIAP', 2, 'DT_INI', 'Data inicial a que a apuração se refere', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL),
('G110', 'G', 2, 'G001', 70, 'ICMS – ATIVO PERMANENTE – CIAP', 3, 'DT_FIN', 'Data final a que a apuração se refere', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL),
('G110', 'G', 2, 'G001', 70, 'ICMS – ATIVO PERMANENTE – CIAP', 4, 'SALDO_IN_ICMS', 'Saldo inicial de ICMS do CIAP', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('G110', 'G', 2, 'G001', 70, 'ICMS – ATIVO PERMANENTE – CIAP', 5, 'SOM_PARC', 'Somatório das parcelas de ICMS passível de apropriação de cada bem', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('G110', 'G', 2, 'G001', 70, 'ICMS – ATIVO PERMANENTE – CIAP', 6, 'VL_TRIB_EXP', 'Valor do somatório das saídas tributadas e saídas para exportação', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('G110', 'G', 2, 'G001', 70, 'ICMS – ATIVO PERMANENTE – CIAP', 7, 'VL_TOTAL', 'Valor total de saídas', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('G110', 'G', 2, 'G001', 70, 'ICMS – ATIVO PERMANENTE – CIAP', 8, 'IND_PER_SAI', 'Índice de participação das saídas tributadas e para exportação no valor total de saídas', 'N', NULL, 'N', 8, 'O', NULL, '020', NULL),
('G110', 'G', 2, 'G001', 70, 'ICMS – ATIVO PERMANENTE – CIAP', 9, 'ICMS_APROP', 'Valor de ICMS a ser apropriado na apuração do ICMS', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('G110', 'G', 2, 'G001', 70, 'ICMS – ATIVO PERMANENTE – CIAP', 10, 'SOM_ICMS_OC', 'Valor de outros créditos a ser apropriado na apuração do ICMS', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL);
-- G125 MOVIMENTAÇÃO DE BEM OU COMPONENTE DO ATIVO IMOBILIZADO
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('G125', 'G', 3, 'G110', 71, 'MOVIMENTAÇÃO DE BEM OU COMPONENTE DO ATIVO IMOBILIZADO', 1, 'REG', 'Texto fixo contendo "G125"', 'C', 4, 'S', NULL, 'O', NULL, '020', NULL),
('G125', 'G', 3, 'G110', 71, 'MOVIMENTAÇÃO DE BEM OU COMPONENTE DO ATIVO IMOBILIZADO', 2, 'COD_IND_BEM', 'Código individualizado do bem ou componente', 'C', 60, 'N', NULL, 'O', NULL, '020', NULL),
('G125', 'G', 3, 'G110', 71, 'MOVIMENTAÇÃO DE BEM OU COMPONENTE DO ATIVO IMOBILIZADO', 3, 'DT_MOV', 'Data da movimentação ou do saldo inicial', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL),
('G125', 'G', 3, 'G110', 71, 'MOVIMENTAÇÃO DE BEM OU COMPONENTE DO ATIVO IMOBILIZADO', 4, 'TIPO_MOV', 'Tipo de movimentação do bem ou componente', 'C', 2, 'S', NULL, 'O', NULL, '020', NULL),
('G125', 'G', 3, 'G110', 71, 'MOVIMENTAÇÃO DE BEM OU COMPONENTE DO ATIVO IMOBILIZADO', 5, 'VL_IMOB_ICMS_OP', 'Valor do ICMS da operação própria na entrada', 'N', NULL, 'N', 2, 'OC', NULL, '020', NULL),
('G125', 'G', 3, 'G110', 71, 'MOVIMENTAÇÃO DE BEM OU COMPONENTE DO ATIVO IMOBILIZADO', 6, 'VL_IMOB_ICMS_ST', 'Valor do ICMS da operação por substituição tributária na entrada', 'N', NULL, 'N', 2, 'OC', NULL, '020', NULL),
('G125', 'G', 3, 'G110', 71, 'MOVIMENTAÇÃO DE BEM OU COMPONENTE DO ATIVO IMOBILIZADO', 7, 'VL_IMOB_ICMS_FRT', 'Valor do ICMS sobre frete na entrada', 'N', NULL, 'N', 2, 'OC', NULL, '020', NULL),
('G125', 'G', 3, 'G110', 71, 'MOVIMENTAÇÃO DE BEM OU COMPONENTE DO ATIVO IMOBILIZADO', 8, 'VL_IMOB_ICMS_DIF', 'Valor do ICMS - diferencial de alíquota na entrada', 'N', NULL, 'N', 2, 'OC', NULL, '020', NULL),
('G125', 'G', 3, 'G110', 71, 'MOVIMENTAÇÃO DE BEM OU COMPONENTE DO ATIVO IMOBILIZADO', 9, 'NUM_PARC', 'Número da parcela do ICMS', 'N', 3, 'N', NULL, 'OC', NULL, '020', NULL),
('G125', 'G', 3, 'G110', 71, 'MOVIMENTAÇÃO DE BEM OU COMPONENTE DO ATIVO IMOBILIZADO', 10, 'VL_PARC_PASS', 'Valor da parcela de ICMS passível de apropriação', 'N', NULL, 'N', 2, 'OC', NULL, '020', NULL);
-- G126 OUTROS CRÉDITOS CIAP
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('G126', 'G', 4, 'G125', 72, 'OUTROS CRÉDITOS CIAP', 1, 'REG', 'Texto fixo contendo "G126"', 'C', 4, 'S', NULL, 'O', NULL, '020', NULL),
('G126', 'G', 4, 'G125', 72, 'OUTROS CRÉDITOS CIAP', 2, 'DT_INI', 'Data inicial do período de apuração', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL),
('G126', 'G', 4, 'G125', 72, 'OUTROS CRÉDITOS CIAP', 3, 'DT_FIM', 'Data final do período de apuração', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL),
('G126', 'G', 4, 'G125', 72, 'OUTROS CRÉDITOS CIAP', 4, 'NUM_PARC', 'Número da parcela do ICMS', 'N', 3, 'N', NULL, 'O', NULL, '020', NULL),
('G126', 'G', 4, 'G125', 72, 'OUTROS CRÉDITOS CIAP', 5, 'VL_PARC_PASS', 'Valor da parcela de ICMS passível de apropriação', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('G126', 'G', 4, 'G125', 72, 'OUTROS CRÉDITOS CIAP', 6, 'VL_TRIB_OC', 'Valor das saídas tributadas e para exportação no período', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('G126', 'G', 4, 'G125', 72, 'OUTROS CRÉDITOS CIAP', 7, 'VL_TOTAL', 'Valor total de saídas no período', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('G126', 'G', 4, 'G125', 72, 'OUTROS CRÉDITOS CIAP', 8, 'IND_PER_SAI', 'Índice de participação das saídas tributadas e para exportação', 'N', NULL, 'N', 8, 'O', NULL, '020', NULL),
('G126', 'G', 4, 'G125', 72, 'OUTROS CRÉDITOS CIAP', 9, 'VL_PARC_APROP', 'Valor de outros créditos de ICMS a ser apropriado', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL);
-- G130 IDENTIFICAÇÃO DO DOCUMENTO FISCAL
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('G130', 'G', 4, 'G125', 73, 'IDENTIFICAÇÃO DO DOCUMENTO FISCAL', 1, 'REG', 'Texto fixo contendo "G130"', 'C', 4, 'S', NULL, 'O', NULL, '020', NULL),
('G130', 'G', 4, 'G125', 73, 'IDENTIFICAÇÃO DO DOCUMENTO FISCAL', 2, 'IND_EMIT', 'Indicador do emitente do documento fiscal', 'C', 1, 'S', NULL, 'O', NULL, '020', NULL),
('G130', 'G', 4, 'G125', 73, 'IDENTIFICAÇÃO DO DOCUMENTO FISCAL', 3, 'COD_PART', 'Código do participante', 'C', 60, 'N', NULL, 'O', NULL, '020', NULL),
('G130', 'G', 4, 'G125', 73, 'IDENTIFICAÇÃO DO DOCUMENTO FISCAL', 4, 'COD_MOD', 'Código do modelo de documento fiscal', 'C', 2, 'S', NULL, 'O', NULL, '020', NULL),
('G130', 'G', 4, 'G125', 73, 'IDENTIFICAÇÃO DO DOCUMENTO FISCAL', 5, 'SERIE', 'Série do documento fiscal', 'C', 3, 'N', NULL, 'OC', NULL, '020', NULL),
('G130', 'G', 4, 'G125', 73, 'IDENTIFICAÇÃO DO DOCUMENTO FISCAL', 6, 'NUM_DOC', 'Número de documento fiscal', 'N', 9, 'N', NULL, 'O', NULL, '020', NULL),
('G130', 'G', 4, 'G125', 73, 'IDENTIFICAÇÃO DO DOCUMENTO FISCAL', 7, 'CHV_NFE_CTE', 'Chave do documento fiscal eletrônico', 'N', 44, 'S', NULL, 'OC', NULL, '020', NULL),
('G130', 'G', 4, 'G125', 73, 'IDENTIFICAÇÃO DO DOCUMENTO FISCAL', 8, 'DT_DOC', 'Data da emissão do documento fiscal', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL),
('G130', 'G', 4, 'G125', 73, 'IDENTIFICAÇÃO DO DOCUMENTO FISCAL', 9, 'NUM_DA', 'Número do documento de arrecadação estadual, se houver', 'C', NULL, 'N', NULL, 'OC', NULL, '020', NULL);
-- G140 IDENTIFICAÇÃO DO ITEM DO DOCUMENTO FISCAL
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('G140', 'G', 5, 'G130', 74, 'IDENTIFICAÇÃO DO ITEM DO DOCUMENTO FISCAL', 1, 'REG', 'Texto fixo contendo "G140"', 'C', 4, 'S', NULL, 'O', NULL, '020', NULL),
('G140', 'G', 5, 'G130', 74, 'IDENTIFICAÇÃO DO ITEM DO DOCUMENTO FISCAL', 2, 'NUM_ITEM', 'Número sequencial do item no documento fiscal', 'N', 3, 'N', NULL, 'O', NULL, '020', NULL),
('G140', 'G', 5, 'G130', 74, 'IDENTIFICAÇÃO DO ITEM DO DOCUMENTO FISCAL', 3, 'COD_ITEM', 'Código correspondente do bem no documento fiscal', 'C', 60, 'N', NULL, 'O', NULL, '020', NULL),
('G140', 'G', 5, 'G130', 74, 'IDENTIFICAÇÃO DO ITEM DO DOCUMENTO FISCAL', 4, 'QTDE', 'Quantidade do item aplicada no bem', 'N', NULL, 'N', 5, 'O', NULL, '020', NULL),
('G140', 'G', 5, 'G130', 74, 'IDENTIFICAÇÃO DO ITEM DO DOCUMENTO FISCAL', 5, 'UNID', 'Unidade do item constante no documento fiscal de entrada', 'C', 6, 'N', NULL, 'O', NULL, '020', NULL),
('G140', 'G', 5, 'G130', 74, 'IDENTIFICAÇÃO DO ITEM DO DOCUMENTO FISCAL', 6, 'VL_ICMS_OP_APLICADO', 'ICMS da operação própria na entrada do item', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('G140', 'G', 5, 'G130', 74, 'IDENTIFICAÇÃO DO ITEM DO DOCUMENTO FISCAL', 7, 'VL_ICMS_ST_APLICADO', 'ICMS ST na entrada do item', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('G140', 'G', 5, 'G130', 74, 'IDENTIFICAÇÃO DO ITEM DO DOCUMENTO FISCAL', 8, 'VL_ICMS_FRT_APLICADO', 'ICMS sobre frete na entrada do item', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('G140', 'G', 5, 'G130', 74, 'IDENTIFICAÇÃO DO ITEM DO DOCUMENTO FISCAL', 9, 'VL_ICMS_DIF_APLICADO', 'ICMS diferencial de alíquota na entrada do item', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL);
-- G990 ENCERRAMENTO DO BLOCO G
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('G990', 'G', 1, '0000', 75, 'ENCERRAMENTO DO BLOCO G', 1, 'REG', 'Texto fixo contendo "G990"', 'C', 4, 'S', NULL, 'O', NULL, '020', NULL),
('G990', 'G', 1, '0000', 75, 'ENCERRAMENTO DO BLOCO G', 2, 'QTD_LIN_G', 'Quantidade total de linhas do Bloco G', 'N', NULL, 'N', NULL, 'O', NULL, '020', NULL);
-- H001 ABERTURA DO BLOCO H
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('H001', 'H', 1, '0000', 76, 'ABERTURA DO BLOCO H', 1, 'REG', 'Texto fixo contendo "H001"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('H001', 'H', 1, '0000', 76, 'ABERTURA DO BLOCO H', 2, 'IND_MOV', 'Indicador de movimento', 'C', 1, 'S', NULL, 'O', NULL, '020', NULL);
-- H005 TOTAIS DO INVENTÁRIO
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('H005', 'H', 2, 'H001', 77, 'TOTAIS DO INVENTÁRIO', 1, 'REG', 'Texto fixo contendo "H005"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('H005', 'H', 2, 'H001', 77, 'TOTAIS DO INVENTÁRIO', 2, 'DT_INV', 'Data do inventário', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL),
('H005', 'H', 2, 'H001', 77, 'TOTAIS DO INVENTÁRIO', 3, 'VL_INV', 'Valor total do estoque', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('H005', 'H', 2, 'H001', 77, 'TOTAIS DO INVENTÁRIO', 4, 'MOT_INV', 'Informe o motivo do Inventário', 'C', 2, 'S', NULL, 'O', NULL, '020', NULL);
-- H010 INVENTÁRIO
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('H010', 'H', 3, 'H005', 78, 'INVENTÁRIO', 1, 'REG', 'Texto fixo contendo "H010"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('H010', 'H', 3, 'H005', 78, 'INVENTÁRIO', 2, 'COD_ITEM', 'Código do item (campo 02 do Registro 0200)', 'C', 60, 'N', NULL, 'O', NULL, '020', NULL),
('H010', 'H', 3, 'H005', 78, 'INVENTÁRIO', 3, 'UNID', 'Unidade do item', 'C', 6, 'N', NULL, 'O', NULL, '020', NULL),
('H010', 'H', 3, 'H005', 78, 'INVENTÁRIO', 4, 'QTD', 'Quantidade do item', 'N', NULL, 'N', 3, 'O', NULL, '020', NULL),
('H010', 'H', 3, 'H005', 78, 'INVENTÁRIO', 5, 'VL_UNIT', 'Valor unitário do item', 'N', NULL, 'N', 6, 'O', NULL, '020', NULL),
('H010', 'H', 3, 'H005', 78, 'INVENTÁRIO', 6, 'VL_ITEM', 'Valor do item', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('H010', 'H', 3, 'H005', 78, 'INVENTÁRIO', 7, 'IND_PROP', 'Indicador de propriedade/posse do item', 'C', 1, 'S', NULL, 'O', NULL, '020', NULL),
('H010', 'H', 3, 'H005', 78, 'INVENTÁRIO', 8, 'COD_PART', 'Código do participante (campo 02 do Registro 0150)', 'C', 60, 'N', NULL, 'OC', NULL, '020', NULL),
('H010', 'H', 3, 'H005', 78, 'INVENTÁRIO', 9, 'TXT_COMPL', 'Descrição complementar.', 'C', NULL, 'N', NULL, 'OC', NULL, '020', NULL),
('H010', 'H', 3, 'H005', 78, 'INVENTÁRIO', 10, 'COD_CTA', 'Código da conta analítica contábil debitada/creditada', 'C', NULL, 'N', NULL, 'OC', NULL, '020', NULL),
('H010', 'H', 3, 'H005', 78, 'INVENTÁRIO', 11, 'VL_ITEM_IR', 'Valor do item para efeitos do Imposto de Renda.', 'N', NULL, 'N', 2, 'OC', NULL, '020', NULL);
-- H020 INFORMAÇÃO COMPLEMENTAR DO INVENTÁRIO
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('H020', 'H', 4, 'H010', 79, 'INFORMAÇÃO COMPLEMENTAR DO INVENTÁRIO', 1, 'REG', 'Texto fixo contendo "H020"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('H020', 'H', 4, 'H010', 79, 'INFORMAÇÃO COMPLEMENTAR DO INVENTÁRIO', 2, 'CST_ICMS', 'Código da Situação Tributária referente ao ICMS, conforme a Tabela', 'N', 3, 'S', NULL, 'O', NULL, '020', NULL),
('H020', 'H', 4, 'H010', 79, 'INFORMAÇÃO COMPLEMENTAR DO INVENTÁRIO', 3, 'BC_ICMS', '', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('H020', 'H', 4, 'H010', 79, 'INFORMAÇÃO COMPLEMENTAR DO INVENTÁRIO', 4, 'VL_ICMS', '', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL);
-- H030 INFORMAÇÕES COMPLEMENTARES DO INVENTÁRIO DAS MERCADORIAS SUJEITAS AO REGIME DE SUBSTITUIÇÃO TRIBUTÁRIA
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('H030', 'H', 4, 'H010', 80, 'INFORMAÇÕES COMPLEMENTARES DO INVENTÁRIO DAS MERCADORIAS SUJEITAS AO REGIME DE SUBSTITUIÇÃO TRIBUTÁRIA', 1, 'REG', 'Texto fixo contendo "H030"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('H030', 'H', 4, 'H010', 80, 'INFORMAÇÕES COMPLEMENTARES DO INVENTÁRIO DAS MERCADORIAS SUJEITAS AO REGIME DE SUBSTITUIÇÃO TRIBUTÁRIA', 2, 'VL_ICMS_OP', 'Valor médio unitário do ICMS OP', 'N', NULL, 'N', 6, 'O', NULL, '020', NULL),
('H030', 'H', 4, 'H010', 80, 'INFORMAÇÕES COMPLEMENTARES DO INVENTÁRIO DAS MERCADORIAS SUJEITAS AO REGIME DE SUBSTITUIÇÃO TRIBUTÁRIA', 3, 'VL_BC_ICMS_ST', 'Valor médio unitário da base de cálculo do ICMS ST', 'N', NULL, 'N', 6, 'O', NULL, '020', NULL),
('H030', 'H', 4, 'H010', 80, 'INFORMAÇÕES COMPLEMENTARES DO INVENTÁRIO DAS MERCADORIAS SUJEITAS AO REGIME DE SUBSTITUIÇÃO TRIBUTÁRIA', 4, 'VL_ICMS_ST', 'Valor médio unitário do ICMS ST', 'N', NULL, 'N', 6, 'O', NULL, '020', NULL),
('H030', 'H', 4, 'H010', 80, 'INFORMAÇÕES COMPLEMENTARES DO INVENTÁRIO DAS MERCADORIAS SUJEITAS AO REGIME DE SUBSTITUIÇÃO TRIBUTÁRIA', 5, 'VL_FCP', 'Valor médio unitário do FCP', 'N', NULL, 'N', 6, 'O', NULL, '020', NULL);
-- H990 ENCERRAMENTO DO BLOCO H
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('H990', 'H', 1, '0000', 81, 'ENCERRAMENTO DO BLOCO H', 1, 'REG', 'Texto fixo contendo "H990"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('H990', 'H', 1, '0000', 81, 'ENCERRAMENTO DO BLOCO H', 2, 'QTD_LIN_H', 'Quantidade total de linhas do Bloco H', 'N', NULL, 'N', NULL, 'O', NULL, '020', NULL);
-- K001 ABERTURA DO BLOCO K
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('K001', 'K', 1, '0000', 82, 'ABERTURA DO BLOCO K', 1, 'REG', 'Texto fixo contendo "K001"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('K001', 'K', 1, '0000', 82, 'ABERTURA DO BLOCO K', 2, 'IND_MOV', 'Indicador de movimento', 'C', 1, 'S', NULL, 'O', NULL, '020', NULL);
-- K010 INFORMAÇÃO SOBRE O TIPO DE LEIAUTE
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('K010', 'K', 2, 'K001', 83, 'INFORMAÇÃO SOBRE O TIPO DE LEIAUTE', 1, 'REG', 'Texto fixo contendo "K010"', 'C', 4, 'S', NULL, 'O', NULL, '020', NULL),
('K010', 'K', 2, 'K001', 83, 'INFORMAÇÃO SOBRE O TIPO DE LEIAUTE', 2, 'IND_TP_LEIAUTE', 'Indicador do tipo de leiaute adotado', 'C', 1, 'S', NULL, 'O', NULL, '020', NULL);
-- K100 PERÍODO DE APURAÇÃO DO ICMS/IPI
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('K100', 'K', 2, 'K001', 84, 'PERÍODO DE APURAÇÃO DO ICMS/IPI', 1, 'REG', 'Texto fixo contendo "K100"', 'C', 4, 'S', NULL, 'O', NULL, '020', NULL),
('K100', 'K', 2, 'K001', 84, 'PERÍODO DE APURAÇÃO DO ICMS/IPI', 2, 'DT_INI', 'Data inicial da apuração', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL),
('K100', 'K', 2, 'K001', 84, 'PERÍODO DE APURAÇÃO DO ICMS/IPI', 3, 'DT_FIN', 'Data final da apuração', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL);
-- K200 ESTOQUE ESCRITURADO
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('K200', 'K', 3, 'K100', 85, 'ESTOQUE ESCRITURADO', 1, 'REG', 'Texto fixo contendo "K200"', 'C', 4, 'S', NULL, 'O', NULL, '020', NULL),
('K200', 'K', 3, 'K100', 85, 'ESTOQUE ESCRITURADO', 2, 'DT_EST', 'Data do estoque final', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL),
('K200', 'K', 3, 'K100', 85, 'ESTOQUE ESCRITURADO', 3, 'COD_ITEM', 'Código do item (campo 02 do 0200)', 'C', 60, 'N', NULL, 'O', NULL, '020', NULL),
('K200', 'K', 3, 'K100', 85, 'ESTOQUE ESCRITURADO', 4, 'QTD', 'Quantidade em estoque', 'N', NULL, 'N', 3, 'O', NULL, '020', NULL),
('K200', 'K', 3, 'K100', 85, 'ESTOQUE ESCRITURADO', 5, 'IND_EST', 'Indicador do tipo de estoque', 'C', 1, 'S', NULL, 'O', NULL, '020', NULL),
('K200', 'K', 3, 'K100', 85, 'ESTOQUE ESCRITURADO', 6, 'COD_PART', 'Código do participante dono ou detentor do estoque', 'C', 60, 'N', NULL, 'OC', NULL, '020', NULL);
-- K220 OUTRAS MOVIMENTAÇÕES INTERNAS ENTRE MERCADORIAS
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('K220', 'K', 3, 'K100', 86, 'OUTRAS MOVIMENTAÇÕES INTERNAS ENTRE MERCADORIAS', 1, 'REG', 'Texto fixo contendo "K220"', 'C', 4, 'S', NULL, 'O', NULL, '020', NULL),
('K220', 'K', 3, 'K100', 86, 'OUTRAS MOVIMENTAÇÕES INTERNAS ENTRE MERCADORIAS', 2, 'DT_MOV', 'Data da movimentação interna', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL),
('K220', 'K', 3, 'K100', 86, 'OUTRAS MOVIMENTAÇÕES INTERNAS ENTRE MERCADORIAS', 3, 'COD_ITEM_ORI', 'Código do item de origem (campo 02 do 0200)', 'C', 60, 'N', NULL, 'O', NULL, '020', NULL),
('K220', 'K', 3, 'K100', 86, 'OUTRAS MOVIMENTAÇÕES INTERNAS ENTRE MERCADORIAS', 4, 'COD_ITEM_DEST', 'Código do item de destino (campo 02 do 0200)', 'C', 60, 'N', NULL, 'O', NULL, '020', NULL),
('K220', 'K', 3, 'K100', 86, 'OUTRAS MOVIMENTAÇÕES INTERNAS ENTRE MERCADORIAS', 5, 'QTD_ORI', 'Quantidade do item de origem', 'N', NULL, 'N', 6, 'O', NULL, '020', NULL),
('K220', 'K', 3, 'K100', 86, 'OUTRAS MOVIMENTAÇÕES INTERNAS ENTRE MERCADORIAS', 6, 'QTD_DEST', 'Quantidade do item de destino', 'N', NULL, 'N', 6, 'O', NULL, '020', NULL);
-- K230 ITENS PRODUZIDOS
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('K230', 'K', 3, 'K100', 87, 'ITENS PRODUZIDOS', 1, 'REG', 'Texto fixo contendo "K230"', 'C', 4, 'S', NULL, 'O', NULL, '020', NULL),
('K230', 'K', 3, 'K100', 87, 'ITENS PRODUZIDOS', 2, 'DT_INI_OP', 'Data de início da ordem de produção', 'N', 8, 'S', NULL, 'OC', NULL, '020', NULL),
('K230', 'K', 3, 'K100', 87, 'ITENS PRODUZIDOS', 3, 'DT_FIN_OP', 'Data de conclusão da ordem de produção', 'N', 8, 'S', NULL, 'OC', NULL, '020', NULL),
('K230', 'K', 3, 'K100', 87, 'ITENS PRODUZIDOS', 4, 'COD_DOC_OP', 'Código da ordem de produção', 'C', 30, 'N', NULL, 'OC', NULL, '020', NULL),
('K230', 'K', 3, 'K100', 87, 'ITENS PRODUZIDOS', 5, 'COD_ITEM', 'Código do item produzido (campo 02 do 0200)', 'C', 60, 'N', NULL, 'O', NULL, '020', NULL),
('K230', 'K', 3, 'K100', 87, 'ITENS PRODUZIDOS', 6, 'QTD_ENC', 'Quantidade de produção acabada', 'N', NULL, 'N', 6, 'O', NULL, '020', NULL);
-- K235 INSUMOS CONSUMIDOS
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('K235', 'K', 4, 'K230', 88, 'INSUMOS CONSUMIDOS', 1, 'REG', 'Texto fixo contendo "K235"', 'C', 4, 'S', NULL, 'O', NULL, '020', NULL),
('K235', 'K', 4, 'K230', 88, 'INSUMOS CONSUMIDOS', 2, 'DT_SAIDA', 'Data de saída do estoque para o produto', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL),
('K235', 'K', 4, 'K230', 88, 'INSUMOS CONSUMIDOS', 3, 'COD_ITEM', 'Código do item componente (campo 02 do 0200)', 'C', 60, 'N', NULL, 'O', NULL, '020', NULL),
('K235', 'K', 4, 'K230', 88, 'INSUMOS CONSUMIDOS', 4, 'QTD', 'Quantidade consumida', 'N', NULL, 'N', 6, 'O', NULL, '020', NULL),
('K235', 'K', 4, 'K230', 88, 'INSUMOS CONSUMIDOS', 5, 'COD_INS_SUBST', 'Código do insumo substituído (não preencher desde 2022)', 'C', 60, 'N', NULL, 'OC', NULL, '020', NULL);
-- K280 CORREÇÃO DE APONTAMENTO - ESTOQUE ESCRITURADO
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('K280', 'K', 3, 'K100', 89, 'CORREÇÃO DE APONTAMENTO - ESTOQUE ESCRITURADO', 1, 'REG', 'Texto fixo contendo "K280"', 'C', 4, 'S', NULL, 'O', NULL, '020', NULL),
('K280', 'K', 3, 'K100', 89, 'CORREÇÃO DE APONTAMENTO - ESTOQUE ESCRITURADO', 2, 'DT_EST', 'Data do estoque final corrigido', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL),
('K280', 'K', 3, 'K100', 89, 'CORREÇÃO DE APONTAMENTO - ESTOQUE ESCRITURADO', 3, 'COD_ITEM', 'Código do item (campo 02 do 0200)', 'C', 60, 'N', NULL, 'O', NULL, '020', NULL),
('K280', 'K', 3, 'K100', 89, 'CORREÇÃO DE APONTAMENTO - ESTOQUE ESCRITURADO', 4, 'QTD_COR_POS', 'Quantidade da correção para mais', 'N', NULL, 'N', 3, 'OC', NULL, '020', NULL),
('K280', 'K', 3, 'K100', 89, 'CORREÇÃO DE APONTAMENTO - ESTOQUE ESCRITURADO', 5, 'QTD_COR_NEG', 'Quantidade da correção para menos', 'N', NULL, 'N', 3, 'OC', NULL, '020', NULL),
('K280', 'K', 3, 'K100', 89, 'CORREÇÃO DE APONTAMENTO - ESTOQUE ESCRITURADO', 6, 'IND_EST', 'Indicador do tipo de estoque', 'C', 1, 'S', NULL, 'O', NULL, '020', NULL),
('K280', 'K', 3, 'K100', 89, 'CORREÇÃO DE APONTAMENTO - ESTOQUE ESCRITURADO', 7, 'COD_PART', 'Código do participante dono ou detentor do estoque', 'C', 60, 'N', NULL, 'OC', NULL, '020', NULL);
-- K990 ENCERRAMENTO DO BLOCO K
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('K990', 'K', 1, '0000', 90, 'ENCERRAMENTO DO BLOCO K', 1, 'REG', 'Texto fixo contendo "K990"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('K990', 'K', 1, '0000', 90, 'ENCERRAMENTO DO BLOCO K', 2, 'QTD_LIN_K', 'Quantidade total de linhas do Bloco K', 'N', NULL, 'N', NULL, 'O', NULL, '020', NULL);
-- 1001 ABERTURA DO BLOCO 1
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('1001', '1', 1, '0000', 91, 'ABERTURA DO BLOCO 1', 1, 'REG', 'Texto fixo contendo "1001"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('1001', '1', 1, '0000', 91, 'ABERTURA DO BLOCO 1', 2, 'IND_MOV', 'Indicador de movimento', 'N', 1, 'S', NULL, 'O', NULL, '020', NULL);
-- 1010 OBRIGATORIEDADE DE REGISTROS DO BLOCO 1
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('1010', '1', 2, '1001', 92, 'OBRIGATORIEDADE DE REGISTROS DO BLOCO 1', 1, 'REG', 'Texto fixo contendo "1010"', 'C', 4, 'S', NULL, 'O', NULL, '020', NULL),
('1010', '1', 2, '1001', 92, 'OBRIGATORIEDADE DE REGISTROS DO BLOCO 1', 2, 'IND_EXP', 'Reg. 1100 - Ocorreu averbação (conclusão) de exportação', 'C', 1, 'S', NULL, 'O', NULL, '020', NULL),
('1010', '1', 2, '1001', 92, 'OBRIGATORIEDADE DE REGISTROS DO BLOCO 1', 3, 'IND_CCRF', 'Reg 1200 – Existem informações acerca de créditos de', 'C', 1, 'S', NULL, 'O', NULL, '020', NULL),
('1010', '1', 2, '1001', 92, 'OBRIGATORIEDADE DE REGISTROS DO BLOCO 1', 4, 'IND_COMB', 'Reg. 1300 – É comércio varejista de combustíveis com', 'C', 1, 'S', NULL, 'O', NULL, '020', NULL),
('1010', '1', 2, '1001', 92, 'OBRIGATORIEDADE DE REGISTROS DO BLOCO 1', 5, 'IND_USINA', 'Reg. 1390 – Usinas de açúcar e/álcool – O', 'C', 1, 'S', NULL, 'O', NULL, '020', NULL),
('1010', '1', 2, '1001', 92, 'OBRIGATORIEDADE DE REGISTROS DO BLOCO 1', 6, 'IND_VA', 'Reg 1400 - Sendo o registro obrigatório em sua Unidade', 'C', 1, 'S', NULL, 'O', NULL, '020', NULL),
('1010', '1', 2, '1001', 92, 'OBRIGATORIEDADE DE REGISTROS DO BLOCO 1', 7, 'IND_EE', 'Reg 1500 - A empresa é distribuidora de energia e ocorreu', 'C', 1, 'S', NULL, 'O', NULL, '020', NULL),
('1010', '1', 2, '1001', 92, 'OBRIGATORIEDADE DE REGISTROS DO BLOCO 1', 8, 'IND_CART', 'Reg 1601 - Realizou vendas com instrumentos', 'C', 1, 'S', NULL, 'O', NULL, '020', NULL),
('1010', '1', 2, '1001', 92, 'OBRIGATORIEDADE DE REGISTROS DO BLOCO 1', 9, 'IND_FORM', 'Reg. 1700 - Foram emitidos documentos fiscais em papel', 'C', 1, 'S', NULL, 'O', NULL, '020', NULL),
('1010', '1', 2, '1001', 92, 'OBRIGATORIEDADE DE REGISTROS DO BLOCO 1', 10, 'IND_AER', 'Reg 1800 - A empresa prestou serviços de transporte aéreo', 'C', 1, 'S', NULL, 'O', NULL, '020', NULL),
('1010', '1', 2, '1001', 92, 'OBRIGATORIEDADE DE REGISTROS DO BLOCO 1', 11, 'IND_GIAF1', 'Reg. 1960 - Possui informações GIAF1?', 'C', 1, 'S', NULL, 'O', NULL, '020', NULL),
('1010', '1', 2, '1001', 92, 'OBRIGATORIEDADE DE REGISTROS DO BLOCO 1', 12, 'IND_GIAF3', 'Reg. 1970 - Possui informações GIAF3?', 'C', 1, 'S', NULL, 'O', NULL, '020', NULL),
('1010', '1', 2, '1001', 92, 'OBRIGATORIEDADE DE REGISTROS DO BLOCO 1', 13, 'IND_GIAF4', 'Reg. 1980 - Possui informações GIAF4?', 'C', 1, 'S', NULL, 'O', NULL, '020', NULL),
('1010', '1', 2, '1001', 92, 'OBRIGATORIEDADE DE REGISTROS DO BLOCO 1', 14, 'IND_REST_RESSARC', 'Reg. 1250 – Possui informações consolidadas de saldos', 'C', 1, 'S', NULL, 'O', NULL, '020', NULL);
-- 1100 REGISTRO DE INFORMAÇÕES SOBRE EXPORTAÇÃO
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('1100', '1', 2, '1001', 93, 'REGISTRO DE INFORMAÇÕES SOBRE EXPORTAÇÃO', 1, 'REG', 'Texto fixo contendo “1100”.', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('1100', '1', 2, '1001', 93, 'REGISTRO DE INFORMAÇÕES SOBRE EXPORTAÇÃO', 2, 'IND_DOC', 'Tipo de documento: 0 declaração de exportação, 1 declaração simplificada, 2 declaração única de exportação', 'N', 1, 'S', NULL, 'O', NULL, '020', NULL),
('1100', '1', 2, '1001', 93, 'REGISTRO DE INFORMAÇÕES SOBRE EXPORTAÇÃO', 3, 'NRO_DE', 'Número da declaração', 'C', 14, 'N', NULL, 'O', NULL, '020', NULL),
('1100', '1', 2, '1001', 93, 'REGISTRO DE INFORMAÇÕES SOBRE EXPORTAÇÃO', 4, 'DT_DE', 'Data da declaração', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL),
('1100', '1', 2, '1001', 93, 'REGISTRO DE INFORMAÇÕES SOBRE EXPORTAÇÃO', 5, 'NAT_EXP', 'Natureza da exportação: 0 direta, 1 indireta', 'N', 1, 'S', NULL, 'O', NULL, '020', NULL),
('1100', '1', 2, '1001', 93, 'REGISTRO DE INFORMAÇÕES SOBRE EXPORTAÇÃO', 6, 'NRO_RE', 'Número do registro de exportação', 'N', 12, 'N', NULL, 'OC', NULL, '020', NULL),
('1100', '1', 2, '1001', 93, 'REGISTRO DE INFORMAÇÕES SOBRE EXPORTAÇÃO', 7, 'DT_RE', 'Data do registro de exportação', 'N', 8, 'S', NULL, 'OC', NULL, '020', NULL),
('1100', '1', 2, '1001', 93, 'REGISTRO DE INFORMAÇÕES SOBRE EXPORTAÇÃO', 8, 'CHC_EMB', 'Número do conhecimento de embarque', 'C', 18, 'N', NULL, 'OC', NULL, '020', NULL),
('1100', '1', 2, '1001', 93, 'REGISTRO DE INFORMAÇÕES SOBRE EXPORTAÇÃO', 9, 'DT_CHC', 'Data do conhecimento de embarque', 'N', 8, 'S', NULL, 'OC', NULL, '020', NULL),
('1100', '1', 2, '1001', 93, 'REGISTRO DE INFORMAÇÕES SOBRE EXPORTAÇÃO', 10, 'DT_AVB', 'Data da averbação da declaração de exportação', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL),
('1100', '1', 2, '1001', 93, 'REGISTRO DE INFORMAÇÕES SOBRE EXPORTAÇÃO', 11, 'TP_CHC', 'Tipo do conhecimento de embarque', 'N', 2, 'S', NULL, 'O', NULL, '020', NULL),
('1100', '1', 2, '1001', 93, 'REGISTRO DE INFORMAÇÕES SOBRE EXPORTAÇÃO', 12, 'PAIS', 'Código do país de destino da mercadoria (tabela do SISCOMEX)', 'N', 3, 'N', NULL, 'O', NULL, '020', NULL);
-- 1105 DOCUMENTOS FISCAIS DE EXPORTAÇÃO
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('1105', '1', 3, '1100', 94, 'DOCUMENTOS FISCAIS DE EXPORTAÇÃO', 1, 'REG', 'Texto fixo contendo “1105”.', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('1105', '1', 3, '1100', 94, 'DOCUMENTOS FISCAIS DE EXPORTAÇÃO', 2, 'COD_MOD', 'Código do modelo da nota fiscal, conforme a tabela 4.1.1', 'C', 2, 'S', NULL, 'O', NULL, '020', NULL),
('1105', '1', 3, '1100', 94, 'DOCUMENTOS FISCAIS DE EXPORTAÇÃO', 3, 'SERIE', 'Série da nota fiscal', 'C', 3, 'N', NULL, 'OC', NULL, '020', NULL),
('1105', '1', 3, '1100', 94, 'DOCUMENTOS FISCAIS DE EXPORTAÇÃO', 4, 'NUM_DOC', 'Número da nota fiscal de exportação emitida pelo exportador', 'N', 9, 'N', NULL, 'O', NULL, '020', NULL),
('1105', '1', 3, '1100', 94, 'DOCUMENTOS FISCAIS DE EXPORTAÇÃO', 5, 'CHV_NFE', 'Chave da nota fiscal eletrônica', 'C', 44, 'S', NULL, 'OC', NULL, '020', NULL),
('1105', '1', 3, '1100', 94, 'DOCUMENTOS FISCAIS DE EXPORTAÇÃO', 6, 'DT_DOC', 'Data da emissão da nota fiscal de exportação', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL),
('1105', '1', 3, '1100', 94, 'DOCUMENTOS FISCAIS DE EXPORTAÇÃO', 7, 'COD_ITEM', 'Código do item (campo 02 do registro 0200)', 'C', 60, 'N', NULL, 'O', NULL, '020', NULL);
-- 1400 INFORMAÇÃO SOBRE VALORES AGREGADOS
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('1400', '1', 2, '1001', 95, 'INFORMAÇÃO SOBRE VALORES AGREGADOS', 1, 'REG', 'Texto fixo contendo “1400”.', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('1400', '1', 2, '1001', 95, 'INFORMAÇÃO SOBRE VALORES AGREGADOS', 2, 'COD_ITEM_IPM', 'Código do item (tabela 5.9.1 ou 5.9.2 da UF, ou campo 02 do registro 0200)', 'C', 60, 'N', NULL, 'O', NULL, '020', NULL),
('1400', '1', 2, '1001', 95, 'INFORMAÇÃO SOBRE VALORES AGREGADOS', 3, 'MUN', 'Código do município de origem ou destino', 'N', 7, 'S', NULL, 'O', NULL, '020', NULL),
('1400', '1', 2, '1001', 95, 'INFORMAÇÃO SOBRE VALORES AGREGADOS', 4, 'VALOR', 'Valor mensal correspondente ao município', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL);
-- 1700 DOCUMENTOS FISCAIS UTILIZADOS
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('1700', '1', 2, '1001', 96, 'DOCUMENTOS FISCAIS UTILIZADOS', 1, 'REG', 'Texto fixo contendo “1700”.', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('1700', '1', 2, '1001', 96, 'DOCUMENTOS FISCAIS UTILIZADOS', 2, 'COD_DISP', 'Código dispositivo autorizado', 'C', 2, 'S', NULL, 'O', NULL, '020', NULL),
('1700', '1', 2, '1001', 96, 'DOCUMENTOS FISCAIS UTILIZADOS', 3, 'COD_MOD', 'Código do modelo do dispositivo autorizado, conforme a', 'C', 2, 'S', NULL, 'O', NULL, '020', NULL),
('1700', '1', 2, '1001', 96, 'DOCUMENTOS FISCAIS UTILIZADOS', 4, 'SER', 'Série do dispositivo autorizado', 'C', 4, 'N', NULL, 'OC', NULL, '020', NULL),
('1700', '1', 2, '1001', 96, 'DOCUMENTOS FISCAIS UTILIZADOS', 5, 'SUB', 'Subsérie do dispositivo autorizado', 'C', 3, 'N', NULL, 'OC', NULL, '020', NULL),
('1700', '1', 2, '1001', 96, 'DOCUMENTOS FISCAIS UTILIZADOS', 6, 'NUM_DOC_INI', 'Número do dispositivo autorizado (utilizado) inicial', 'N', 12, 'N', NULL, 'O', NULL, '020', NULL),
('1700', '1', 2, '1001', 96, 'DOCUMENTOS FISCAIS UTILIZADOS', 7, 'NUM_DOC_FIN', 'Número do dispositivo autorizado (utilizado) final', 'N', 12, 'N', NULL, 'O', NULL, '020', NULL),
('1700', '1', 2, '1001', 96, 'DOCUMENTOS FISCAIS UTILIZADOS', 8, 'NUM_AUT', 'Número da autorização, conforme dispositivo autorizado', 'N', 60, 'N', NULL, 'O', NULL, '020', NULL);
-- 1710 DOCUMENTOS FISCAIS CANCELADOS/INUTILIZADOS
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('1710', '1', 3, '1700', 97, 'DOCUMENTOS FISCAIS CANCELADOS/INUTILIZADOS', 1, 'REG', 'Texto fixo contendo “1710”.', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('1710', '1', 3, '1700', 97, 'DOCUMENTOS FISCAIS CANCELADOS/INUTILIZADOS', 2, 'NUM_DOC_INI', 'Número do dispositivo autorizado (inutilizado) inicial', 'N', 12, 'N', NULL, 'O', NULL, '020', NULL),
('1710', '1', 3, '1700', 97, 'DOCUMENTOS FISCAIS CANCELADOS/INUTILIZADOS', 3, 'NUM_DOC_FIN', 'Número do dispositivo autorizado (inutilizado) final', 'N', 12, 'N', NULL, 'O', NULL, '020', NULL);
-- 1900 INDICADOR DE SUB-APURAÇÃO DO ICMS
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('1900', '1', 2, '1001', 98, 'INDICADOR DE SUB-APURAÇÃO DO ICMS', 1, 'REG', 'Texto fixo contendo "1900"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('1900', '1', 2, '1001', 98, 'INDICADOR DE SUB-APURAÇÃO DO ICMS', 2, 'IND_APUR_ICMS', 'Indicador de outra apuração do ICMS', 'C', 1, 'S', NULL, 'O', NULL, '020', NULL),
('1900', '1', 2, '1001', 98, 'INDICADOR DE SUB-APURAÇÃO DO ICMS', 3, 'DESCR_COMPL_OUT_APUR', 'Descrição complementar de Outra Apuração do', 'C', NULL, 'N', NULL, 'O', NULL, '020', NULL);
-- 1910 PERÍODO DA SUB-APURAÇÃO DO ICMS
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('1910', '1', 3, '1900', 99, 'PERÍODO DA SUB-APURAÇÃO DO ICMS', 1, 'REG', 'Texto fixo contendo "1910"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('1910', '1', 3, '1900', 99, 'PERÍODO DA SUB-APURAÇÃO DO ICMS', 2, 'DT_INI', 'Data inicial da sub-apuração', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL),
('1910', '1', 3, '1900', 99, 'PERÍODO DA SUB-APURAÇÃO DO ICMS', 3, 'DT_FIN', 'Data final da sub-apuração', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL);
-- 1920 SUB-APURAÇÃO DO ICMS
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('1920', '1', 4, '1910', 100, 'SUB-APURAÇÃO DO ICMS', 1, 'REG', 'Texto fixo contendo "1920"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('1920', '1', 4, '1910', 100, 'SUB-APURAÇÃO DO ICMS', 2, 'VL_TOT_TRANSF_DEBITOS_OA', 'Valor total dos débitos por “Saídas e', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('1920', '1', 4, '1910', 100, 'SUB-APURAÇÃO DO ICMS', 3, 'VL_TOT_AJ_DEBITOS_OA', 'Valor total de “Ajustes a débito”', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('1920', '1', 4, '1910', 100, 'SUB-APURAÇÃO DO ICMS', 4, 'VL_ESTORNOS_CRED_OA', 'Valor total de Ajustes “Estornos de', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('1920', '1', 4, '1910', 100, 'SUB-APURAÇÃO DO ICMS', 5, 'VL_TOT_TRANSF_CREDITOS_OA', 'Valor total dos créditos por “Entradas e', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('1920', '1', 4, '1910', 100, 'SUB-APURAÇÃO DO ICMS', 6, 'VL_TOT_AJ_CREDITOS_OA', 'Valor total de “Ajustes a crédito”', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('1920', '1', 4, '1910', 100, 'SUB-APURAÇÃO DO ICMS', 7, 'VL_ESTORNOS_DEB_OA', 'Valor total de Ajustes “Estornos de', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('1920', '1', 4, '1910', 100, 'SUB-APURAÇÃO DO ICMS', 8, 'VL_SLD_CREDOR_ANT_OA', 'Valor total de “Saldo credor do período', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('1920', '1', 4, '1910', 100, 'SUB-APURAÇÃO DO ICMS', 9, 'VL_SLD_APURADO_OA', 'Valor do saldo devedor apurado', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('1920', '1', 4, '1910', 100, 'SUB-APURAÇÃO DO ICMS', 10, 'VL_TOT_DED', 'Valor total de “Deduções”', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('1920', '1', 4, '1910', 100, 'SUB-APURAÇÃO DO ICMS', 11, 'VL_ICMS_RECOLHER_OA', 'Valor total de "ICMS a recolher (09-10)', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('1920', '1', 4, '1910', 100, 'SUB-APURAÇÃO DO ICMS', 12, 'VL_SLD_CREDOR_TRANSP_OA', 'Valor total de “Saldo credor a transportar', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('1920', '1', 4, '1910', 100, 'SUB-APURAÇÃO DO ICMS', 13, 'DEB_ESP_OA', 'Valores recolhidos ou a recolher, extra-', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL);
-- 1921 AJUSTE/BENEFÍCIO/INCENTIVO DA SUB-APURAÇÃO DO ICMS
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('1921', '1', 5, '1920', 101, 'AJUSTE/BENEFÍCIO/INCENTIVO DA SUB-APURAÇÃO DO ICMS', 1, 'REG', 'Texto fixo contendo "1921"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('1921', '1', 5, '1920', 101, 'AJUSTE/BENEFÍCIO/INCENTIVO DA SUB-APURAÇÃO DO ICMS', 2, 'COD_AJ_APUR', 'Código do ajuste da SUB-APURAÇÃO e dedução,', 'C', 8, 'S', NULL, 'O', NULL, '020', NULL),
('1921', '1', 5, '1920', 101, 'AJUSTE/BENEFÍCIO/INCENTIVO DA SUB-APURAÇÃO DO ICMS', 3, 'DESCR_COMPL_AJ', 'Descrição complementar do ajuste da apuração.', 'C', NULL, 'N', NULL, 'OC', NULL, '020', NULL),
('1921', '1', 5, '1920', 101, 'AJUSTE/BENEFÍCIO/INCENTIVO DA SUB-APURAÇÃO DO ICMS', 4, 'VL_AJ_APUR', 'Valor do ajuste da apuração', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('1921', '1', 5, '1920', 101, 'AJUSTE/BENEFÍCIO/INCENTIVO DA SUB-APURAÇÃO DO ICMS', 5, 'IND_BENEFICIO', 'Indicador de benefício fiscal (repercussão econômica, art. 385, V, da LC 214/2025)', 'N', 1, 'N', NULL, 'O', NULL, '021', NULL);
-- 1922 INFORMAÇÕES ADICIONAIS DOS AJUSTES DA SUB-APURAÇÃO DO ICMS
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('1922', '1', 6, '1921', 102, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA SUB-APURAÇÃO DO ICMS', 1, 'REG', 'Texto fixo contendo "1922"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('1922', '1', 6, '1921', 102, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA SUB-APURAÇÃO DO ICMS', 2, 'NUM_DA', 'Número do documento de arrecadação estadual, se houver', 'C', NULL, 'N', NULL, 'OC', NULL, '020', NULL),
('1922', '1', 6, '1921', 102, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA SUB-APURAÇÃO DO ICMS', 3, 'NUM_PROC', 'Número do processo ao qual o ajuste está vinculado, se houver', 'C', 60, 'N', NULL, 'OC', NULL, '020', NULL),
('1922', '1', 6, '1921', 102, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA SUB-APURAÇÃO DO ICMS', 4, 'IND_PROC', 'Indicador da origem do processo', 'C', 1, 'S', NULL, 'OC', NULL, '020', NULL),
('1922', '1', 6, '1921', 102, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA SUB-APURAÇÃO DO ICMS', 5, 'PROC', 'Descrição resumida do processo que embasou o lançamento', 'C', NULL, 'N', NULL, 'OC', NULL, '020', NULL),
('1922', '1', 6, '1921', 102, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA SUB-APURAÇÃO DO ICMS', 6, 'TXT_COMPL', 'Descrição complementar', 'C', NULL, 'N', NULL, 'OC', NULL, '020', NULL);
-- 1923 INFORMAÇÕES ADICIONAIS DOS AJUSTES DA SUB-APURAÇÃO DO ICMS – IDENTIFICAÇÃO DOS DOCUMENTOS FISCAIS
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('1923', '1', 6, '1921', 103, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA SUB-APURAÇÃO DO ICMS – IDENTIFICAÇÃO DOS DOCUMENTOS FISCAIS', 1, 'REG', 'Texto fixo contendo "1923"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('1923', '1', 6, '1921', 103, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA SUB-APURAÇÃO DO ICMS – IDENTIFICAÇÃO DOS DOCUMENTOS FISCAIS', 2, 'COD_PART', 'Código do participante (campo 02 do Registro 0150)', 'C', 60, 'N', NULL, 'O', NULL, '020', NULL),
('1923', '1', 6, '1921', 103, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA SUB-APURAÇÃO DO ICMS – IDENTIFICAÇÃO DOS DOCUMENTOS FISCAIS', 3, 'COD_MOD', 'Código do modelo do documento fiscal, conforme a Tabela 4.1.1', 'C', 2, 'S', NULL, 'O', NULL, '020', NULL),
('1923', '1', 6, '1921', 103, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA SUB-APURAÇÃO DO ICMS – IDENTIFICAÇÃO DOS DOCUMENTOS FISCAIS', 4, 'SER', 'Série do documento fiscal', 'C', 4, 'N', NULL, 'OC', NULL, '020', NULL),
('1923', '1', 6, '1921', 103, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA SUB-APURAÇÃO DO ICMS – IDENTIFICAÇÃO DOS DOCUMENTOS FISCAIS', 5, 'SUB', 'Subsérie do documento fiscal', 'N', 3, 'N', NULL, 'OC', NULL, '020', NULL),
('1923', '1', 6, '1921', 103, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA SUB-APURAÇÃO DO ICMS – IDENTIFICAÇÃO DOS DOCUMENTOS FISCAIS', 6, 'NUM_DOC', 'Número do documento fiscal', 'N', 9, 'N', NULL, 'O', NULL, '020', NULL),
('1923', '1', 6, '1921', 103, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA SUB-APURAÇÃO DO ICMS – IDENTIFICAÇÃO DOS DOCUMENTOS FISCAIS', 7, 'DT_DOC', 'Data da emissão do documento fiscal', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL),
('1923', '1', 6, '1921', 103, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA SUB-APURAÇÃO DO ICMS – IDENTIFICAÇÃO DOS DOCUMENTOS FISCAIS', 8, 'COD_ITEM', 'Código do item (campo 02 do Registro 0200)', 'C', 60, 'N', NULL, 'OC', NULL, '020', NULL),
('1923', '1', 6, '1921', 103, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA SUB-APURAÇÃO DO ICMS – IDENTIFICAÇÃO DOS DOCUMENTOS FISCAIS', 9, 'VL_AJ_ITEM', 'Valor do ajuste para a operação/item', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('1923', '1', 6, '1921', 103, 'INFORMAÇÕES ADICIONAIS DOS AJUSTES DA SUB-APURAÇÃO DO ICMS – IDENTIFICAÇÃO DOS DOCUMENTOS FISCAIS', 10, 'CHV_DOCE', 'e Chave do Documento Eletrônico', 'C', 44, 'S', NULL, 'OC', NULL, '020', NULL);
-- 1925 INFORMAÇÕES ADICIONAIS DA SUB-APURAÇÃO – VALORES DECLARATÓRIOS
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('1925', '1', 5, '1920', 104, 'INFORMAÇÕES ADICIONAIS DA SUB-APURAÇÃO – VALORES DECLARATÓRIOS', 1, 'REG', 'Texto fixo contendo "1925"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('1925', '1', 5, '1920', 104, 'INFORMAÇÕES ADICIONAIS DA SUB-APURAÇÃO – VALORES DECLARATÓRIOS', 2, 'COD_INF_ADIC', 'Código da informação adicional conforme tabela a ser', 'C', 8, 'S', NULL, 'O', NULL, '020', NULL),
('1925', '1', 5, '1920', 104, 'INFORMAÇÕES ADICIONAIS DA SUB-APURAÇÃO – VALORES DECLARATÓRIOS', 3, 'VL_INF_ADIC', 'Valor referente à informação adicional', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('1925', '1', 5, '1920', 104, 'INFORMAÇÕES ADICIONAIS DA SUB-APURAÇÃO – VALORES DECLARATÓRIOS', 4, 'DESCR_COMPL_AJ', 'Descrição complementar do ajuste', 'C', NULL, 'N', NULL, 'OC', NULL, '020', NULL);
-- 1926 OBRIGAÇÕES DO ICMS A RECOLHER – OPERAÇÕES REFERENTES À SUB-APURAÇÃO
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('1926', '1', 5, '1920', 105, 'OBRIGAÇÕES DO ICMS A RECOLHER – OPERAÇÕES REFERENTES À SUB-APURAÇÃO', 1, 'REG', 'Texto fixo contendo "1926"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('1926', '1', 5, '1920', 105, 'OBRIGAÇÕES DO ICMS A RECOLHER – OPERAÇÕES REFERENTES À SUB-APURAÇÃO', 2, 'COD_OR', 'Código da obrigação a recolher, conforme a Tabela 5.4', 'C', 3, 'S', NULL, 'O', NULL, '020', NULL),
('1926', '1', 5, '1920', 105, 'OBRIGAÇÕES DO ICMS A RECOLHER – OPERAÇÕES REFERENTES À SUB-APURAÇÃO', 3, 'VL_OR', 'Valor da obrigação a recolher', 'N', NULL, 'N', 2, 'O', NULL, '020', NULL),
('1926', '1', 5, '1920', 105, 'OBRIGAÇÕES DO ICMS A RECOLHER – OPERAÇÕES REFERENTES À SUB-APURAÇÃO', 4, 'DT_VCTO', 'Data de vencimento da obrigação', 'N', 8, 'S', NULL, 'O', NULL, '020', NULL),
('1926', '1', 5, '1920', 105, 'OBRIGAÇÕES DO ICMS A RECOLHER – OPERAÇÕES REFERENTES À SUB-APURAÇÃO', 5, 'COD_REC', 'Código de receita referente à obrigação, próprio da', 'C', NULL, 'N', NULL, 'O', NULL, '020', NULL),
('1926', '1', 5, '1920', 105, 'OBRIGAÇÕES DO ICMS A RECOLHER – OPERAÇÕES REFERENTES À SUB-APURAÇÃO', 6, 'NUM_PROC', 'Número do processo ou auto de infração ao qual a', 'C', 60, 'N', NULL, 'OC', NULL, '020', NULL),
('1926', '1', 5, '1920', 105, 'OBRIGAÇÕES DO ICMS A RECOLHER – OPERAÇÕES REFERENTES À SUB-APURAÇÃO', 7, 'IND_PROC', 'Indicador da origem do processo', 'C', 1, 'S', NULL, 'OC', NULL, '020', NULL),
('1926', '1', 5, '1920', 105, 'OBRIGAÇÕES DO ICMS A RECOLHER – OPERAÇÕES REFERENTES À SUB-APURAÇÃO', 8, 'PROC', 'Descrição resumida do processo que embasou o', 'C', NULL, 'N', NULL, 'OC', NULL, '020', NULL),
('1926', '1', 5, '1920', 105, 'OBRIGAÇÕES DO ICMS A RECOLHER – OPERAÇÕES REFERENTES À SUB-APURAÇÃO', 9, 'TXT_COMPL', 'Descrição complementar das obrigações a recolher.', 'C', NULL, 'N', NULL, 'OC', NULL, '020', NULL),
('1926', '1', 5, '1920', 105, 'OBRIGAÇÕES DO ICMS A RECOLHER – OPERAÇÕES REFERENTES À SUB-APURAÇÃO', 10, 'MES_REF', '* Informe o mês de referência no formato “mmaaaa”', 'N', 6, 'S', NULL, 'O', NULL, '020', NULL);
-- 1990 ENCERRAMENTO DO BLOCO 1
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('1990', '1', 1, '0000', 106, 'ENCERRAMENTO DO BLOCO 1', 1, 'REG', 'Texto fixo contendo "1990"', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('1990', '1', 1, '0000', 106, 'ENCERRAMENTO DO BLOCO 1', 2, 'QTD_LIN_1', 'Quantidade total de linhas do Bloco 1', 'N', NULL, 'N', NULL, 'O', NULL, '020', NULL);
-- 9001 ABERTURA DO BLOCO 9
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('9001', '9', 1, '0000', 107, 'ABERTURA DO BLOCO 9', 1, 'REG', 'Texto fixo contendo “9001”.', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('9001', '9', 1, '0000', 107, 'ABERTURA DO BLOCO 9', 2, 'IND_MOV', 'Indicador de movimento', 'N', 1, 'S', NULL, 'O', NULL, '020', NULL);
-- 9900 REGISTROS DO ARQUIVO
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('9900', '9', 2, '9001', 108, 'REGISTROS DO ARQUIVO', 1, 'REG', 'Texto fixo contendo “9900”.', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('9900', '9', 2, '9001', 108, 'REGISTROS DO ARQUIVO', 2, 'REG_BLC', 'Registro que será totalizado no próximo campo.', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('9900', '9', 2, '9001', 108, 'REGISTROS DO ARQUIVO', 3, 'QTD_REG_BLC', 'Total de registros do tipo informado no campo anterior.', 'N', NULL, 'N', NULL, 'O', NULL, '020', NULL);
-- 9990 ENCERRAMENTO DO BLOCO 9
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('9990', '9', 1, '0000', 109, 'ENCERRAMENTO DO BLOCO 9', 1, 'REG', 'Texto fixo contendo “9990”.', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('9990', '9', 1, '0000', 109, 'ENCERRAMENTO DO BLOCO 9', 2, 'QTD_LIN_9', 'Quantidade total de linhas do Bloco 9.', 'N', NULL, 'N', NULL, 'O', NULL, '020', NULL);
-- 9999 ENCERRAMENTO DO ARQUIVO DIGITAL
INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('9999', '9', 0, NULL, 110, 'ENCERRAMENTO DO ARQUIVO DIGITAL', 1, 'REG', 'Texto fixo contendo “9999”.', 'C', 4, 'N', NULL, 'O', NULL, '020', NULL),
('9999', '9', 0, NULL, 110, 'ENCERRAMENTO DO ARQUIVO DIGITAL', 2, 'QTD_LIN', 'Quantidade total de linhas do arquivo digital.', 'N', NULL, 'N', NULL, 'O', NULL, '020', NULL);
