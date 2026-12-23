-- ==============================================================================
-- SPED PIS/COFINS (EFD-Contribuições): leiaute por versão para o motor da API (etapa 5, entregas 1 e 2; 23/12/2026)
-- Sem chamado: Refatoração: migração do Gerar SPED PIS/COFINS para o SAX Web
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- ARQUIVO GERADO por scripts/sped_contrib_leiaute_sql.js a partir de services/sped_contribuicoes/leiaute/registros.json:
-- não edite à mão (altere o JSON e rode o gerador).
--
--   sped_contrib_leiaute_versao (principal, nova)  versão do leiaute (campo COD_VER do 0000) e vigência; o motor escolhe
--                                                  a versão pela data final do período. O fim da última versão é o
--                                                  último dia do PIS e da COFINS
--   sped_contrib_leiaute (principal, nova)         um registro por campo de cada registro do arquivo, com as mesmas
--                                                  colunas de sped_leiaute (SPED Fiscal)
--
-- Fonte: Guia Prático da EFD-Contribuições 1.34 (24/02/2021; a versão 1.35 só acrescentou as seções 11 e 12 do capítulo I), com a ordem dos campos conferida com o componente ACBrSPED.
-- Carga: 81 registros e 713 campos (blocos 0, A, C, D, F, M, 1 e 9; do bloco I, só a abertura e o encerramento).
--
-- Impacto no SAX desktop: nenhum (tabelas novas, lidas só pela API). Reexecutável: as versões são atualizadas e os
-- campos dos registros deste script são apagados e gravados de novo.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`sped_contrib_leiaute_versao` (
  `COD_VER` CHAR(3) NOT NULL COMMENT 'Codigo da versao do leiaute (campo COD_VER do registro 0000)',
  `DT_INI` DATE NOT NULL COMMENT 'Inicio da vigencia (data final do periodo da escrituracao)',
  `DT_FIN` DATE DEFAULT NULL COMMENT 'Fim da vigencia; nulo = em vigor',
  `DESCRICAO` VARCHAR(255) DEFAULT NULL COMMENT 'Ato que instituiu a versao',
  PRIMARY KEY (`COD_VER`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SPED PIS/COFINS: versoes do leiaute e vigencia';

INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute_versao` (`COD_VER`, `DT_INI`, `DT_FIN`, `DESCRICAO`)
VALUES ('006', '2020-01-01', '2027-02-28', 'Leiaute 3.2.0 da EFD-Contribuições; fim em 28/02/2027 pela decisão do STF de 21/12/2026 (ajustar se o prazo mudar)')
ON DUPLICATE KEY UPDATE `DT_INI` = VALUES(`DT_INI`), `DT_FIN` = VALUES(`DT_FIN`), `DESCRICAO` = VALUES(`DESCRICAO`);

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (
  `ID` INT(10) NOT NULL AUTO_INCREMENT,
  `REG` CHAR(4) NOT NULL COMMENT 'Registro (ex.: 0150)',
  `BLOCO` CHAR(1) NOT NULL COMMENT 'Bloco do registro (0, A, C, D, F, I, M, P, 1, 9)',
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
  UNIQUE KEY `UK_SPED_CONTRIB_LEIAUTE` (`REG`, `CAMPO_NUM`, `COD_VER_INI`),
  KEY `IX_SPED_CONTRIB_LEIAUTE_VERSAO` (`COD_VER_INI`, `COD_VER_FIM`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SPED PIS/COFINS: campos de cada registro por versao do leiaute';

DELETE FROM `${DB_PREFIX}_principal`.`sped_contrib_leiaute` WHERE `REG` IN ('0000', '0001', '0100', '0110', '0111', '0140', '0150', '0190', '0200', '0205', '0400', '0500', '0990', 'A001', 'A010', 'A100', 'A170', 'A990', 'C001', 'C010', 'C100', 'C120', 'C170', 'C175', 'C500', 'C501', 'C505', 'C990', 'D001', 'D010', 'D100', 'D101', 'D105', 'D500', 'D501', 'D505', 'D990', 'F001', 'F010', 'F100', 'F120', 'F130', 'F600', 'F700', 'F990', 'I001', 'I990', 'M001', 'M100', 'M105', 'M110', 'M200', 'M205', 'M210', 'M215', 'M220', 'M225', 'M400', 'M410', 'M500', 'M505', 'M510', 'M600', 'M605', 'M610', 'M615', 'M620', 'M625', 'M800', 'M810', 'M990', '1001', '1100', '1300', '1500', '1700', '1990', '9001', '9900', '9990', '9999');

-- 0000 ABERTURA DO ARQUIVO DIGITAL E IDENTIFICAÇÃO DA PESSOA JURÍDICA
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('0000', '0', 0, NULL, 1, 'ABERTURA DO ARQUIVO DIGITAL E IDENTIFICAÇÃO DA PESSOA JURÍDICA', 1, 'REG', 'Texto fixo contendo "0000"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('0000', '0', 0, NULL, 1, 'ABERTURA DO ARQUIVO DIGITAL E IDENTIFICAÇÃO DA PESSOA JURÍDICA', 2, 'COD_VER', 'Código da versão do leiaute conforme a tabela 3.1.1.', 'N', 3, 'S', NULL, 'O', NULL, '006', NULL),
('0000', '0', 0, NULL, 1, 'ABERTURA DO ARQUIVO DIGITAL E IDENTIFICAÇÃO DA PESSOA JURÍDICA', 3, 'TIPO_ESCRIT', 'Tipo de escrituração: 0 - Original; 1 – Retificadora.', 'N', 1, 'S', NULL, 'O', NULL, '006', NULL),
('0000', '0', 0, NULL, 1, 'ABERTURA DO ARQUIVO DIGITAL E IDENTIFICAÇÃO DA PESSOA JURÍDICA', 4, 'IND_SIT_ESP', 'Indicador de situação especial: 0 - Abertura 1 - Cisão 2 - Fusão 3 - Incorporação 4 – Encerramento', 'N', 1, 'S', NULL, 'OC', NULL, '006', NULL),
('0000', '0', 0, NULL, 1, 'ABERTURA DO ARQUIVO DIGITAL E IDENTIFICAÇÃO DA PESSOA JURÍDICA', 5, 'NUM_REC_ANTERIOR', 'Número do Recibo da Escrituração anterior a ser retificada, utilizado quando TIPO_ESCRIT for igual a 1', 'C', 41, 'S', NULL, 'OC', NULL, '006', NULL),
('0000', '0', 0, NULL, 1, 'ABERTURA DO ARQUIVO DIGITAL E IDENTIFICAÇÃO DA PESSOA JURÍDICA', 6, 'DT_INI', 'Data inicial das informações contidas no arquivo.', 'N', 8, 'S', NULL, 'O', NULL, '006', NULL),
('0000', '0', 0, NULL, 1, 'ABERTURA DO ARQUIVO DIGITAL E IDENTIFICAÇÃO DA PESSOA JURÍDICA', 7, 'DT_FIN', 'Data final das informações contidas no arquivo.', 'N', 8, 'S', NULL, 'O', NULL, '006', NULL),
('0000', '0', 0, NULL, 1, 'ABERTURA DO ARQUIVO DIGITAL E IDENTIFICAÇÃO DA PESSOA JURÍDICA', 8, 'NOME', 'Nome empresarial da pessoa jurídica', 'C', 100, 'N', NULL, 'O', NULL, '006', NULL),
('0000', '0', 0, NULL, 1, 'ABERTURA DO ARQUIVO DIGITAL E IDENTIFICAÇÃO DA PESSOA JURÍDICA', 9, 'CNPJ', 'Número de inscrição do estabelecimento matriz da pessoa jurídica no CNPJ.', 'C', 14, 'S', NULL, 'O', NULL, '006', NULL),
('0000', '0', 0, NULL, 1, 'ABERTURA DO ARQUIVO DIGITAL E IDENTIFICAÇÃO DA PESSOA JURÍDICA', 10, 'UF', 'Sigla da Unidade da Federação da pessoa jurídica.', 'C', 2, 'S', NULL, 'O', NULL, '006', NULL),
('0000', '0', 0, NULL, 1, 'ABERTURA DO ARQUIVO DIGITAL E IDENTIFICAÇÃO DA PESSOA JURÍDICA', 11, 'COD_MUN', 'Código do município do domicílio fiscal da pessoa jurídica, conforme a tabela IBGE', 'N', 7, 'S', NULL, 'O', NULL, '006', NULL),
('0000', '0', 0, NULL, 1, 'ABERTURA DO ARQUIVO DIGITAL E IDENTIFICAÇÃO DA PESSOA JURÍDICA', 12, 'SUFRAMA', 'Inscrição da pessoa jurídica na Suframa', 'C', 9, 'S', NULL, 'OC', NULL, '006', NULL),
('0000', '0', 0, NULL, 1, 'ABERTURA DO ARQUIVO DIGITAL E IDENTIFICAÇÃO DA PESSOA JURÍDICA', 13, 'IND_NAT_PJ', 'Indicador da natureza da pessoa jurídica: 00 – Pessoa jurídica em geral 01 – Sociedade cooperativa 02 – Entidade sujeita ao PIS/Pasep exclusivamente com base na Folha de Salários Indicador da naturez', 'N', 2, 'S', NULL, 'OC', NULL, '006', NULL),
('0000', '0', 0, NULL, 1, 'ABERTURA DO ARQUIVO DIGITAL E IDENTIFICAÇÃO DA PESSOA JURÍDICA', 14, 'IND_ATIV', 'Indicador de tipo de atividade preponderante: 0 – Industrial ou equiparado a industrial; 1 – Prestador de serviços; 2 - Atividade de comércio; 3 – Pessoas jurídicas referidas nos §§ 6º, 8º e 9º do ar', 'N', 1, 'N', NULL, 'O', NULL, '006', NULL);
-- 0001 ABERTURA DO BLOCO 0
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('0001', '0', 1, '0000', 2, 'ABERTURA DO BLOCO 0', 1, 'REG', 'Texto fixo contendo "0001"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('0001', '0', 1, '0000', 2, 'ABERTURA DO BLOCO 0', 2, 'IND_MOV', 'Indicador de movimento: 0 - Bloco com dados informados; 1 – Bloco sem dados informados.', 'N', 1, 'N', NULL, 'O', NULL, '006', NULL);
-- 0100 DADOS DO CONTABILISTA
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('0100', '0', 2, '0001', 3, 'DADOS DO CONTABILISTA', 1, 'REG', 'Texto fixo contendo "0100"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('0100', '0', 2, '0001', 3, 'DADOS DO CONTABILISTA', 2, 'NOME', 'Nome do contabilista.', 'C', 100, 'N', NULL, 'O', NULL, '006', NULL),
('0100', '0', 2, '0001', 3, 'DADOS DO CONTABILISTA', 3, 'CPF', 'Número de inscrição do contabilista no CPF.', 'N', 11, 'S', NULL, 'O', NULL, '006', NULL),
('0100', '0', 2, '0001', 3, 'DADOS DO CONTABILISTA', 4, 'CRC', 'Número de inscrição do contabilista no Conselho Regional de Contabilidade.', 'C', 15, 'N', NULL, 'O', NULL, '006', NULL),
('0100', '0', 2, '0001', 3, 'DADOS DO CONTABILISTA', 5, 'CNPJ', 'Número de inscrição do escritório de contabilidade no CNPJ, se houver.', 'C', 14, 'S', NULL, 'OC', NULL, '006', NULL),
('0100', '0', 2, '0001', 3, 'DADOS DO CONTABILISTA', 6, 'CEP', 'Código de Endereçamento Postal.', 'N', 8, 'S', NULL, 'OC', NULL, '006', NULL),
('0100', '0', 2, '0001', 3, 'DADOS DO CONTABILISTA', 7, 'END', 'Logradouro e endereço do imóvel.', 'C', 60, 'N', NULL, 'OC', NULL, '006', NULL),
('0100', '0', 2, '0001', 3, 'DADOS DO CONTABILISTA', 8, 'NUM', 'Número do imóvel.', 'C', NULL, 'N', NULL, 'OC', NULL, '006', NULL),
('0100', '0', 2, '0001', 3, 'DADOS DO CONTABILISTA', 9, 'COMPL', 'Dados complementares do endereço.', 'C', 60, 'N', NULL, 'OC', NULL, '006', NULL),
('0100', '0', 2, '0001', 3, 'DADOS DO CONTABILISTA', 10, 'BAIRRO', 'Bairro em que o imóvel está situado.', 'C', 60, 'N', NULL, 'OC', NULL, '006', NULL),
('0100', '0', 2, '0001', 3, 'DADOS DO CONTABILISTA', 11, 'FONE', 'Número do telefone.', 'C', 11, 'N', NULL, 'OC', NULL, '006', NULL),
('0100', '0', 2, '0001', 3, 'DADOS DO CONTABILISTA', 12, 'FAX', 'Número do fax.', 'C', 11, 'N', NULL, 'OC', NULL, '006', NULL),
('0100', '0', 2, '0001', 3, 'DADOS DO CONTABILISTA', 13, 'EMAIL', 'Endereço do correio eletrônico.', 'C', NULL, 'N', NULL, 'OC', NULL, '006', NULL),
('0100', '0', 2, '0001', 3, 'DADOS DO CONTABILISTA', 14, 'COD_MUN', 'Código do município, conforme tabela IBGE.', 'N', 7, 'S', NULL, 'OC', NULL, '006', NULL);
-- 0110 REGIMES DE APURAÇÃO DA CONTRIBUIÇÃO SOCIAL E DE APROPRIAÇÃO DE CRÉDITO
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('0110', '0', 2, '0001', 4, 'REGIMES DE APURAÇÃO DA CONTRIBUIÇÃO SOCIAL E DE APROPRIAÇÃO DE CRÉDITO', 1, 'REG', 'Texto fixo contendo "0110"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('0110', '0', 2, '0001', 4, 'REGIMES DE APURAÇÃO DA CONTRIBUIÇÃO SOCIAL E DE APROPRIAÇÃO DE CRÉDITO', 2, 'COD_INC_TRIB', 'Código indicador da incidência tributária no período: 1 – Escrituração de operações com incidência exclusivamente no regime não-cumulativo; 2 – Escrituração de operações com incidência exclusivamen', 'N', 1, 'N', NULL, 'O', NULL, '006', NULL),
('0110', '0', 2, '0001', 4, 'REGIMES DE APURAÇÃO DA CONTRIBUIÇÃO SOCIAL E DE APROPRIAÇÃO DE CRÉDITO', 3, 'IND_APRO_CRED', 'Código indicador de método de apropriação de créditos comuns, no caso de incidência no regime não-cumulativo (COD_INC_TRIB = 1 ou 3): 1 – Método de Apropriação Direta; 2 – Método de Rateio Propo', 'N', 1, 'N', NULL, 'OC', NULL, '006', NULL),
('0110', '0', 2, '0001', 4, 'REGIMES DE APURAÇÃO DA CONTRIBUIÇÃO SOCIAL E DE APROPRIAÇÃO DE CRÉDITO', 4, 'COD_TIPO_CONT', 'Código indicador do Tipo de Contribuição Apurada no Período 1 – Apuração da Contribuição Exclusivamente a Alíquota Básica 2 – Apuração da Contribuição a Alíquotas Específicas (Diferenciadas e/ou', 'N', 1, 'N', NULL, 'OC', NULL, '006', NULL),
('0110', '0', 2, '0001', 4, 'REGIMES DE APURAÇÃO DA CONTRIBUIÇÃO SOCIAL E DE APROPRIAÇÃO DE CRÉDITO', 5, 'IND_REG_CUM', 'Código indicador do critério de escrituração e apuração adotado, no caso de incidência exclusivamente no regime cumulativo (COD_INC_TRIB = 2), pela pessoa jurídica submetida ao regime de tributação', 'N', 1, 'N', NULL, 'OC', NULL, '006', NULL);
-- 0111 TABELA DE RECEITA BRUTA MENSAL PARA FINS DE RATEIO DE CRÉDITOS COMUNS
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('0111', '0', 3, '0110', 5, 'TABELA DE RECEITA BRUTA MENSAL PARA FINS DE RATEIO DE CRÉDITOS COMUNS', 1, 'REG', 'Texto fixo contendo "0111"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('0111', '0', 3, '0110', 5, 'TABELA DE RECEITA BRUTA MENSAL PARA FINS DE RATEIO DE CRÉDITOS COMUNS', 2, 'REC_BRU_NCUM_TRIB_MI', 'Receita Bruta Não-Cumulativa - Tributada no Mercado Interno', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('0111', '0', 3, '0110', 5, 'TABELA DE RECEITA BRUTA MENSAL PARA FINS DE RATEIO DE CRÉDITOS COMUNS', 3, 'REC_BRU_NCUM_NT_MI', 'Receita bruta não cumulativa - não tributada no mercado interno', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('0111', '0', 3, '0110', 5, 'TABELA DE RECEITA BRUTA MENSAL PARA FINS DE RATEIO DE CRÉDITOS COMUNS', 4, 'REC_BRU_NCUM_EXP', 'Receita Bruta Não-Cumulativa – Exportação', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('0111', '0', 3, '0110', 5, 'TABELA DE RECEITA BRUTA MENSAL PARA FINS DE RATEIO DE CRÉDITOS COMUNS', 5, 'REC_BRU_CUM', 'Receita Bruta Cumulativa', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('0111', '0', 3, '0110', 5, 'TABELA DE RECEITA BRUTA MENSAL PARA FINS DE RATEIO DE CRÉDITOS COMUNS', 6, 'REC_BRU_TOTAL', 'Receita Bruta Total', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL);
-- 0140 TABELA DE CADASTRO DE ESTABELECIMENTOS
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('0140', '0', 2, '0001', 6, 'TABELA DE CADASTRO DE ESTABELECIMENTOS', 1, 'REG', 'Texto fixo contendo "0140"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('0140', '0', 2, '0001', 6, 'TABELA DE CADASTRO DE ESTABELECIMENTOS', 2, 'COD_EST', 'Código de identificação do estabelecimento', 'C', 60, 'N', NULL, 'OC', NULL, '006', NULL),
('0140', '0', 2, '0001', 6, 'TABELA DE CADASTRO DE ESTABELECIMENTOS', 3, 'NOME', 'Nome empresarial do estabelecimento', 'C', 100, 'N', NULL, 'O', NULL, '006', NULL),
('0140', '0', 2, '0001', 6, 'TABELA DE CADASTRO DE ESTABELECIMENTOS', 4, 'CNPJ', 'Número de inscrição do estabelecimento no CNPJ.', 'C', 14, 'S', NULL, 'O', NULL, '006', NULL),
('0140', '0', 2, '0001', 6, 'TABELA DE CADASTRO DE ESTABELECIMENTOS', 5, 'UF', 'Sigla da unidade da federação do estabelecimento.', 'C', 2, 'S', NULL, 'O', NULL, '006', NULL),
('0140', '0', 2, '0001', 6, 'TABELA DE CADASTRO DE ESTABELECIMENTOS', 6, 'IE', 'Inscrição Estadual do estabelecimento, se contribuinte de ICMS.', 'C', 14, 'N', NULL, 'OC', NULL, '006', NULL),
('0140', '0', 2, '0001', 6, 'TABELA DE CADASTRO DE ESTABELECIMENTOS', 7, 'COD_MUN', 'Código do município do domicílio fiscal do estabelecimento, conforme a tabela IBGE', 'N', 7, 'S', NULL, 'O', NULL, '006', NULL),
('0140', '0', 2, '0001', 6, 'TABELA DE CADASTRO DE ESTABELECIMENTOS', 8, 'IM', 'Inscrição Municipal do estabelecimento, se contribuinte do ISS.', 'C', NULL, 'N', NULL, 'OC', NULL, '006', NULL),
('0140', '0', 2, '0001', 6, 'TABELA DE CADASTRO DE ESTABELECIMENTOS', 9, 'SUFRAMA', 'Inscrição do estabelecimento na Suframa', 'C', 9, 'S', NULL, 'OC', NULL, '006', NULL);
-- 0150 TABELA DE CADASTRO DO PARTICIPANTE
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('0150', '0', 3, '0140', 7, 'TABELA DE CADASTRO DO PARTICIPANTE', 1, 'REG', 'Texto fixo contendo "0150"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('0150', '0', 3, '0140', 7, 'TABELA DE CADASTRO DO PARTICIPANTE', 2, 'COD_PART', 'Código de identificação do participante no arquivo.', 'C', 60, 'N', NULL, 'O', NULL, '006', NULL),
('0150', '0', 3, '0140', 7, 'TABELA DE CADASTRO DO PARTICIPANTE', 3, 'NOME', 'Nome pessoal ou empresarial do participante.', 'C', 100, 'N', NULL, 'O', NULL, '006', NULL),
('0150', '0', 3, '0140', 7, 'TABELA DE CADASTRO DO PARTICIPANTE', 4, 'COD_PAIS', 'Código do país do participante', 'N', 5, 'N', NULL, 'O', NULL, '006', NULL),
('0150', '0', 3, '0140', 7, 'TABELA DE CADASTRO DO PARTICIPANTE', 5, 'CNPJ', 'CNPJ do participante.', 'C', 14, 'S', NULL, 'OC', NULL, '006', NULL),
('0150', '0', 3, '0140', 7, 'TABELA DE CADASTRO DO PARTICIPANTE', 6, 'CPF', 'CPF do participante.', 'N', 11, 'S', NULL, 'OC', NULL, '006', NULL),
('0150', '0', 3, '0140', 7, 'TABELA DE CADASTRO DO PARTICIPANTE', 7, 'IE', 'Inscrição Estadual do participante.', 'C', 14, 'N', NULL, 'OC', NULL, '006', NULL),
('0150', '0', 3, '0140', 7, 'TABELA DE CADASTRO DO PARTICIPANTE', 8, 'COD_MUN', 'Código do município, conforme a tabela IBGE', 'N', 7, 'S', NULL, 'OC', NULL, '006', NULL),
('0150', '0', 3, '0140', 7, 'TABELA DE CADASTRO DO PARTICIPANTE', 9, 'SUFRAMA', 'Número de inscrição do participante na Suframa', 'C', 9, 'S', NULL, 'OC', NULL, '006', NULL),
('0150', '0', 3, '0140', 7, 'TABELA DE CADASTRO DO PARTICIPANTE', 10, 'END', 'Logradouro e endereço do imóvel', 'C', 60, 'N', NULL, 'OC', NULL, '006', NULL),
('0150', '0', 3, '0140', 7, 'TABELA DE CADASTRO DO PARTICIPANTE', 11, 'NUM', 'Número do imóvel', 'C', NULL, 'N', NULL, 'OC', NULL, '006', NULL),
('0150', '0', 3, '0140', 7, 'TABELA DE CADASTRO DO PARTICIPANTE', 12, 'COMPL', 'Dados complementares do endereço', 'C', 60, 'N', NULL, 'OC', NULL, '006', NULL),
('0150', '0', 3, '0140', 7, 'TABELA DE CADASTRO DO PARTICIPANTE', 13, 'BAIRRO', 'Bairro em que o imóvel está situado', 'C', 60, 'N', NULL, 'OC', NULL, '006', NULL);
-- 0190 IDENTIFICAÇÃO DAS UNIDADES DE MEDIDA
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('0190', '0', 3, '0140', 8, 'IDENTIFICAÇÃO DAS UNIDADES DE MEDIDA', 1, 'REG', 'Texto fixo contendo "0190"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('0190', '0', 3, '0140', 8, 'IDENTIFICAÇÃO DAS UNIDADES DE MEDIDA', 2, 'UNID', 'Código da unidade de medida', 'C', 6, 'N', NULL, 'O', NULL, '006', NULL),
('0190', '0', 3, '0140', 8, 'IDENTIFICAÇÃO DAS UNIDADES DE MEDIDA', 3, 'DESCR', 'Descrição da unidade de medida', 'C', NULL, 'N', NULL, 'O', NULL, '006', NULL);
-- 0200 TABELA DE IDENTIFICAÇÃO DO ITEM (PRODUTOS E SERVIÇOS)
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('0200', '0', 3, '0140', 9, 'TABELA DE IDENTIFICAÇÃO DO ITEM (PRODUTOS E SERVIÇOS)', 1, 'REG', 'Texto fixo contendo "0200"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('0200', '0', 3, '0140', 9, 'TABELA DE IDENTIFICAÇÃO DO ITEM (PRODUTOS E SERVIÇOS)', 2, 'COD_ITEM', 'Código do item', 'C', 60, 'N', NULL, 'O', NULL, '006', NULL),
('0200', '0', 3, '0140', 9, 'TABELA DE IDENTIFICAÇÃO DO ITEM (PRODUTOS E SERVIÇOS)', 3, 'DESCR_ITEM', 'Descrição do item', 'C', NULL, 'N', NULL, 'O', NULL, '006', NULL),
('0200', '0', 3, '0140', 9, 'TABELA DE IDENTIFICAÇÃO DO ITEM (PRODUTOS E SERVIÇOS)', 4, 'COD_BARRA', 'Código de barra do produto, se houver', 'C', NULL, 'N', NULL, 'OC', NULL, '006', NULL),
('0200', '0', 3, '0140', 9, 'TABELA DE IDENTIFICAÇÃO DO ITEM (PRODUTOS E SERVIÇOS)', 5, 'COD_ANT_ITEM', 'Código anterior do item em relação à última informação', 'C', 60, 'N', NULL, 'OC', NULL, '006', NULL),
('0200', '0', 3, '0140', 9, 'TABELA DE IDENTIFICAÇÃO DO ITEM (PRODUTOS E SERVIÇOS)', 6, 'UNID_INV', 'Unidade de medida do estoque', 'C', 6, 'N', NULL, 'OC', NULL, '006', NULL),
('0200', '0', 3, '0140', 9, 'TABELA DE IDENTIFICAÇÃO DO ITEM (PRODUTOS E SERVIÇOS)', 7, 'TIPO_ITEM', 'Tipo do item', 'N', 2, 'S', NULL, 'O', NULL, '006', NULL),
('0200', '0', 3, '0140', 9, 'TABELA DE IDENTIFICAÇÃO DO ITEM (PRODUTOS E SERVIÇOS)', 8, 'COD_NCM', 'Código da NCM', 'C', 8, 'N', NULL, 'OC', NULL, '006', NULL),
('0200', '0', 3, '0140', 9, 'TABELA DE IDENTIFICAÇÃO DO ITEM (PRODUTOS E SERVIÇOS)', 9, 'EX_IPI', 'Código EX, conforme a TIPI', 'C', 3, 'N', NULL, 'OC', NULL, '006', NULL),
('0200', '0', 3, '0140', 9, 'TABELA DE IDENTIFICAÇÃO DO ITEM (PRODUTOS E SERVIÇOS)', 10, 'COD_GEN', 'Código do gênero do item (tabela 4.2.1)', 'N', 2, 'S', NULL, 'OC', NULL, '006', NULL),
('0200', '0', 3, '0140', 9, 'TABELA DE IDENTIFICAÇÃO DO ITEM (PRODUTOS E SERVIÇOS)', 11, 'COD_LST', 'Código do serviço conforme a lista da Lei Complementar 116/2003', 'C', 5, 'N', NULL, 'OC', NULL, '006', NULL),
('0200', '0', 3, '0140', 9, 'TABELA DE IDENTIFICAÇÃO DO ITEM (PRODUTOS E SERVIÇOS)', 12, 'ALIQ_ICMS', 'Alíquota de ICMS nas operações internas', 'N', 6, 'N', 2, 'OC', NULL, '006', NULL);
-- 0205 ALTERAÇÃO DO ITEM
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('0205', '0', 4, '0200', 10, 'ALTERAÇÃO DO ITEM', 1, 'REG', 'Texto fixo contendo "0205"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('0205', '0', 4, '0200', 10, 'ALTERAÇÃO DO ITEM', 2, 'DESCR_ANT_ITEM', 'Descrição anterior do item', 'C', NULL, 'N', NULL, 'OC', NULL, '006', NULL),
('0205', '0', 4, '0200', 10, 'ALTERAÇÃO DO ITEM', 3, 'DT_INI', 'Data inicial de utilização da descrição do item', 'N', 8, 'S', NULL, 'O', NULL, '006', NULL),
('0205', '0', 4, '0200', 10, 'ALTERAÇÃO DO ITEM', 4, 'DT_FIM', 'Data final de utilização da descrição do item', 'N', 8, 'S', NULL, 'O', NULL, '006', NULL),
('0205', '0', 4, '0200', 10, 'ALTERAÇÃO DO ITEM', 5, 'COD_ANT_ITEM', 'Código anterior do item com relação à última informação apresentada.', 'C', 60, 'N', NULL, 'OC', NULL, '006', NULL);
-- 0400 TABELA DE NATUREZA DA OPERAÇÃO/PRESTAÇÃO
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('0400', '0', 3, '0140', 11, 'TABELA DE NATUREZA DA OPERAÇÃO/PRESTAÇÃO', 1, 'REG', 'Texto fixo contendo "0400"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('0400', '0', 3, '0140', 11, 'TABELA DE NATUREZA DA OPERAÇÃO/PRESTAÇÃO', 2, 'COD_NAT', 'Código da natureza da operação/prestação', 'C', 10, 'N', NULL, 'O', NULL, '006', NULL),
('0400', '0', 3, '0140', 11, 'TABELA DE NATUREZA DA OPERAÇÃO/PRESTAÇÃO', 3, 'DESCR_NAT', 'Descrição da natureza da operação/prestação', 'C', NULL, 'N', NULL, 'O', NULL, '006', NULL);
-- 0500 PLANO DE CONTAS CONTÁBEIS
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('0500', '0', 2, '0001', 12, 'PLANO DE CONTAS CONTÁBEIS', 1, 'REG', 'Texto fixo contendo "0500"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('0500', '0', 2, '0001', 12, 'PLANO DE CONTAS CONTÁBEIS', 2, 'DT_ALT', 'Data da inclusão/alteração', 'N', 8, 'S', NULL, 'O', NULL, '006', NULL),
('0500', '0', 2, '0001', 12, 'PLANO DE CONTAS CONTÁBEIS', 3, 'COD_NAT_CC', 'Natureza da conta: 01 ativo, 02 passivo, 03 patrimônio líquido, 04 resultado, 05 compensação, 09 outras', 'C', 2, 'S', NULL, 'O', NULL, '006', NULL),
('0500', '0', 2, '0001', 12, 'PLANO DE CONTAS CONTÁBEIS', 4, 'IND_CTA', 'Indicador do tipo de conta: S sintética, A analítica', 'C', 1, 'S', NULL, 'O', NULL, '006', NULL),
('0500', '0', 2, '0001', 12, 'PLANO DE CONTAS CONTÁBEIS', 5, 'NIVEL', 'Nível da conta analítica/grupo de contas', 'N', 5, 'N', NULL, 'O', NULL, '006', NULL),
('0500', '0', 2, '0001', 12, 'PLANO DE CONTAS CONTÁBEIS', 6, 'COD_CTA', 'Código da conta analítica/grupo de contas.', 'C', 255, 'N', NULL, 'O', NULL, '006', NULL),
('0500', '0', 2, '0001', 12, 'PLANO DE CONTAS CONTÁBEIS', 7, 'NOME_CTA', 'Nome da conta analítica/grupo de contas.', 'C', 60, 'N', NULL, 'O', NULL, '006', NULL),
('0500', '0', 2, '0001', 12, 'PLANO DE CONTAS CONTÁBEIS', 8, 'COD_CTA_REF', 'Código da conta correlacionada no Plano de Contas Referenciado, publicado pela RFB.', 'C', 60, 'N', NULL, 'OC', NULL, '006', NULL),
('0500', '0', 2, '0001', 12, 'PLANO DE CONTAS CONTÁBEIS', 9, 'CNPJ_EST', 'CNPJ do estabelecimento, no caso da conta informada no campo COD_CTA ser específica de um estabelecimento.', 'C', 14, 'S', NULL, 'OC', NULL, '006', NULL);
-- 0990 ENCERRAMENTO DO BLOCO 0
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('0990', '0', 1, '0000', 13, 'ENCERRAMENTO DO BLOCO 0', 1, 'REG', 'Texto fixo contendo "0990"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('0990', '0', 1, '0000', 13, 'ENCERRAMENTO DO BLOCO 0', 2, 'QTD_LIN_0', 'Quantidade total de linhas do Bloco 0', 'N', NULL, 'N', NULL, 'O', NULL, '006', NULL);
-- A001 ABERTURA DO BLOCO A
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('A001', 'A', 1, '0000', 14, 'ABERTURA DO BLOCO A', 1, 'REG', 'Texto fixo contendo "A001"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('A001', 'A', 1, '0000', 14, 'ABERTURA DO BLOCO A', 2, 'IND_MOV', 'Indicador de movimento: 0 - Bloco com dados informados; 1 - Bloco sem dados informados', 'C', 1, 'N', NULL, 'O', NULL, '006', NULL);
-- A010 IDENTIFICAÇÃO DO ESTABELECIMENTO
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('A010', 'A', 2, 'A001', 15, 'IDENTIFICAÇÃO DO ESTABELECIMENTO', 1, 'REG', 'Texto fixo contendo "A010"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('A010', 'A', 2, 'A001', 15, 'IDENTIFICAÇÃO DO ESTABELECIMENTO', 2, 'CNPJ', 'Número de inscrição do estabelecimento no CNPJ.', 'C', 14, 'S', NULL, 'O', NULL, '006', NULL);
-- A100 DOCUMENTO - NOTA FISCAL DE SERVIÇO
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('A100', 'A', 3, 'A010', 16, 'DOCUMENTO - NOTA FISCAL DE SERVIÇO', 1, 'REG', 'Texto fixo contendo "A100"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('A100', 'A', 3, 'A010', 16, 'DOCUMENTO - NOTA FISCAL DE SERVIÇO', 2, 'IND_OPER', 'Indicador do tipo de operação: 0 - Serviço Contratado pelo Estabelecimento; 1 - Serviço Prestado pelo Estabelecimento.', 'C', 1, 'S', NULL, 'O', NULL, '006', NULL),
('A100', 'A', 3, 'A010', 16, 'DOCUMENTO - NOTA FISCAL DE SERVIÇO', 3, 'IND_EMIT', 'Indicador do emitente do documento fiscal: 0 - Emissão Própria; 1 - Emissão de Terceiros', 'C', 1, 'S', NULL, 'O', NULL, '006', NULL),
('A100', 'A', 3, 'A010', 16, 'DOCUMENTO - NOTA FISCAL DE SERVIÇO', 4, 'COD_PART', 'Código do participante (campo 02 do Registro 0150): - do emitente do documento, no caso de emissão de terceiros; - do adquirente, no caso de serviços prestados.', 'C', 60, 'N', NULL, 'OC', NULL, '006', NULL),
('A100', 'A', 3, 'A010', 16, 'DOCUMENTO - NOTA FISCAL DE SERVIÇO', 5, 'COD_SIT', 'Código da situação do documento fiscal: 00 – Documento regular 02 – Documento cancelado', 'N', 2, 'S', NULL, 'O', NULL, '006', NULL),
('A100', 'A', 3, 'A010', 16, 'DOCUMENTO - NOTA FISCAL DE SERVIÇO', 6, 'SER', 'Série do documento fiscal', 'C', 20, 'N', NULL, 'OC', NULL, '006', NULL),
('A100', 'A', 3, 'A010', 16, 'DOCUMENTO - NOTA FISCAL DE SERVIÇO', 7, 'SUB', 'Subsérie do documento fiscal', 'C', 20, 'N', NULL, 'OC', NULL, '006', NULL),
('A100', 'A', 3, 'A010', 16, 'DOCUMENTO - NOTA FISCAL DE SERVIÇO', 8, 'NUM_DOC', 'Número do documento fiscal ou documento internacional equivalente', 'C', 60, 'N', NULL, 'O', NULL, '006', NULL),
('A100', 'A', 3, 'A010', 16, 'DOCUMENTO - NOTA FISCAL DE SERVIÇO', 9, 'CHV_NFSE', 'Chave/Código de Verificação da nota fiscal de serviço eletrônica', 'C', 60, 'N', NULL, 'OC', NULL, '006', NULL),
('A100', 'A', 3, 'A010', 16, 'DOCUMENTO - NOTA FISCAL DE SERVIÇO', 10, 'DT_DOC', 'Data da emissão do documento fiscal', 'N', 8, 'S', NULL, 'O', NULL, '006', NULL),
('A100', 'A', 3, 'A010', 16, 'DOCUMENTO - NOTA FISCAL DE SERVIÇO', 11, 'DT_EXE_SERV', 'Data de Execução / Conclusão do Serviço', 'N', 8, 'S', NULL, 'OC', NULL, '006', NULL),
('A100', 'A', 3, 'A010', 16, 'DOCUMENTO - NOTA FISCAL DE SERVIÇO', 12, 'VL_DOC', 'Valor total do documento', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('A100', 'A', 3, 'A010', 16, 'DOCUMENTO - NOTA FISCAL DE SERVIÇO', 13, 'IND_PGTO', 'Indicador do tipo de pagamento: 0- À vista; 1- A prazo; 9- Sem pagamento.', 'C', 1, 'S', NULL, 'O', NULL, '006', NULL),
('A100', 'A', 3, 'A010', 16, 'DOCUMENTO - NOTA FISCAL DE SERVIÇO', 14, 'VL_DESC', 'Valor total do desconto', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('A100', 'A', 3, 'A010', 16, 'DOCUMENTO - NOTA FISCAL DE SERVIÇO', 15, 'VL_BC_PIS', 'Valor da base de cálculo do PIS/PASEP', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('A100', 'A', 3, 'A010', 16, 'DOCUMENTO - NOTA FISCAL DE SERVIÇO', 16, 'VL_PIS', 'Valor total do PIS', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('A100', 'A', 3, 'A010', 16, 'DOCUMENTO - NOTA FISCAL DE SERVIÇO', 17, 'VL_BC_COFINS', 'Valor da base de cálculo da COFINS', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('A100', 'A', 3, 'A010', 16, 'DOCUMENTO - NOTA FISCAL DE SERVIÇO', 18, 'VL_COFINS', 'Valor total da COFINS', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('A100', 'A', 3, 'A010', 16, 'DOCUMENTO - NOTA FISCAL DE SERVIÇO', 19, 'VL_PIS_RET', 'Valor total do PIS retido na fonte', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('A100', 'A', 3, 'A010', 16, 'DOCUMENTO - NOTA FISCAL DE SERVIÇO', 20, 'VL_COFINS_RET', 'Valor total da COFINS retido na fonte', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('A100', 'A', 3, 'A010', 16, 'DOCUMENTO - NOTA FISCAL DE SERVIÇO', 21, 'VL_ISS', 'Valor do ISS', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL);
-- A170 COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('A170', 'A', 4, 'A100', 17, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 1, 'REG', 'Texto fixo contendo "A170"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('A170', 'A', 4, 'A100', 17, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 2, 'NUM_ITEM', 'Número seqüencial do item no documento fiscal', 'N', 4, 'N', NULL, 'O', NULL, '006', NULL),
('A170', 'A', 4, 'A100', 17, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 3, 'COD_ITEM', 'Código do item (campo 02 do Registro 0200)', 'C', 60, 'N', NULL, 'O', NULL, '006', NULL),
('A170', 'A', 4, 'A100', 17, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 4, 'DESCR_COMPL', 'Descrição complementar do item como adotado no documento fiscal', 'C', NULL, 'N', NULL, 'OC', NULL, '006', NULL),
('A170', 'A', 4, 'A100', 17, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 5, 'VL_ITEM', 'Valor total do item (mercadorias ou serviços)', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('A170', 'A', 4, 'A100', 17, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 6, 'VL_DESC', 'Valor do desconto comercial / exclusão da base de cálculo do PIS/PASEP e da COFINS', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('A170', 'A', 4, 'A100', 17, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 7, 'NAT_BC_CRED', 'Código da base de cálculo do crédito, conforme a Tabela indicada no item 4.3.7, caso seja informado código representativo de crédito no Campo 09 (CST_PIS) ou no Campo 13 (CST_COFINS).', 'C', 2, 'S', NULL, 'OC', NULL, '006', NULL),
('A170', 'A', 4, 'A100', 17, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 8, 'IND_ORIG_CRED', 'Indicador da origem do crédito: 0 – Operação no Mercado Interno 1 – Operação de Importação', 'C', 1, 'S', NULL, 'OC', NULL, '006', NULL),
('A170', 'A', 4, 'A100', 17, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 9, 'CST_PIS', 'Código da Situação Tributária referente ao PIS/PASEP – Tabela 4.3.3.', 'N', 2, 'S', NULL, 'O', NULL, '006', NULL),
('A170', 'A', 4, 'A100', 17, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 10, 'VL_BC_PIS', 'Valor da base de cálculo do PIS/PASEP.', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('A170', 'A', 4, 'A100', 17, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 11, 'ALIQ_PIS', 'Alíquota do PIS/PASEP (em percentual)', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('A170', 'A', 4, 'A100', 17, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 12, 'VL_PIS', 'Valor do PIS/PASEP', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('A170', 'A', 4, 'A100', 17, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 13, 'CST_COFINS', 'Código da Situação Tributária referente ao COFINS – Tabela 4.3.4.', 'N', 2, 'S', NULL, 'O', NULL, '006', NULL),
('A170', 'A', 4, 'A100', 17, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 14, 'VL_BC_COFINS', 'Valor da base de cálculo da COFINS', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('A170', 'A', 4, 'A100', 17, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 15, 'ALIQ_COFINS', 'Alíquota do COFINS (em percentual)', 'N', 6, 'N', 2, 'OC', NULL, '006', NULL),
('A170', 'A', 4, 'A100', 17, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 16, 'VL_COFINS', 'Valor da COFINS', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('A170', 'A', 4, 'A100', 17, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 17, 'COD_CTA', 'Código da conta analítica contábil debitada/creditada', 'C', 255, 'N', NULL, 'OC', NULL, '006', NULL),
('A170', 'A', 4, 'A100', 17, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 18, 'COD_CCUS', 'Código do centro de custos', 'C', 255, 'N', NULL, 'OC', NULL, '006', NULL);
-- A990 ENCERRAMENTO DO BLOCO A
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('A990', 'A', 1, '0000', 18, 'ENCERRAMENTO DO BLOCO A', 1, 'REG', 'Texto fixo contendo "A990"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('A990', 'A', 1, '0000', 18, 'ENCERRAMENTO DO BLOCO A', 2, 'QTD_LIN_A', 'Quantidade total de linhas do Bloco A', 'N', NULL, 'N', NULL, 'O', NULL, '006', NULL);
-- C001 ABERTURA DO BLOCO C
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('C001', 'C', 1, '0000', 19, 'ABERTURA DO BLOCO C', 1, 'REG', 'Texto fixo contendo "C001"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('C001', 'C', 1, '0000', 19, 'ABERTURA DO BLOCO C', 2, 'IND_MOV', 'Indicador de movimento: 0 - Bloco com dados informados; 1 - Bloco sem dados informados', 'C', 1, 'S', NULL, 'O', NULL, '006', NULL);
-- C010 IDENTIFICAÇÃO DO ESTABELECIMENTO
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('C010', 'C', 2, 'C001', 20, 'IDENTIFICAÇÃO DO ESTABELECIMENTO', 1, 'REG', 'Texto fixo contendo "C010"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('C010', 'C', 2, 'C001', 20, 'IDENTIFICAÇÃO DO ESTABELECIMENTO', 2, 'CNPJ', 'Número de inscrição do estabelecimento no CNPJ.', 'C', 14, 'S', NULL, 'O', NULL, '006', NULL),
('C010', 'C', 2, 'C001', 20, 'IDENTIFICAÇÃO DO ESTABELECIMENTO', 3, 'IND_ESCRI', 'Indicador da apuração das contribuições e créditos, na escrituração das operações por NF-e e ECF, no período: 1 – Apuração com base nos registros de consolidação das operações por NF-e (C180 e C190)', 'C', 1, 'S', NULL, 'OC', NULL, '006', NULL);
-- C100 DOCUMENTO - NOTA FISCAL (01, 1B, 04, 55 E 65)
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('C100', 'C', 3, 'C010', 21, 'DOCUMENTO - NOTA FISCAL (01, 1B, 04, 55 E 65)', 1, 'REG', 'Texto fixo contendo "C100"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('C100', 'C', 3, 'C010', 21, 'DOCUMENTO - NOTA FISCAL (01, 1B, 04, 55 E 65)', 2, 'IND_OPER', 'Indicador do tipo de operação: 0 entrada, 1 saída', 'C', 1, 'S', NULL, 'O', NULL, '006', NULL),
('C100', 'C', 3, 'C010', 21, 'DOCUMENTO - NOTA FISCAL (01, 1B, 04, 55 E 65)', 3, 'IND_EMIT', 'Indicador do emitente: 0 emissão própria, 1 terceiros', 'C', 1, 'S', NULL, 'O', NULL, '006', NULL),
('C100', 'C', 3, 'C010', 21, 'DOCUMENTO - NOTA FISCAL (01, 1B, 04, 55 E 65)', 4, 'COD_PART', 'Código do participante (0150)', 'C', 60, 'N', NULL, 'OC', NULL, '006', NULL),
('C100', 'C', 3, 'C010', 21, 'DOCUMENTO - NOTA FISCAL (01, 1B, 04, 55 E 65)', 5, 'COD_MOD', 'Código do modelo do documento fiscal (tabela 4.1.1)', 'C', 2, 'S', NULL, 'O', NULL, '006', NULL),
('C100', 'C', 3, 'C010', 21, 'DOCUMENTO - NOTA FISCAL (01, 1B, 04, 55 E 65)', 6, 'COD_SIT', 'Código da situação do documento fiscal (tabela 4.1.2)', 'N', 2, 'S', NULL, 'O', NULL, '006', NULL),
('C100', 'C', 3, 'C010', 21, 'DOCUMENTO - NOTA FISCAL (01, 1B, 04, 55 E 65)', 7, 'SER', 'Série do documento fiscal', 'C', 3, 'N', NULL, 'OC', NULL, '006', NULL),
('C100', 'C', 3, 'C010', 21, 'DOCUMENTO - NOTA FISCAL (01, 1B, 04, 55 E 65)', 8, 'NUM_DOC', 'Número do documento fiscal', 'N', 9, 'N', NULL, 'O', NULL, '006', NULL),
('C100', 'C', 3, 'C010', 21, 'DOCUMENTO - NOTA FISCAL (01, 1B, 04, 55 E 65)', 9, 'CHV_NFE', 'Chave da NF-e ou da NFC-e', 'C', 44, 'S', NULL, 'OC', NULL, '006', NULL),
('C100', 'C', 3, 'C010', 21, 'DOCUMENTO - NOTA FISCAL (01, 1B, 04, 55 E 65)', 10, 'DT_DOC', 'Data da emissão do documento fiscal', 'N', 8, 'S', NULL, 'O', NULL, '006', NULL),
('C100', 'C', 3, 'C010', 21, 'DOCUMENTO - NOTA FISCAL (01, 1B, 04, 55 E 65)', 11, 'DT_E_S', 'Data da entrada ou da saída', 'N', 8, 'S', NULL, 'OC', NULL, '006', NULL),
('C100', 'C', 3, 'C010', 21, 'DOCUMENTO - NOTA FISCAL (01, 1B, 04, 55 E 65)', 12, 'VL_DOC', 'Valor total do documento fiscal', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('C100', 'C', 3, 'C010', 21, 'DOCUMENTO - NOTA FISCAL (01, 1B, 04, 55 E 65)', 13, 'IND_PGTO', 'Indicador do tipo de pagamento: 0 à vista, 1 a prazo, 2 outros', 'C', 1, 'S', NULL, 'O', NULL, '006', NULL),
('C100', 'C', 3, 'C010', 21, 'DOCUMENTO - NOTA FISCAL (01, 1B, 04, 55 E 65)', 14, 'VL_DESC', 'Valor total do desconto', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('C100', 'C', 3, 'C010', 21, 'DOCUMENTO - NOTA FISCAL (01, 1B, 04, 55 E 65)', 15, 'VL_ABAT_NT', 'Abatimento não tributado e não comercial', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('C100', 'C', 3, 'C010', 21, 'DOCUMENTO - NOTA FISCAL (01, 1B, 04, 55 E 65)', 16, 'VL_MERC', 'Valor total das mercadorias e serviços', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('C100', 'C', 3, 'C010', 21, 'DOCUMENTO - NOTA FISCAL (01, 1B, 04, 55 E 65)', 17, 'IND_FRT', 'Indicador do tipo do frete', 'C', 1, 'S', NULL, 'O', NULL, '006', NULL),
('C100', 'C', 3, 'C010', 21, 'DOCUMENTO - NOTA FISCAL (01, 1B, 04, 55 E 65)', 18, 'VL_FRT', 'Valor do frete indicado no documento fiscal', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('C100', 'C', 3, 'C010', 21, 'DOCUMENTO - NOTA FISCAL (01, 1B, 04, 55 E 65)', 19, 'VL_SEG', 'Valor do seguro indicado no documento fiscal', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('C100', 'C', 3, 'C010', 21, 'DOCUMENTO - NOTA FISCAL (01, 1B, 04, 55 E 65)', 20, 'VL_OUT_DA', 'Valor de outras despesas acessórias', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('C100', 'C', 3, 'C010', 21, 'DOCUMENTO - NOTA FISCAL (01, 1B, 04, 55 E 65)', 21, 'VL_BC_ICMS', 'Valor da base de cálculo do ICMS', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('C100', 'C', 3, 'C010', 21, 'DOCUMENTO - NOTA FISCAL (01, 1B, 04, 55 E 65)', 22, 'VL_ICMS', 'Valor do ICMS', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('C100', 'C', 3, 'C010', 21, 'DOCUMENTO - NOTA FISCAL (01, 1B, 04, 55 E 65)', 23, 'VL_BC_ICMS_ST', 'Valor da base de cálculo do ICMS substituição tributária', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('C100', 'C', 3, 'C010', 21, 'DOCUMENTO - NOTA FISCAL (01, 1B, 04, 55 E 65)', 24, 'VL_ICMS_ST', 'Valor do ICMS retido por substituição tributária', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('C100', 'C', 3, 'C010', 21, 'DOCUMENTO - NOTA FISCAL (01, 1B, 04, 55 E 65)', 25, 'VL_IPI', 'Valor total do IPI', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('C100', 'C', 3, 'C010', 21, 'DOCUMENTO - NOTA FISCAL (01, 1B, 04, 55 E 65)', 26, 'VL_PIS', 'Valor total do PIS', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('C100', 'C', 3, 'C010', 21, 'DOCUMENTO - NOTA FISCAL (01, 1B, 04, 55 E 65)', 27, 'VL_COFINS', 'Valor total da COFINS', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('C100', 'C', 3, 'C010', 21, 'DOCUMENTO - NOTA FISCAL (01, 1B, 04, 55 E 65)', 28, 'VL_PIS_ST', 'Valor total do PIS retido por substituição tributária', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('C100', 'C', 3, 'C010', 21, 'DOCUMENTO - NOTA FISCAL (01, 1B, 04, 55 E 65)', 29, 'VL_COFINS_ST', 'Valor total da COFINS retido por substituição tributária', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL);
-- C120 COMPLEMENTO DO DOCUMENTO - OPERAÇÕES DE IMPORTAÇÃO
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('C120', 'C', 4, 'C100', 22, 'COMPLEMENTO DO DOCUMENTO - OPERAÇÕES DE IMPORTAÇÃO', 1, 'REG', 'Texto fixo contendo "C120"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('C120', 'C', 4, 'C100', 22, 'COMPLEMENTO DO DOCUMENTO - OPERAÇÕES DE IMPORTAÇÃO', 2, 'COD_DOC_IMP', 'Documento de importação: 0 – Declaração de Importação; 1 – Declaração Simplificada de Importação; A partir dos fatos geradores ocorridos em 01/2019: Documento de importação: 0 – Declaração de Im', 'C', 1, 'S', NULL, 'O', NULL, '006', NULL),
('C120', 'C', 4, 'C100', 22, 'COMPLEMENTO DO DOCUMENTO - OPERAÇÕES DE IMPORTAÇÃO', 3, 'NUM_DOC_IMP', 'Número do documento de Importação.', 'C', 15, 'N', NULL, 'O', NULL, '006', NULL),
('C120', 'C', 4, 'C100', 22, 'COMPLEMENTO DO DOCUMENTO - OPERAÇÕES DE IMPORTAÇÃO', 4, 'VL_PIS_IMP', 'Valor pago de PIS na importação', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('C120', 'C', 4, 'C100', 22, 'COMPLEMENTO DO DOCUMENTO - OPERAÇÕES DE IMPORTAÇÃO', 5, 'VL_COFINS_IMP', 'Valor pago de COFINS na importação', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('C120', 'C', 4, 'C100', 22, 'COMPLEMENTO DO DOCUMENTO - OPERAÇÕES DE IMPORTAÇÃO', 6, 'NUM_ACDRAW', 'Número do Ato Concessório do regime Drawback', 'C', 20, 'N', NULL, 'OC', NULL, '006', NULL);
-- C170 COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('C170', 'C', 4, 'C100', 23, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 1, 'REG', 'Texto fixo contendo "C170"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('C170', 'C', 4, 'C100', 23, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 2, 'NUM_ITEM', 'Número seqüencial do item no documento fiscal', 'N', 3, 'N', NULL, 'O', NULL, '006', NULL),
('C170', 'C', 4, 'C100', 23, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 3, 'COD_ITEM', 'Código do item (campo 02 do Registro 0200)', 'C', 60, 'N', NULL, 'O', NULL, '006', NULL),
('C170', 'C', 4, 'C100', 23, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 4, 'DESCR_COMPL', 'Descrição complementar do item como adotado no documento fiscal', 'C', NULL, 'N', NULL, 'OC', NULL, '006', NULL),
('C170', 'C', 4, 'C100', 23, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 5, 'QTD', 'Quantidade do item', 'N', NULL, 'N', 5, 'OC', NULL, '006', NULL),
('C170', 'C', 4, 'C100', 23, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 6, 'UNID', 'Unidade do item (Campo 02 do registro 0190)', 'C', 6, 'N', NULL, 'OC', NULL, '006', NULL),
('C170', 'C', 4, 'C100', 23, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 7, 'VL_ITEM', 'Valor total do item (mercadorias ou serviços)', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('C170', 'C', 4, 'C100', 23, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 8, 'VL_DESC', 'Valor do desconto comercial / exclusão da base de cálculo do PIS/PASEP e da COFINS', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('C170', 'C', 4, 'C100', 23, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 9, 'IND_MOV', 'Movimentação física do ITEM/PRODUTO: 0. SIM 1. NÃO', 'C', 1, 'N', NULL, 'OC', NULL, '006', NULL),
('C170', 'C', 4, 'C100', 23, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 10, 'CST_ICMS', 'Código da Situação Tributária referente ao ICMS, conforme a Tabela indicada no item 4.3.1', 'N', 3, 'S', NULL, 'OC', NULL, '006', NULL),
('C170', 'C', 4, 'C100', 23, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 11, 'CFOP', 'Código Fiscal de Operação e Prestação', 'N', 4, 'S', NULL, 'O', NULL, '006', NULL),
('C170', 'C', 4, 'C100', 23, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 12, 'COD_NAT', 'Código da natureza da operação (campo 02 do Registro 0400)', 'C', 10, 'N', NULL, 'OC', NULL, '006', NULL),
('C170', 'C', 4, 'C100', 23, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 13, 'VL_BC_ICMS', 'Valor da base de cálculo do ICMS', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('C170', 'C', 4, 'C100', 23, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 14, 'ALIQ_ICMS', 'Alíquota do ICMS', 'N', 6, 'N', 2, 'OC', NULL, '006', NULL),
('C170', 'C', 4, 'C100', 23, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 15, 'VL_ICMS', 'Valor do ICMS creditado/debitado', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('C170', 'C', 4, 'C100', 23, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 16, 'VL_BC_ICMS_ST', 'Valor da base de cálculo referente à substituição tributária', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('C170', 'C', 4, 'C100', 23, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 17, 'ALIQ_ST', 'Alíquota do ICMS da substituição tributária na unidade da federação de destino', 'N', 6, 'N', 2, 'OC', NULL, '006', NULL),
('C170', 'C', 4, 'C100', 23, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 18, 'VL_ICMS_ST', 'Valor do ICMS referente à substituição tributária', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('C170', 'C', 4, 'C100', 23, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 19, 'IND_APUR', 'Indicador de período de apuração do IPI: 0 - Mensal; 1 Decendial', 'C', 1, 'S', NULL, 'OC', NULL, '006', NULL),
('C170', 'C', 4, 'C100', 23, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 20, 'CST_IPI', 'Código da Situação Tributária referente ao IPI, conforme a Tabela indicada no item 4.3.2.', 'C', 2, 'S', NULL, 'OC', NULL, '006', NULL),
('C170', 'C', 4, 'C100', 23, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 21, 'COD_ENQ', 'Código de enquadramento legal do IPI, conforme tabela indicada no item 4.5.3.', 'C', 3, 'S', NULL, 'OC', NULL, '006', NULL),
('C170', 'C', 4, 'C100', 23, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 22, 'VL_BC_IPI', 'Valor da base de cálculo do IPI', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('C170', 'C', 4, 'C100', 23, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 23, 'ALIQ_IPI', 'Alíquota do IPI', 'N', 6, 'N', 2, 'OC', NULL, '006', NULL),
('C170', 'C', 4, 'C100', 23, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 24, 'VL_IPI', 'Valor do IPI creditado/debitado', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('C170', 'C', 4, 'C100', 23, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 25, 'CST_PIS', 'Código da Situação Tributária referente ao PIS.', 'N', 2, 'S', NULL, 'O', NULL, '006', NULL),
('C170', 'C', 4, 'C100', 23, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 26, 'VL_BC_PIS', 'Valor da base de cálculo do PIS/PASEP', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('C170', 'C', 4, 'C100', 23, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 27, 'ALIQ_PIS', 'Alíquota do PIS (em percentual)', 'N', 8, 'N', 4, 'OC', NULL, '006', NULL),
('C170', 'C', 4, 'C100', 23, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 28, 'QUANT_BC_PIS', 'Quantidade – Base de cálculo PIS/PASEP', 'N', NULL, 'N', 3, 'OC', NULL, '006', NULL),
('C170', 'C', 4, 'C100', 23, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 29, 'ALIQ_PIS_QUANT', 'Alíquota do PIS/PASEP (em reais)', 'N', NULL, 'N', 4, 'OC', NULL, '006', NULL),
('C170', 'C', 4, 'C100', 23, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 30, 'VL_PIS', 'Valor do PIS/PASEP', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('C170', 'C', 4, 'C100', 23, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 31, 'CST_COFINS', 'Código da Situação Tributária referente ao COFINS.', 'N', 2, 'S', NULL, 'O', NULL, '006', NULL),
('C170', 'C', 4, 'C100', 23, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 32, 'VL_BC_COFINS', 'Valor da base de cálculo da COFINS', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('C170', 'C', 4, 'C100', 23, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 33, 'ALIQ_COFINS', 'Alíquota do COFINS (em percentual)', 'N', 8, 'N', 4, 'OC', NULL, '006', NULL),
('C170', 'C', 4, 'C100', 23, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 34, 'QUANT_BC_COFINS', 'Quantidade – Base de cálculo COFINS', 'N', NULL, 'N', 3, 'OC', NULL, '006', NULL),
('C170', 'C', 4, 'C100', 23, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 35, 'ALIQ_COFINS_QUANT', 'Alíquota da COFINS (em reais)', 'N', NULL, 'N', 4, 'OC', NULL, '006', NULL),
('C170', 'C', 4, 'C100', 23, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 36, 'VL_COFINS', 'Valor da COFINS', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('C170', 'C', 4, 'C100', 23, 'COMPLEMENTO DO DOCUMENTO - ITENS DO DOCUMENTO', 37, 'COD_CTA', 'Código da conta analítica contábil debitada/creditada', 'C', 255, 'N', NULL, 'OC', NULL, '006', NULL);
-- C175 REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 65)
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('C175', 'C', 4, 'C100', 24, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 65)', 1, 'REG', 'Texto fixo contendo "C175"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('C175', 'C', 4, 'C100', 24, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 65)', 2, 'CFOP', 'Código fiscal de operação e prestação', 'N', 4, 'S', NULL, 'O', NULL, '006', NULL),
('C175', 'C', 4, 'C100', 24, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 65)', 3, 'VL_OPR', 'Valor da operação na combinação de CFOP, CST e alíquotas, correspondente ao somatório do valor das mercadorias e produtos constantes no documento.', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('C175', 'C', 4, 'C100', 24, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 65)', 4, 'VL_DESC', 'Valor do desconto comercial / exclusão da base de cálculo do PIS/PASEP e da COFINS', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('C175', 'C', 4, 'C100', 24, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 65)', 5, 'CST_PIS', 'Código da Situação Tributária referente ao PIS/PASEP, conforme a Tabela indicada no item 4.3.3.', 'N', 2, 'S', NULL, 'OC', NULL, '006', NULL),
('C175', 'C', 4, 'C100', 24, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 65)', 6, 'VL_BC_PIS', 'Valor da base de cálculo do PIS/PASEP (em valor)', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('C175', 'C', 4, 'C100', 24, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 65)', 7, 'ALIQ_PIS', 'Alíquota do PIS/PASEP (em percentual)', 'N', 8, 'N', 4, 'OC', NULL, '006', NULL),
('C175', 'C', 4, 'C100', 24, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 65)', 8, 'QUANT_BC_PIS', 'Base de cálculo PIS/PASEP (em quantidade)', 'N', NULL, 'N', 3, 'OC', NULL, '006', NULL),
('C175', 'C', 4, 'C100', 24, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 65)', 9, 'ALIQ_PIS_QUANT', 'Alíquota do PIS (em reais)', 'N', NULL, 'N', 4, 'OC', NULL, '006', NULL),
('C175', 'C', 4, 'C100', 24, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 65)', 10, 'VL_PIS', 'Valor do PIS/PASEP', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('C175', 'C', 4, 'C100', 24, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 65)', 11, 'CST_COFINS', 'Código da Situação Tributária referente a Cofins, conforme a Tabela indicada no item 4.3.4.', 'N', 2, 'S', NULL, 'O', NULL, '006', NULL),
('C175', 'C', 4, 'C100', 24, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 65)', 12, 'VL_BC_COFINS', 'Valor da base de cálculo da Cofins', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('C175', 'C', 4, 'C100', 24, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 65)', 13, 'ALIQ_COFINS', 'Alíquota da Cofins (em percentual)', 'N', 8, 'N', 4, 'OC', NULL, '006', NULL),
('C175', 'C', 4, 'C100', 24, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 65)', 14, 'QUANT_BC_COFINS', 'Base de cálculo COFINS (em quantidade)', 'N', NULL, 'N', 3, 'OC', NULL, '006', NULL),
('C175', 'C', 4, 'C100', 24, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 65)', 15, 'ALIQ_COFINS_QUANT', 'Alíquota da COFINS (em reais)', 'N', NULL, 'N', 4, 'OC', NULL, '006', NULL),
('C175', 'C', 4, 'C100', 24, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 65)', 16, 'VL_COFINS', 'Valor da Cofins', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('C175', 'C', 4, 'C100', 24, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 65)', 17, 'COD_CTA', 'Código da conta analítica contábil debitada/creditada', 'C', 255, 'N', NULL, 'OC', NULL, '006', NULL),
('C175', 'C', 4, 'C100', 24, 'REGISTRO ANALÍTICO DO DOCUMENTO (CÓDIGO 65)', 18, 'INFO_COMPL', 'Informação complementar', 'C', NULL, 'N', NULL, 'OC', NULL, '006', NULL);
-- C500 CONTA DE ENERGIA ELÉTRICA, ÁGUA E GÁS (06, 28, 29, 55 E 66) - AQUISIÇÃO COM CRÉDITO
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('C500', 'C', 3, 'C010', 25, 'CONTA DE ENERGIA ELÉTRICA, ÁGUA E GÁS (06, 28, 29, 55 E 66) - AQUISIÇÃO COM CRÉDITO', 1, 'REG', 'Texto fixo contendo "C500"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('C500', 'C', 3, 'C010', 25, 'CONTA DE ENERGIA ELÉTRICA, ÁGUA E GÁS (06, 28, 29, 55 E 66) - AQUISIÇÃO COM CRÉDITO', 2, 'COD_PART', 'Código do participante do fornecedor (campo 02 do Registro 0150).', 'C', 60, 'N', NULL, 'O', NULL, '006', NULL),
('C500', 'C', 3, 'C010', 25, 'CONTA DE ENERGIA ELÉTRICA, ÁGUA E GÁS (06, 28, 29, 55 E 66) - AQUISIÇÃO COM CRÉDITO', 3, 'COD_MOD', 'Código do modelo do documento fiscal, conforme a Tabela 4.1.1', 'C', 2, 'S', NULL, 'O', NULL, '006', NULL),
('C500', 'C', 3, 'C010', 25, 'CONTA DE ENERGIA ELÉTRICA, ÁGUA E GÁS (06, 28, 29, 55 E 66) - AQUISIÇÃO COM CRÉDITO', 4, 'COD_SIT', 'Código da situação do documento fiscal, conforme a Tabela 4.1.2', 'N', 2, 'S', NULL, 'O', NULL, '006', NULL),
('C500', 'C', 3, 'C010', 25, 'CONTA DE ENERGIA ELÉTRICA, ÁGUA E GÁS (06, 28, 29, 55 E 66) - AQUISIÇÃO COM CRÉDITO', 5, 'SER', 'Série do documento fiscal', 'C', 4, 'N', NULL, 'OC', NULL, '006', NULL),
('C500', 'C', 3, 'C010', 25, 'CONTA DE ENERGIA ELÉTRICA, ÁGUA E GÁS (06, 28, 29, 55 E 66) - AQUISIÇÃO COM CRÉDITO', 6, 'SUB', 'Subsérie do documento fiscal', 'N', 3, 'N', NULL, 'OC', NULL, '006', NULL),
('C500', 'C', 3, 'C010', 25, 'CONTA DE ENERGIA ELÉTRICA, ÁGUA E GÁS (06, 28, 29, 55 E 66) - AQUISIÇÃO COM CRÉDITO', 7, 'NUM_DOC', 'Número do documento fiscal', 'N', 9, 'N', NULL, 'O', NULL, '006', NULL),
('C500', 'C', 3, 'C010', 25, 'CONTA DE ENERGIA ELÉTRICA, ÁGUA E GÁS (06, 28, 29, 55 E 66) - AQUISIÇÃO COM CRÉDITO', 8, 'DT_DOC', 'Data da emissão do documento fiscal', 'N', 8, 'S', NULL, 'O', NULL, '006', NULL),
('C500', 'C', 3, 'C010', 25, 'CONTA DE ENERGIA ELÉTRICA, ÁGUA E GÁS (06, 28, 29, 55 E 66) - AQUISIÇÃO COM CRÉDITO', 9, 'DT_ENT', 'Data da entrada', 'N', 8, 'S', NULL, 'OC', NULL, '006', NULL),
('C500', 'C', 3, 'C010', 25, 'CONTA DE ENERGIA ELÉTRICA, ÁGUA E GÁS (06, 28, 29, 55 E 66) - AQUISIÇÃO COM CRÉDITO', 10, 'VL_DOC', 'Valor total do documento fiscal', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('C500', 'C', 3, 'C010', 25, 'CONTA DE ENERGIA ELÉTRICA, ÁGUA E GÁS (06, 28, 29, 55 E 66) - AQUISIÇÃO COM CRÉDITO', 11, 'VL_ICMS', 'Valor acumulado do ICMS', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('C500', 'C', 3, 'C010', 25, 'CONTA DE ENERGIA ELÉTRICA, ÁGUA E GÁS (06, 28, 29, 55 E 66) - AQUISIÇÃO COM CRÉDITO', 12, 'COD_INF', 'Código da informação complementar do documento fiscal (campo 02 do Registro 0450)', 'C', 6, 'N', NULL, 'OC', NULL, '006', NULL),
('C500', 'C', 3, 'C010', 25, 'CONTA DE ENERGIA ELÉTRICA, ÁGUA E GÁS (06, 28, 29, 55 E 66) - AQUISIÇÃO COM CRÉDITO', 13, 'VL_PIS', 'Valor do PIS/PASEP', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('C500', 'C', 3, 'C010', 25, 'CONTA DE ENERGIA ELÉTRICA, ÁGUA E GÁS (06, 28, 29, 55 E 66) - AQUISIÇÃO COM CRÉDITO', 14, 'VL_COFINS', 'Valor da COFINS', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('C500', 'C', 3, 'C010', 25, 'CONTA DE ENERGIA ELÉTRICA, ÁGUA E GÁS (06, 28, 29, 55 E 66) - AQUISIÇÃO COM CRÉDITO', 15, 'CHV_DOCE', 'Chave do Documento Fiscal Eletrônico', 'C', 44, 'S', NULL, 'OC', NULL, '006', NULL);
-- C501 COMPLEMENTO DA OPERAÇÃO (06, 28, 29, 55 E 66) - PIS/PASEP
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('C501', 'C', 4, 'C500', 26, 'COMPLEMENTO DA OPERAÇÃO (06, 28, 29, 55 E 66) - PIS/PASEP', 1, 'REG', 'Texto fixo contendo "C501"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('C501', 'C', 4, 'C500', 26, 'COMPLEMENTO DA OPERAÇÃO (06, 28, 29, 55 E 66) - PIS/PASEP', 2, 'CST_PIS', 'Código da Situação Tributária referente ao PIS/PASEP', 'N', 2, 'S', NULL, 'O', NULL, '006', NULL),
('C501', 'C', 4, 'C500', 26, 'COMPLEMENTO DA OPERAÇÃO (06, 28, 29, 55 E 66) - PIS/PASEP', 3, 'VL_ITEM', 'Valor total dos itens', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('C501', 'C', 4, 'C500', 26, 'COMPLEMENTO DA OPERAÇÃO (06, 28, 29, 55 E 66) - PIS/PASEP', 4, 'NAT_BC_CRED', 'Código da Base de Cálculo do Crédito, conforme a Tabela indicada no item 4.3.7.', 'C', 2, 'S', NULL, 'OC', NULL, '006', NULL),
('C501', 'C', 4, 'C500', 26, 'COMPLEMENTO DA OPERAÇÃO (06, 28, 29, 55 E 66) - PIS/PASEP', 5, 'VL_BC_PIS', 'Valor da base de cálculo do PIS/PASEP', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('C501', 'C', 4, 'C500', 26, 'COMPLEMENTO DA OPERAÇÃO (06, 28, 29, 55 E 66) - PIS/PASEP', 6, 'ALIQ_PIS', 'Alíquota do PIS/PASEP (em percentual)', 'N', 8, 'N', 4, 'O', NULL, '006', NULL),
('C501', 'C', 4, 'C500', 26, 'COMPLEMENTO DA OPERAÇÃO (06, 28, 29, 55 E 66) - PIS/PASEP', 7, 'VL_PIS', 'Valor do PIS/PASEP', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('C501', 'C', 4, 'C500', 26, 'COMPLEMENTO DA OPERAÇÃO (06, 28, 29, 55 E 66) - PIS/PASEP', 8, 'COD_CTA', 'Código da conta analítica contábil debitada/creditada', 'C', 255, 'N', NULL, 'OC', NULL, '006', NULL);
-- C505 COMPLEMENTO DA OPERAÇÃO (06, 28, 29, 55 E 66) - COFINS
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('C505', 'C', 4, 'C500', 27, 'COMPLEMENTO DA OPERAÇÃO (06, 28, 29, 55 E 66) - COFINS', 1, 'REG', 'Texto fixo contendo "C505"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('C505', 'C', 4, 'C500', 27, 'COMPLEMENTO DA OPERAÇÃO (06, 28, 29, 55 E 66) - COFINS', 2, 'CST_COFINS', 'Código da Situação Tributária referente a COFINS', 'N', 2, 'S', NULL, 'O', NULL, '006', NULL),
('C505', 'C', 4, 'C500', 27, 'COMPLEMENTO DA OPERAÇÃO (06, 28, 29, 55 E 66) - COFINS', 3, 'VL_ITEM', 'Valor total dos itens', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('C505', 'C', 4, 'C500', 27, 'COMPLEMENTO DA OPERAÇÃO (06, 28, 29, 55 E 66) - COFINS', 4, 'NAT_BC_CRED', 'Código da Base de Cálculo do Crédito, conforme a Tabela indicada no item 4.3.7', 'C', 2, 'S', NULL, 'OC', NULL, '006', NULL),
('C505', 'C', 4, 'C500', 27, 'COMPLEMENTO DA OPERAÇÃO (06, 28, 29, 55 E 66) - COFINS', 5, 'VL_BC_COFINS', 'Valor da base de cálculo da COFINS', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('C505', 'C', 4, 'C500', 27, 'COMPLEMENTO DA OPERAÇÃO (06, 28, 29, 55 E 66) - COFINS', 6, 'ALIQ_COFINS', 'Alíquota da COFINS (em percentual)', 'N', 8, 'N', 4, 'O', NULL, '006', NULL),
('C505', 'C', 4, 'C500', 27, 'COMPLEMENTO DA OPERAÇÃO (06, 28, 29, 55 E 66) - COFINS', 7, 'VL_COFINS', 'Valor da COFINS', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('C505', 'C', 4, 'C500', 27, 'COMPLEMENTO DA OPERAÇÃO (06, 28, 29, 55 E 66) - COFINS', 8, 'COD_CTA', 'Código da conta analítica contábil debitada/creditada', 'C', 255, 'N', NULL, 'OC', NULL, '006', NULL);
-- C990 ENCERRAMENTO DO BLOCO C
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('C990', 'C', 1, '0000', 28, 'ENCERRAMENTO DO BLOCO C', 1, 'REG', 'Texto fixo contendo "C990"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('C990', 'C', 1, '0000', 28, 'ENCERRAMENTO DO BLOCO C', 2, 'QTD_LIN_C', 'Quantidade total de linhas do Bloco C', 'N', NULL, 'N', NULL, 'O', NULL, '006', NULL);
-- D001 ABERTURA DO BLOCO D
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('D001', 'D', 1, '0000', 29, 'ABERTURA DO BLOCO D', 1, 'REG', 'Texto fixo contendo "D001"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('D001', 'D', 1, '0000', 29, 'ABERTURA DO BLOCO D', 2, 'IND_MOV', 'Indicador de movimento: 0- Bloco com dados informados; 1- Bloco sem dados informados', 'C', 1, 'N', NULL, 'O', NULL, '006', NULL);
-- D010 IDENTIFICAÇÃO DO ESTABELECIMENTO
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('D010', 'D', 2, 'D001', 30, 'IDENTIFICAÇÃO DO ESTABELECIMENTO', 1, 'REG', 'Texto fixo contendo "D010"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('D010', 'D', 2, 'D001', 30, 'IDENTIFICAÇÃO DO ESTABELECIMENTO', 2, 'CNPJ', 'Número de inscrição do estabelecimento no CNPJ.', 'C', 14, 'S', NULL, 'O', NULL, '006', NULL);
-- D100 AQUISIÇÃO DE SERVIÇOS DE TRANSPORTE
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('D100', 'D', 3, 'D010', 31, 'AQUISIÇÃO DE SERVIÇOS DE TRANSPORTE', 1, 'REG', 'Texto fixo contendo "D100"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('D100', 'D', 3, 'D010', 31, 'AQUISIÇÃO DE SERVIÇOS DE TRANSPORTE', 2, 'IND_OPER', 'Indicador do tipo de operação: 0- Aquisição', 'C', 1, 'S', NULL, 'O', NULL, '006', NULL),
('D100', 'D', 3, 'D010', 31, 'AQUISIÇÃO DE SERVIÇOS DE TRANSPORTE', 3, 'IND_EMIT', 'Indicador do emitente do documento fiscal: 0- Emissão Própria; 1- Emissão por Terceiros', 'C', 1, 'S', NULL, 'O', NULL, '006', NULL),
('D100', 'D', 3, 'D010', 31, 'AQUISIÇÃO DE SERVIÇOS DE TRANSPORTE', 4, 'COD_PART', 'Código do participante (campo 02 do Registro 0150).', 'C', 60, 'N', NULL, 'O', NULL, '006', NULL),
('D100', 'D', 3, 'D010', 31, 'AQUISIÇÃO DE SERVIÇOS DE TRANSPORTE', 5, 'COD_MOD', 'Código do modelo do documento fiscal, conforme a Tabela 4.1.1', 'C', 2, 'S', NULL, 'O', NULL, '006', NULL),
('D100', 'D', 3, 'D010', 31, 'AQUISIÇÃO DE SERVIÇOS DE TRANSPORTE', 6, 'COD_SIT', 'Código da situação do documento fiscal, conforme a Tabela 4.1.2', 'N', 2, 'S', NULL, 'O', NULL, '006', NULL),
('D100', 'D', 3, 'D010', 31, 'AQUISIÇÃO DE SERVIÇOS DE TRANSPORTE', 7, 'SER', 'Série do documento fiscal', 'C', 4, 'N', NULL, 'OC', NULL, '006', NULL),
('D100', 'D', 3, 'D010', 31, 'AQUISIÇÃO DE SERVIÇOS DE TRANSPORTE', 8, 'SUB', 'Subsérie do documento fiscal', 'C', 3, 'N', NULL, 'OC', NULL, '006', NULL),
('D100', 'D', 3, 'D010', 31, 'AQUISIÇÃO DE SERVIÇOS DE TRANSPORTE', 9, 'NUM_DOC', 'Número do documento fiscal', 'N', 9, 'N', NULL, 'O', NULL, '006', NULL),
('D100', 'D', 3, 'D010', 31, 'AQUISIÇÃO DE SERVIÇOS DE TRANSPORTE', 10, 'CHV_CTE', 'Chave do Conhecimento de Transporte Eletrônico', 'C', 44, 'S', NULL, 'OC', NULL, '006', NULL),
('D100', 'D', 3, 'D010', 31, 'AQUISIÇÃO DE SERVIÇOS DE TRANSPORTE', 11, 'DT_DOC', 'Data de referência/emissão dos documentos fiscais', 'N', 8, 'S', NULL, 'O', NULL, '006', NULL),
('D100', 'D', 3, 'D010', 31, 'AQUISIÇÃO DE SERVIÇOS DE TRANSPORTE', 12, 'DT_A_P', 'Data da aquisição ou da prestação do serviço', 'N', 8, 'S', NULL, 'OC', NULL, '006', NULL),
('D100', 'D', 3, 'D010', 31, 'AQUISIÇÃO DE SERVIÇOS DE TRANSPORTE', 13, 'TP_CTE', 'Tipo de Conhecimento de Transporte Eletrônico conforme definido no Manual de Integração do CT-e', 'N', 1, 'S', NULL, 'OC', NULL, '006', NULL),
('D100', 'D', 3, 'D010', 31, 'AQUISIÇÃO DE SERVIÇOS DE TRANSPORTE', 14, 'CHV_CTE_REF', 'Chave do CT-e de referência cujos valores foram complementados (opção “1” do campo anterior) ou cujo débito foi anulado (opção “2” do campo anterior).', 'C', 44, 'S', NULL, 'OC', NULL, '006', NULL),
('D100', 'D', 3, 'D010', 31, 'AQUISIÇÃO DE SERVIÇOS DE TRANSPORTE', 15, 'VL_DOC', 'Valor total do documento fiscal', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('D100', 'D', 3, 'D010', 31, 'AQUISIÇÃO DE SERVIÇOS DE TRANSPORTE', 16, 'VL_DESC', 'Valor total do desconto', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('D100', 'D', 3, 'D010', 31, 'AQUISIÇÃO DE SERVIÇOS DE TRANSPORTE', 17, 'IND_FRT', 'Indicador do tipo do frete: 0- Por conta de terceiros; 1- Por conta do emitente; 2- Por conta do destinatário; 9- Sem cobrança de frete. Obs.: A partir de 01/07/2012 passará a ser: Indicador do tipo', 'C', 1, 'S', NULL, 'O', NULL, '006', NULL),
('D100', 'D', 3, 'D010', 31, 'AQUISIÇÃO DE SERVIÇOS DE TRANSPORTE', 18, 'VL_SERV', 'Valor total da prestação de serviço', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('D100', 'D', 3, 'D010', 31, 'AQUISIÇÃO DE SERVIÇOS DE TRANSPORTE', 19, 'VL_BC_ICMS', 'Valor da base de cálculo do ICMS', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('D100', 'D', 3, 'D010', 31, 'AQUISIÇÃO DE SERVIÇOS DE TRANSPORTE', 20, 'VL_ICMS', 'Valor do ICMS', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('D100', 'D', 3, 'D010', 31, 'AQUISIÇÃO DE SERVIÇOS DE TRANSPORTE', 21, 'VL_NT', 'Valor não-tributado do ICMS', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('D100', 'D', 3, 'D010', 31, 'AQUISIÇÃO DE SERVIÇOS DE TRANSPORTE', 22, 'COD_INF', 'Código da informação complementar do documento fiscal (campo 02 do Registro 0450)', 'C', 6, 'N', NULL, 'OC', NULL, '006', NULL),
('D100', 'D', 3, 'D010', 31, 'AQUISIÇÃO DE SERVIÇOS DE TRANSPORTE', 23, 'COD_CTA', 'Código da conta analítica contábil debitada/creditada', 'C', 255, 'N', NULL, 'OC', NULL, '006', NULL);
-- D101 COMPLEMENTO DO DOCUMENTO DE TRANSPORTE - PIS/PASEP
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('D101', 'D', 4, 'D100', 32, 'COMPLEMENTO DO DOCUMENTO DE TRANSPORTE - PIS/PASEP', 1, 'REG', 'Texto fixo contendo "D101"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('D101', 'D', 4, 'D100', 32, 'COMPLEMENTO DO DOCUMENTO DE TRANSPORTE - PIS/PASEP', 2, 'IND_NAT_FRT', 'Indicador da Natureza do Frete Contratado, referente a: 0 – Operações de vendas, com ônus suportado pelo estabelecimento vendedor; 1 – Operações de vendas, com ônus suportado pelo adquirente; 2 – Ope', 'C', 1, 'S', NULL, 'O', NULL, '006', NULL),
('D101', 'D', 4, 'D100', 32, 'COMPLEMENTO DO DOCUMENTO DE TRANSPORTE - PIS/PASEP', 3, 'VL_ITEM', 'Valor total dos itens', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('D101', 'D', 4, 'D100', 32, 'COMPLEMENTO DO DOCUMENTO DE TRANSPORTE - PIS/PASEP', 4, 'CST_PIS', 'Código da Situação Tributária referente ao PIS/PASEP', 'N', 2, 'S', NULL, 'O', NULL, '006', NULL),
('D101', 'D', 4, 'D100', 32, 'COMPLEMENTO DO DOCUMENTO DE TRANSPORTE - PIS/PASEP', 5, 'NAT_BC_CRED', 'Código da Base de Cálculo do Crédito, conforme a Tabela indicada no item 4.3.7.', 'C', 2, 'S', NULL, 'OC', NULL, '006', NULL),
('D101', 'D', 4, 'D100', 32, 'COMPLEMENTO DO DOCUMENTO DE TRANSPORTE - PIS/PASEP', 6, 'VL_BC_PIS', 'Valor da base de cálculo do PIS/PASEP', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('D101', 'D', 4, 'D100', 32, 'COMPLEMENTO DO DOCUMENTO DE TRANSPORTE - PIS/PASEP', 7, 'ALIQ_PIS', 'Alíquota do PIS/PASEP (em percentual)', 'N', 8, 'N', 4, 'OC', NULL, '006', NULL),
('D101', 'D', 4, 'D100', 32, 'COMPLEMENTO DO DOCUMENTO DE TRANSPORTE - PIS/PASEP', 8, 'VL_PIS', 'Valor do PIS/PASEP', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('D101', 'D', 4, 'D100', 32, 'COMPLEMENTO DO DOCUMENTO DE TRANSPORTE - PIS/PASEP', 9, 'COD_CTA', 'Código da conta analítica contábil debitada/creditada', 'C', 255, 'N', NULL, 'OC', NULL, '006', NULL);
-- D105 COMPLEMENTO DO DOCUMENTO DE TRANSPORTE - COFINS
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('D105', 'D', 4, 'D100', 33, 'COMPLEMENTO DO DOCUMENTO DE TRANSPORTE - COFINS', 1, 'REG', 'Texto fixo contendo "D105"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('D105', 'D', 4, 'D100', 33, 'COMPLEMENTO DO DOCUMENTO DE TRANSPORTE - COFINS', 2, 'IND_NAT_FRT', 'Indicador da Natureza do Frete Contratado, referente a: 0 – Operações de vendas, com ônus suportado pelo estabelecimento vendedor; 1 – Operações de vendas, com ônus suportado pelo adquirente; 2 – Ope', 'C', 1, 'S', NULL, 'O', NULL, '006', NULL),
('D105', 'D', 4, 'D100', 33, 'COMPLEMENTO DO DOCUMENTO DE TRANSPORTE - COFINS', 3, 'VL_ITEM', 'Valor total dos itens', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('D105', 'D', 4, 'D100', 33, 'COMPLEMENTO DO DOCUMENTO DE TRANSPORTE - COFINS', 4, 'CST_COFINS', 'Código da Situação Tributária referente a COFINS', 'N', 2, 'S', NULL, 'O', NULL, '006', NULL),
('D105', 'D', 4, 'D100', 33, 'COMPLEMENTO DO DOCUMENTO DE TRANSPORTE - COFINS', 5, 'NAT_BC_CRED', 'Código da base de Cálculo do Crédito, conforme a Tabela indicada no item 4.3.7', 'C', 2, 'S', NULL, 'OC', NULL, '006', NULL),
('D105', 'D', 4, 'D100', 33, 'COMPLEMENTO DO DOCUMENTO DE TRANSPORTE - COFINS', 6, 'VL_BC_COFINS', 'Valor da base de cálculo da COFINS', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('D105', 'D', 4, 'D100', 33, 'COMPLEMENTO DO DOCUMENTO DE TRANSPORTE - COFINS', 7, 'ALIQ_COFINS', 'Alíquota da COFINS (em percentual)', 'N', 8, 'N', 4, 'OC', NULL, '006', NULL),
('D105', 'D', 4, 'D100', 33, 'COMPLEMENTO DO DOCUMENTO DE TRANSPORTE - COFINS', 8, 'VL_COFINS', 'Valor da COFINS', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('D105', 'D', 4, 'D100', 33, 'COMPLEMENTO DO DOCUMENTO DE TRANSPORTE - COFINS', 9, 'COD_CTA', 'Código da conta analítica contábil debitada/creditada', 'C', 255, 'N', NULL, 'OC', NULL, '006', NULL);
-- D500 NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO E TELECOMUNICAÇÃO (21 E 22) - AQUISIÇÃO COM CRÉDITO
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('D500', 'D', 3, 'D010', 34, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO E TELECOMUNICAÇÃO (21 E 22) - AQUISIÇÃO COM CRÉDITO', 1, 'REG', 'Texto fixo contendo "D500"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('D500', 'D', 3, 'D010', 34, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO E TELECOMUNICAÇÃO (21 E 22) - AQUISIÇÃO COM CRÉDITO', 2, 'IND_OPER', 'Indicador do tipo de operação: 0- Aquisição', 'C', 1, 'S', NULL, 'O', NULL, '006', NULL),
('D500', 'D', 3, 'D010', 34, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO E TELECOMUNICAÇÃO (21 E 22) - AQUISIÇÃO COM CRÉDITO', 3, 'IND_EMIT', 'Indicador do emitente do documento fiscal: 0- Emissão própria; 1- Terceiros', 'C', 1, 'S', NULL, 'O', NULL, '006', NULL),
('D500', 'D', 3, 'D010', 34, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO E TELECOMUNICAÇÃO (21 E 22) - AQUISIÇÃO COM CRÉDITO', 4, 'COD_PART', 'Código do participante prestador do serviço (campo 02 do Registro 0150).', 'C', 60, 'N', NULL, 'O', NULL, '006', NULL),
('D500', 'D', 3, 'D010', 34, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO E TELECOMUNICAÇÃO (21 E 22) - AQUISIÇÃO COM CRÉDITO', 5, 'COD_MOD', 'Código do modelo do documento fiscal, conforme a Tabela 4.1.1.', 'C', 2, 'S', NULL, 'O', NULL, '006', NULL),
('D500', 'D', 3, 'D010', 34, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO E TELECOMUNICAÇÃO (21 E 22) - AQUISIÇÃO COM CRÉDITO', 6, 'COD_SIT', 'Código da situação do documento fiscal, conforme a Tabela 4.1.2.', 'N', 2, 'S', NULL, 'O', NULL, '006', NULL),
('D500', 'D', 3, 'D010', 34, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO E TELECOMUNICAÇÃO (21 E 22) - AQUISIÇÃO COM CRÉDITO', 7, 'SER', 'Série do documento fiscal', 'C', 4, 'N', NULL, 'OC', NULL, '006', NULL),
('D500', 'D', 3, 'D010', 34, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO E TELECOMUNICAÇÃO (21 E 22) - AQUISIÇÃO COM CRÉDITO', 8, 'SUB', 'Subsérie do documento fiscal', 'N', 3, 'N', NULL, 'OC', NULL, '006', NULL),
('D500', 'D', 3, 'D010', 34, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO E TELECOMUNICAÇÃO (21 E 22) - AQUISIÇÃO COM CRÉDITO', 9, 'NUM_DOC', 'Número do documento fiscal', 'N', 9, 'N', NULL, 'O', NULL, '006', NULL),
('D500', 'D', 3, 'D010', 34, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO E TELECOMUNICAÇÃO (21 E 22) - AQUISIÇÃO COM CRÉDITO', 10, 'DT_DOC', 'Data da emissão do documento fiscal', 'N', 8, 'S', NULL, 'O', NULL, '006', NULL),
('D500', 'D', 3, 'D010', 34, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO E TELECOMUNICAÇÃO (21 E 22) - AQUISIÇÃO COM CRÉDITO', 11, 'DT_A_P', 'Data da entrada (aquisição)', 'N', 8, 'S', NULL, 'O', NULL, '006', NULL),
('D500', 'D', 3, 'D010', 34, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO E TELECOMUNICAÇÃO (21 E 22) - AQUISIÇÃO COM CRÉDITO', 12, 'VL_DOC', 'Valor total do documento fiscal', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('D500', 'D', 3, 'D010', 34, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO E TELECOMUNICAÇÃO (21 E 22) - AQUISIÇÃO COM CRÉDITO', 13, 'VL_DESC', 'Valor total do desconto', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('D500', 'D', 3, 'D010', 34, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO E TELECOMUNICAÇÃO (21 E 22) - AQUISIÇÃO COM CRÉDITO', 14, 'VL_SERV', 'Valor da prestação de serviços', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('D500', 'D', 3, 'D010', 34, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO E TELECOMUNICAÇÃO (21 E 22) - AQUISIÇÃO COM CRÉDITO', 15, 'VL_SERV_NT', 'Valor total dos serviços não-tributados pelo ICMS', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('D500', 'D', 3, 'D010', 34, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO E TELECOMUNICAÇÃO (21 E 22) - AQUISIÇÃO COM CRÉDITO', 16, 'VL_TERC', 'Valores cobrados em nome de terceiros', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('D500', 'D', 3, 'D010', 34, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO E TELECOMUNICAÇÃO (21 E 22) - AQUISIÇÃO COM CRÉDITO', 17, 'VL_DA', 'Valor de outras despesas indicadas no documento fiscal', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('D500', 'D', 3, 'D010', 34, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO E TELECOMUNICAÇÃO (21 E 22) - AQUISIÇÃO COM CRÉDITO', 18, 'VL_BC_ICMS', 'Valor da base de cálculo do ICMS', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('D500', 'D', 3, 'D010', 34, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO E TELECOMUNICAÇÃO (21 E 22) - AQUISIÇÃO COM CRÉDITO', 19, 'VL_ICMS', 'Valor do ICMS', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('D500', 'D', 3, 'D010', 34, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO E TELECOMUNICAÇÃO (21 E 22) - AQUISIÇÃO COM CRÉDITO', 20, 'COD_INF', 'Código da informação complementar (campo 02 do Registro 0450)', 'C', 6, 'N', NULL, 'OC', NULL, '006', NULL),
('D500', 'D', 3, 'D010', 34, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO E TELECOMUNICAÇÃO (21 E 22) - AQUISIÇÃO COM CRÉDITO', 21, 'VL_PIS', 'Valor do PIS/PASEP', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('D500', 'D', 3, 'D010', 34, 'NOTA FISCAL DE SERVIÇO DE COMUNICAÇÃO E TELECOMUNICAÇÃO (21 E 22) - AQUISIÇÃO COM CRÉDITO', 22, 'VL_COFINS', 'Valor da COFINS', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL);
-- D501 COMPLEMENTO DA OPERAÇÃO (21 E 22) - PIS/PASEP
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('D501', 'D', 4, 'D500', 35, 'COMPLEMENTO DA OPERAÇÃO (21 E 22) - PIS/PASEP', 1, 'REG', 'Texto fixo contendo "D501"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('D501', 'D', 4, 'D500', 35, 'COMPLEMENTO DA OPERAÇÃO (21 E 22) - PIS/PASEP', 2, 'CST_PIS', 'Código da Situação Tributária referente ao PIS/PASEP', 'N', 2, 'S', NULL, 'O', NULL, '006', NULL),
('D501', 'D', 4, 'D500', 35, 'COMPLEMENTO DA OPERAÇÃO (21 E 22) - PIS/PASEP', 3, 'VL_ITEM', 'Valor Total dos Itens (Serviços)', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('D501', 'D', 4, 'D500', 35, 'COMPLEMENTO DA OPERAÇÃO (21 E 22) - PIS/PASEP', 4, 'NAT_BC_CRED', 'Código da Base de Cálculo do Crédito, conforme a Tabela indicada no item 4.3.7.', 'C', 2, 'S', NULL, 'OC', NULL, '006', NULL),
('D501', 'D', 4, 'D500', 35, 'COMPLEMENTO DA OPERAÇÃO (21 E 22) - PIS/PASEP', 5, 'VL_BC_PIS', 'Valor da base de cálculo do PIS/PASEP', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('D501', 'D', 4, 'D500', 35, 'COMPLEMENTO DA OPERAÇÃO (21 E 22) - PIS/PASEP', 6, 'ALIQ_PIS', 'Alíquota do PIS/PASEP (em percentual)', 'N', 8, 'N', 4, 'OC', NULL, '006', NULL),
('D501', 'D', 4, 'D500', 35, 'COMPLEMENTO DA OPERAÇÃO (21 E 22) - PIS/PASEP', 7, 'VL_PIS', 'Valor do PIS/PASEP', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('D501', 'D', 4, 'D500', 35, 'COMPLEMENTO DA OPERAÇÃO (21 E 22) - PIS/PASEP', 8, 'COD_CTA', 'Código da conta analítica contábil debitada/creditada', 'C', 255, 'N', NULL, 'OC', NULL, '006', NULL);
-- D505 COMPLEMENTO DA OPERAÇÃO (21 E 22) - COFINS
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('D505', 'D', 4, 'D500', 36, 'COMPLEMENTO DA OPERAÇÃO (21 E 22) - COFINS', 1, 'REG', 'Texto fixo contendo "D505"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('D505', 'D', 4, 'D500', 36, 'COMPLEMENTO DA OPERAÇÃO (21 E 22) - COFINS', 2, 'CST_COFINS', 'Código da Situação Tributária referente a COFINS', 'N', 2, 'S', NULL, 'O', NULL, '006', NULL),
('D505', 'D', 4, 'D500', 36, 'COMPLEMENTO DA OPERAÇÃO (21 E 22) - COFINS', 3, 'VL_ITEM', 'Valor Total dos Itens', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('D505', 'D', 4, 'D500', 36, 'COMPLEMENTO DA OPERAÇÃO (21 E 22) - COFINS', 4, 'NAT_BC_CRED', 'Código da Base de Cálculo do Crédito, conforme a Tabela indicada no item 4.3.7.', 'C', 2, 'S', NULL, 'OC', NULL, '006', NULL),
('D505', 'D', 4, 'D500', 36, 'COMPLEMENTO DA OPERAÇÃO (21 E 22) - COFINS', 5, 'VL_BC_COFINS', 'Valor da base de cálculo da COFINS', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('D505', 'D', 4, 'D500', 36, 'COMPLEMENTO DA OPERAÇÃO (21 E 22) - COFINS', 6, 'ALIQ_COFINS', 'Alíquota da COFINS (em percentual)', 'N', 8, 'N', 4, 'OC', NULL, '006', NULL),
('D505', 'D', 4, 'D500', 36, 'COMPLEMENTO DA OPERAÇÃO (21 E 22) - COFINS', 7, 'VL_COFINS', 'Valor da COFINS', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('D505', 'D', 4, 'D500', 36, 'COMPLEMENTO DA OPERAÇÃO (21 E 22) - COFINS', 8, 'COD_CTA', 'Código da conta analítica contábil debitada/creditada', 'C', 255, 'N', NULL, 'OC', NULL, '006', NULL);
-- D990 ENCERRAMENTO DO BLOCO D
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('D990', 'D', 1, '0000', 37, 'ENCERRAMENTO DO BLOCO D', 1, 'REG', 'Texto fixo contendo "D990"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('D990', 'D', 1, '0000', 37, 'ENCERRAMENTO DO BLOCO D', 2, 'QTD_LIN_D', 'Quantidade total de linhas do Bloco D', 'N', NULL, 'N', NULL, 'O', NULL, '006', NULL);
-- F001 ABERTURA DO BLOCO F
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('F001', 'F', 1, '0000', 38, 'ABERTURA DO BLOCO F', 1, 'REG', 'Texto fixo contendo "F001"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('F001', 'F', 1, '0000', 38, 'ABERTURA DO BLOCO F', 2, 'IND_MOV', 'Indicador de movimento: 0- Bloco com dados informados; 1- Bloco sem dados informados', 'C', 1, 'N', NULL, 'O', NULL, '006', NULL);
-- F010 IDENTIFICAÇÃO DO ESTABELECIMENTO
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('F010', 'F', 2, 'F001', 39, 'IDENTIFICAÇÃO DO ESTABELECIMENTO', 1, 'REG', 'Texto fixo contendo "F010"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('F010', 'F', 2, 'F001', 39, 'IDENTIFICAÇÃO DO ESTABELECIMENTO', 2, 'CNPJ', 'Número de inscrição do estabelecimento no CNPJ', 'C', 14, 'S', NULL, 'O', NULL, '006', NULL);
-- F100 DEMAIS DOCUMENTOS E OPERAÇÕES GERADORAS DE CONTRIBUIÇÃO E CRÉDITOS
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('F100', 'F', 3, 'F010', 40, 'DEMAIS DOCUMENTOS E OPERAÇÕES GERADORAS DE CONTRIBUIÇÃO E CRÉDITOS', 1, 'REG', 'Texto fixo contendo "F100"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('F100', 'F', 3, 'F010', 40, 'DEMAIS DOCUMENTOS E OPERAÇÕES GERADORAS DE CONTRIBUIÇÃO E CRÉDITOS', 2, 'IND_OPER', 'Indicador do tipo da operação: 0 crédito (CST 50 a 66), 1 receita tributada (CST 01, 02, 03 ou 05), 2 receita não tributada (CST 04, 06, 07, 08, 09, 49 ou 99)', 'C', 1, 'S', NULL, 'O', NULL, '006', NULL),
('F100', 'F', 3, 'F010', 40, 'DEMAIS DOCUMENTOS E OPERAÇÕES GERADORAS DE CONTRIBUIÇÃO E CRÉDITOS', 3, 'COD_PART', 'Código do participante (0150)', 'C', 60, 'N', NULL, 'OC', NULL, '006', NULL),
('F100', 'F', 3, 'F010', 40, 'DEMAIS DOCUMENTOS E OPERAÇÕES GERADORAS DE CONTRIBUIÇÃO E CRÉDITOS', 4, 'COD_ITEM', 'Código do item (0200)', 'C', 60, 'N', NULL, 'OC', NULL, '006', NULL),
('F100', 'F', 3, 'F010', 40, 'DEMAIS DOCUMENTOS E OPERAÇÕES GERADORAS DE CONTRIBUIÇÃO E CRÉDITOS', 5, 'DT_OPER', 'Data da operação', 'N', 8, 'S', NULL, 'O', NULL, '006', NULL),
('F100', 'F', 3, 'F010', 40, 'DEMAIS DOCUMENTOS E OPERAÇÕES GERADORAS DE CONTRIBUIÇÃO E CRÉDITOS', 6, 'VL_OPER', 'Valor da operação/item', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('F100', 'F', 3, 'F010', 40, 'DEMAIS DOCUMENTOS E OPERAÇÕES GERADORAS DE CONTRIBUIÇÃO E CRÉDITOS', 7, 'CST_PIS', 'Código da situação tributária referente ao PIS/PASEP', 'N', 2, 'S', NULL, 'O', NULL, '006', NULL),
('F100', 'F', 3, 'F010', 40, 'DEMAIS DOCUMENTOS E OPERAÇÕES GERADORAS DE CONTRIBUIÇÃO E CRÉDITOS', 8, 'VL_BC_PIS', 'Base de cálculo do PIS/PASEP', 'N', NULL, 'N', 4, 'OC', NULL, '006', NULL),
('F100', 'F', 3, 'F010', 40, 'DEMAIS DOCUMENTOS E OPERAÇÕES GERADORAS DE CONTRIBUIÇÃO E CRÉDITOS', 9, 'ALIQ_PIS', 'Alíquota do PIS/PASEP', 'N', 8, 'N', 4, 'OC', NULL, '006', NULL),
('F100', 'F', 3, 'F010', 40, 'DEMAIS DOCUMENTOS E OPERAÇÕES GERADORAS DE CONTRIBUIÇÃO E CRÉDITOS', 10, 'VL_PIS', 'Valor do PIS/PASEP', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('F100', 'F', 3, 'F010', 40, 'DEMAIS DOCUMENTOS E OPERAÇÕES GERADORAS DE CONTRIBUIÇÃO E CRÉDITOS', 11, 'CST_COFINS', 'Código da situação tributária referente a COFINS', 'N', 2, 'S', NULL, 'O', NULL, '006', NULL),
('F100', 'F', 3, 'F010', 40, 'DEMAIS DOCUMENTOS E OPERAÇÕES GERADORAS DE CONTRIBUIÇÃO E CRÉDITOS', 12, 'VL_BC_COFINS', 'Base de cálculo da COFINS', 'N', NULL, 'N', 4, 'OC', NULL, '006', NULL),
('F100', 'F', 3, 'F010', 40, 'DEMAIS DOCUMENTOS E OPERAÇÕES GERADORAS DE CONTRIBUIÇÃO E CRÉDITOS', 13, 'ALIQ_COFINS', 'Alíquota da COFINS', 'N', 8, 'N', 4, 'OC', NULL, '006', NULL),
('F100', 'F', 3, 'F010', 40, 'DEMAIS DOCUMENTOS E OPERAÇÕES GERADORAS DE CONTRIBUIÇÃO E CRÉDITOS', 14, 'VL_COFINS', 'Valor da COFINS', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('F100', 'F', 3, 'F010', 40, 'DEMAIS DOCUMENTOS E OPERAÇÕES GERADORAS DE CONTRIBUIÇÃO E CRÉDITOS', 15, 'NAT_BC_CRED', 'Código da base de cálculo dos créditos (tabela 4.3.7), nas operações com crédito', 'C', 2, 'S', NULL, 'OC', NULL, '006', NULL),
('F100', 'F', 3, 'F010', 40, 'DEMAIS DOCUMENTOS E OPERAÇÕES GERADORAS DE CONTRIBUIÇÃO E CRÉDITOS', 16, 'IND_ORIG_CRED', 'Indicador da origem do crédito: 0 mercado interno, 1 importação', 'C', 1, 'S', NULL, 'OC', NULL, '006', NULL),
('F100', 'F', 3, 'F010', 40, 'DEMAIS DOCUMENTOS E OPERAÇÕES GERADORAS DE CONTRIBUIÇÃO E CRÉDITOS', 17, 'COD_CTA', 'Código da conta analítica contábil debitada/creditada', 'C', 255, 'N', NULL, 'OC', NULL, '006', NULL),
('F100', 'F', 3, 'F010', 40, 'DEMAIS DOCUMENTOS E OPERAÇÕES GERADORAS DE CONTRIBUIÇÃO E CRÉDITOS', 18, 'COD_CCUS', 'Código do centro de custos', 'C', 255, 'N', NULL, 'OC', NULL, '006', NULL),
('F100', 'F', 3, 'F010', 40, 'DEMAIS DOCUMENTOS E OPERAÇÕES GERADORAS DE CONTRIBUIÇÃO E CRÉDITOS', 19, 'DESC_DOC_OPER', 'Descrição do documento/operação', 'C', NULL, 'N', NULL, 'OC', NULL, '006', NULL);
-- F120 BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE A DEPRECIAÇÃO E A AMORTIZAÇÃO
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('F120', 'F', 3, 'F010', 41, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE A DEPRECIAÇÃO E A AMORTIZAÇÃO', 1, 'REG', 'Texto fixo contendo "F120"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('F120', 'F', 3, 'F010', 41, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE A DEPRECIAÇÃO E A AMORTIZAÇÃO', 2, 'NAT_BC_CRED', 'Código da base de cálculo do crédito: 09 encargos de depreciação, 11 encargos de amortização', 'C', 2, 'S', NULL, 'O', NULL, '006', NULL),
('F120', 'F', 3, 'F010', 41, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE A DEPRECIAÇÃO E A AMORTIZAÇÃO', 3, 'IDENT_BEM_IMOB', 'Identificação dos bens: 01 edificações próprias, 02 edificações de terceiros, 03 instalações, 04 máquinas, 05 equipamentos, 06 veículos, 99 outros', 'N', 2, 'S', NULL, 'O', NULL, '006', NULL),
('F120', 'F', 3, 'F010', 41, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE A DEPRECIAÇÃO E A AMORTIZAÇÃO', 4, 'IND_ORIG_CRED', 'Indicador da origem do bem: 0 mercado interno, 1 importação', 'C', 1, 'S', NULL, 'OC', NULL, '006', NULL),
('F120', 'F', 3, 'F010', 41, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE A DEPRECIAÇÃO E A AMORTIZAÇÃO', 5, 'IND_UTIL_BEM_IMOB', 'Indicador da utilização do bem: 1 produção de bens para venda, 2 prestação de serviços, 3 locação a terceiros, 9 outros', 'N', 1, 'S', NULL, 'O', NULL, '006', NULL),
('F120', 'F', 3, 'F010', 41, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE A DEPRECIAÇÃO E A AMORTIZAÇÃO', 6, 'VL_OPER_DEP', 'Valor do encargo de depreciação/amortização incorrido no período', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('F120', 'F', 3, 'F010', 41, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE A DEPRECIAÇÃO E A AMORTIZAÇÃO', 7, 'PARC_OPER_NAO_BC_CRED', 'Parcela do encargo a excluir da base de cálculo do crédito', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('F120', 'F', 3, 'F010', 41, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE A DEPRECIAÇÃO E A AMORTIZAÇÃO', 8, 'CST_PIS', 'Código da situação tributária referente ao PIS/PASEP', 'N', 2, 'S', NULL, 'O', NULL, '006', NULL),
('F120', 'F', 3, 'F010', 41, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE A DEPRECIAÇÃO E A AMORTIZAÇÃO', 9, 'VL_BC_PIS', 'Base de cálculo do crédito de PIS/PASEP no período', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('F120', 'F', 3, 'F010', 41, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE A DEPRECIAÇÃO E A AMORTIZAÇÃO', 10, 'ALIQ_PIS', 'Alíquota do PIS/PASEP (em percentual)', 'N', 8, 'N', 4, 'OC', NULL, '006', NULL),
('F120', 'F', 3, 'F010', 41, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE A DEPRECIAÇÃO E A AMORTIZAÇÃO', 11, 'VL_PIS', 'Valor do crédito de PIS/PASEP', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('F120', 'F', 3, 'F010', 41, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE A DEPRECIAÇÃO E A AMORTIZAÇÃO', 12, 'CST_COFINS', 'Código da situação tributária referente a COFINS', 'N', 2, 'S', NULL, 'O', NULL, '006', NULL),
('F120', 'F', 3, 'F010', 41, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE A DEPRECIAÇÃO E A AMORTIZAÇÃO', 13, 'VL_BC_COFINS', 'Base de cálculo do crédito da COFINS no período', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('F120', 'F', 3, 'F010', 41, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE A DEPRECIAÇÃO E A AMORTIZAÇÃO', 14, 'ALIQ_COFINS', 'Alíquota da COFINS (em percentual)', 'N', 8, 'N', 4, 'OC', NULL, '006', NULL),
('F120', 'F', 3, 'F010', 41, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE A DEPRECIAÇÃO E A AMORTIZAÇÃO', 15, 'VL_COFINS', 'Valor do crédito da COFINS', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('F120', 'F', 3, 'F010', 41, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE A DEPRECIAÇÃO E A AMORTIZAÇÃO', 16, 'COD_CTA', 'Código da conta analítica contábil debitada/creditada', 'C', 255, 'N', NULL, 'OC', NULL, '006', NULL),
('F120', 'F', 3, 'F010', 41, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE A DEPRECIAÇÃO E A AMORTIZAÇÃO', 17, 'COD_CCUS', 'Código do centro de custos', 'C', 255, 'N', NULL, 'OC', NULL, '006', NULL),
('F120', 'F', 3, 'F010', 41, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE A DEPRECIAÇÃO E A AMORTIZAÇÃO', 18, 'DESC_BEM_IMOB', 'Descrição complementar do bem ou grupo de bens', 'C', NULL, 'N', NULL, 'OC', NULL, '006', NULL);
-- F130 BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE O VALOR DE AQUISIÇÃO
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('F130', 'F', 3, 'F010', 42, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE O VALOR DE AQUISIÇÃO', 1, 'REG', 'Texto fixo contendo "F130"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('F130', 'F', 3, 'F010', 42, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE O VALOR DE AQUISIÇÃO', 2, 'NAT_BC_CRED', 'Texto fixo contendo "10" (crédito com base no valor de aquisição)', 'C', 2, 'S', NULL, 'O', NULL, '006', NULL),
('F130', 'F', 3, 'F010', 42, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE O VALOR DE AQUISIÇÃO', 3, 'IDENT_BEM_IMOB', 'Identificação dos bens: 01 edificações, 03 instalações, 04 máquinas, 05 equipamentos, 06 veículos, 99 outros', 'N', 2, 'S', NULL, 'O', NULL, '006', NULL),
('F130', 'F', 3, 'F010', 42, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE O VALOR DE AQUISIÇÃO', 4, 'IND_ORIG_CRED', 'Indicador da origem do bem: 0 mercado interno, 1 importação', 'C', 1, 'S', NULL, 'OC', NULL, '006', NULL),
('F130', 'F', 3, 'F010', 42, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE O VALOR DE AQUISIÇÃO', 5, 'IND_UTIL_BEM_IMOB', 'Indicador da utilização do bem: 1 produção de bens para venda, 2 prestação de serviços, 3 locação a terceiros, 9 outros', 'N', 1, 'S', NULL, 'O', NULL, '006', NULL),
('F130', 'F', 3, 'F010', 42, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE O VALOR DE AQUISIÇÃO', 6, 'MES_OPER_AQUIS', 'Mês/ano de aquisição do bem', 'N', 6, 'S', NULL, 'OC', NULL, '006', NULL),
('F130', 'F', 3, 'F010', 42, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE O VALOR DE AQUISIÇÃO', 7, 'VL_OPER_AQUIS', 'Valor de aquisição do bem', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('F130', 'F', 3, 'F010', 42, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE O VALOR DE AQUISIÇÃO', 8, 'PARC_OPER_NAO_BC_CRED', 'Parcela do valor de aquisição a excluir da base de cálculo do crédito', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('F130', 'F', 3, 'F010', 42, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE O VALOR DE AQUISIÇÃO', 9, 'VL_BC_CRED', 'Valor da base de cálculo do crédito sobre o bem', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('F130', 'F', 3, 'F010', 42, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE O VALOR DE AQUISIÇÃO', 10, 'IND_NR_PARC', 'Indicador do número de parcelas: 1 integral, 2 12 meses, 3 24 meses, 4 48 meses, 5 6 meses, 9 outra', 'N', 1, 'S', NULL, 'O', NULL, '006', NULL),
('F130', 'F', 3, 'F010', 42, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE O VALOR DE AQUISIÇÃO', 11, 'CST_PIS', 'Código da situação tributária referente ao PIS/PASEP', 'N', 2, 'S', NULL, 'O', NULL, '006', NULL),
('F130', 'F', 3, 'F010', 42, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE O VALOR DE AQUISIÇÃO', 12, 'VL_BC_PIS', 'Base de cálculo do crédito de PIS/PASEP no período', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('F130', 'F', 3, 'F010', 42, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE O VALOR DE AQUISIÇÃO', 13, 'ALIQ_PIS', 'Alíquota do PIS/PASEP (em percentual)', 'N', 8, 'N', 4, 'OC', NULL, '006', NULL),
('F130', 'F', 3, 'F010', 42, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE O VALOR DE AQUISIÇÃO', 14, 'VL_PIS', 'Valor do crédito de PIS/PASEP', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('F130', 'F', 3, 'F010', 42, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE O VALOR DE AQUISIÇÃO', 15, 'CST_COFINS', 'Código da situação tributária referente a COFINS', 'N', 2, 'S', NULL, 'O', NULL, '006', NULL),
('F130', 'F', 3, 'F010', 42, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE O VALOR DE AQUISIÇÃO', 16, 'VL_BC_COFINS', 'Base de cálculo do crédito da COFINS no período', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('F130', 'F', 3, 'F010', 42, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE O VALOR DE AQUISIÇÃO', 17, 'ALIQ_COFINS', 'Alíquota da COFINS (em percentual)', 'N', 8, 'N', 4, 'OC', NULL, '006', NULL),
('F130', 'F', 3, 'F010', 42, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE O VALOR DE AQUISIÇÃO', 18, 'VL_COFINS', 'Valor do crédito da COFINS', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('F130', 'F', 3, 'F010', 42, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE O VALOR DE AQUISIÇÃO', 19, 'COD_CTA', 'Código da conta analítica contábil debitada/creditada', 'C', 255, 'N', NULL, 'OC', NULL, '006', NULL),
('F130', 'F', 3, 'F010', 42, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE O VALOR DE AQUISIÇÃO', 20, 'COD_CCUS', 'Código do centro de custos', 'C', 255, 'N', NULL, 'OC', NULL, '006', NULL),
('F130', 'F', 3, 'F010', 42, 'BENS DO ATIVO IMOBILIZADO - CRÉDITOS SOBRE O VALOR DE AQUISIÇÃO', 21, 'DESC_BEM_IMOB', 'Descrição complementar do bem ou grupo de bens', 'C', NULL, 'N', NULL, 'OC', NULL, '006', NULL);
-- F600 CONTRIBUIÇÃO RETIDA NA FONTE
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('F600', 'F', 3, 'F010', 43, 'CONTRIBUIÇÃO RETIDA NA FONTE', 1, 'REG', 'Texto fixo contendo "F600"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('F600', 'F', 3, 'F010', 43, 'CONTRIBUIÇÃO RETIDA NA FONTE', 2, 'IND_NAT_RET', 'Indicador de natureza da retenção na fonte', 'N', 2, 'S', NULL, 'O', NULL, '006', NULL),
('F600', 'F', 3, 'F010', 43, 'CONTRIBUIÇÃO RETIDA NA FONTE', 3, 'DT_RET', 'Data da retenção', 'N', 8, 'S', NULL, 'O', NULL, '006', NULL),
('F600', 'F', 3, 'F010', 43, 'CONTRIBUIÇÃO RETIDA NA FONTE', 4, 'VL_BC_RET', 'Base de cálculo da retenção ou do recolhimento', 'N', NULL, 'N', 4, 'O', NULL, '006', NULL),
('F600', 'F', 3, 'F010', 43, 'CONTRIBUIÇÃO RETIDA NA FONTE', 5, 'VL_RET', 'Valor total retido na fonte', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('F600', 'F', 3, 'F010', 43, 'CONTRIBUIÇÃO RETIDA NA FONTE', 6, 'COD_REC', 'Código da receita', 'C', 4, 'N', NULL, 'OC', NULL, '006', NULL),
('F600', 'F', 3, 'F010', 43, 'CONTRIBUIÇÃO RETIDA NA FONTE', 7, 'IND_NAT_REC', 'Indicador da natureza da receita: 0 não cumulativa, 1 cumulativa', 'N', 1, 'S', NULL, 'OC', NULL, '006', NULL),
('F600', 'F', 3, 'F010', 43, 'CONTRIBUIÇÃO RETIDA NA FONTE', 8, 'CNPJ', 'CNPJ da fonte pagadora responsável pela retenção', 'C', 14, 'S', NULL, 'O', NULL, '006', NULL),
('F600', 'F', 3, 'F010', 43, 'CONTRIBUIÇÃO RETIDA NA FONTE', 9, 'VL_RET_PIS', 'Valor retido na fonte - parcela referente ao PIS/PASEP', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('F600', 'F', 3, 'F010', 43, 'CONTRIBUIÇÃO RETIDA NA FONTE', 10, 'VL_RET_COFINS', 'Valor retido na fonte - parcela referente a COFINS', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('F600', 'F', 3, 'F010', 43, 'CONTRIBUIÇÃO RETIDA NA FONTE', 11, 'IND_DEC', 'Indicador da condição da pessoa jurídica declarante: 0 beneficiária da retenção, 1 responsável pelo recolhimento', 'N', 1, 'S', NULL, 'O', NULL, '006', NULL);
-- F700 DEDUÇÕES DIVERSAS
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('F700', 'F', 3, 'F010', 44, 'DEDUÇÕES DIVERSAS', 1, 'REG', 'Texto fixo contendo "F700"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('F700', 'F', 3, 'F010', 44, 'DEDUÇÕES DIVERSAS', 2, 'IND_ORI_DED', 'Indicador de origem de deduções diversas', 'N', 2, 'S', NULL, 'O', NULL, '006', NULL),
('F700', 'F', 3, 'F010', 44, 'DEDUÇÕES DIVERSAS', 3, 'IND_NAT_DED', 'Indicador da natureza da dedução: 0 não cumulativa, 1 cumulativa', 'N', 1, 'S', NULL, 'O', NULL, '006', NULL),
('F700', 'F', 3, 'F010', 44, 'DEDUÇÕES DIVERSAS', 4, 'VL_DED_PIS', 'Valor a deduzir - PIS/PASEP', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('F700', 'F', 3, 'F010', 44, 'DEDUÇÕES DIVERSAS', 5, 'VL_DED_COFINS', 'Valor a deduzir - COFINS', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('F700', 'F', 3, 'F010', 44, 'DEDUÇÕES DIVERSAS', 6, 'VL_BC_OPER', 'Valor da base de cálculo da operação que ensejou a dedução', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('F700', 'F', 3, 'F010', 44, 'DEDUÇÕES DIVERSAS', 7, 'CNPJ', 'CNPJ da pessoa jurídica relacionada à operação que ensejou a dedução', 'C', 14, 'S', NULL, 'OC', NULL, '006', NULL),
('F700', 'F', 3, 'F010', 44, 'DEDUÇÕES DIVERSAS', 8, 'INF_COMP', 'Informações complementares do documento/operação que ensejou a dedução', 'C', 90, 'N', NULL, 'OC', NULL, '006', NULL);
-- F990 ENCERRAMENTO DO BLOCO F
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('F990', 'F', 1, '0000', 45, 'ENCERRAMENTO DO BLOCO F', 1, 'REG', 'Texto fixo contendo "F990"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('F990', 'F', 1, '0000', 45, 'ENCERRAMENTO DO BLOCO F', 2, 'QTD_LIN_F', 'Quantidade total de linhas do Bloco F', 'N', NULL, 'N', NULL, 'O', NULL, '006', NULL);
-- I001 ABERTURA DO BLOCO I
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('I001', 'I', 1, '0000', 46, 'ABERTURA DO BLOCO I', 1, 'REG', 'Texto fixo contendo "I001"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('I001', 'I', 1, '0000', 46, 'ABERTURA DO BLOCO I', 2, 'IND_MOV', 'Indicador de movimento: 0 - Bloco com dados informados 1 - Bloco sem dados informados', 'C', 1, 'N', NULL, 'O', NULL, '006', NULL);
-- I990 ENCERRAMENTO DO BLOCO I
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('I990', 'I', 1, '0000', 47, 'ENCERRAMENTO DO BLOCO I', 1, 'REG', 'Texto fixo contendo "I990"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('I990', 'I', 1, '0000', 47, 'ENCERRAMENTO DO BLOCO I', 2, 'QTD_LIN_I', 'Quantidade total de linhas do Bloco I', 'N', NULL, 'N', NULL, 'O', NULL, '006', NULL);
-- M001 ABERTURA DO BLOCO M
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('M001', 'M', 1, '0000', 48, 'ABERTURA DO BLOCO M', 1, 'REG', 'Texto fixo contendo "M001"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('M001', 'M', 1, '0000', 48, 'ABERTURA DO BLOCO M', 2, 'IND_MOV', 'Indicador de movimento: 0- Bloco com dados informados; 1- Bloco sem dados informados', 'C', 1, 'S', NULL, 'O', NULL, '006', NULL);
-- M100 CRÉDITO DE PIS/PASEP RELATIVO AO PERÍODO
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('M100', 'M', 2, 'M001', 49, 'CRÉDITO DE PIS/PASEP RELATIVO AO PERÍODO', 1, 'REG', 'Texto fixo contendo "M100"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('M100', 'M', 2, 'M001', 49, 'CRÉDITO DE PIS/PASEP RELATIVO AO PERÍODO', 2, 'COD_CRED', 'Código de tipo de crédito apurado no período (tabela 4.3.6)', 'C', 3, 'S', NULL, 'O', NULL, '006', NULL),
('M100', 'M', 2, 'M001', 49, 'CRÉDITO DE PIS/PASEP RELATIVO AO PERÍODO', 3, 'IND_CRED_ORI', 'Indicador de crédito oriundo de: 0 operações próprias, 1 incorporação, cisão ou fusão', 'N', 1, 'S', NULL, 'O', NULL, '006', NULL),
('M100', 'M', 2, 'M001', 49, 'CRÉDITO DE PIS/PASEP RELATIVO AO PERÍODO', 4, 'VL_BC_PIS', 'Valor da base de cálculo do crédito', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('M100', 'M', 2, 'M001', 49, 'CRÉDITO DE PIS/PASEP RELATIVO AO PERÍODO', 5, 'ALIQ_PIS', 'Alíquota do PIS/PASEP (em percentual)', 'N', 8, 'N', 4, 'OC', NULL, '006', NULL),
('M100', 'M', 2, 'M001', 49, 'CRÉDITO DE PIS/PASEP RELATIVO AO PERÍODO', 6, 'QUANT_BC_PIS', 'Quantidade - base de cálculo do PIS', 'N', NULL, 'N', 3, 'OC', NULL, '006', NULL),
('M100', 'M', 2, 'M001', 49, 'CRÉDITO DE PIS/PASEP RELATIVO AO PERÍODO', 7, 'ALIQ_PIS_QUANT', 'Alíquota do PIS (em reais)', 'N', NULL, 'N', 4, 'OC', NULL, '006', NULL),
('M100', 'M', 2, 'M001', 49, 'CRÉDITO DE PIS/PASEP RELATIVO AO PERÍODO', 8, 'VL_CRED', 'Valor total do crédito apurado no período', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M100', 'M', 2, 'M001', 49, 'CRÉDITO DE PIS/PASEP RELATIVO AO PERÍODO', 9, 'VL_AJUS_ACRES', 'Valor total dos ajustes de acréscimo', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M100', 'M', 2, 'M001', 49, 'CRÉDITO DE PIS/PASEP RELATIVO AO PERÍODO', 10, 'VL_AJUS_REDUC', 'Valor total dos ajustes de redução', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M100', 'M', 2, 'M001', 49, 'CRÉDITO DE PIS/PASEP RELATIVO AO PERÍODO', 11, 'VL_CRED_DIF', 'Valor total do crédito diferido no período', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M100', 'M', 2, 'M001', 49, 'CRÉDITO DE PIS/PASEP RELATIVO AO PERÍODO', 12, 'VL_CRED_DISP', 'Valor total do crédito disponível relativo ao período (08 + 09 - 10 - 11)', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M100', 'M', 2, 'M001', 49, 'CRÉDITO DE PIS/PASEP RELATIVO AO PERÍODO', 13, 'IND_DESC_CRED', 'Indicador de utilização do crédito disponível no período: 0 total, 1 parcial', 'C', 1, 'S', NULL, 'O', NULL, '006', NULL),
('M100', 'M', 2, 'M001', 49, 'CRÉDITO DE PIS/PASEP RELATIVO AO PERÍODO', 14, 'VL_CRED_DESC', 'Valor do crédito disponível, descontado da contribuição apurada no próprio período', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('M100', 'M', 2, 'M001', 49, 'CRÉDITO DE PIS/PASEP RELATIVO AO PERÍODO', 15, 'SLD_CRED', 'Saldo de créditos a utilizar em períodos futuros (12 - 14)', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL);
-- M105 DETALHAMENTO DA BASE DE CÁLCULO DO CRÉDITO APURADO NO PERÍODO - PIS/PASEP
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('M105', 'M', 3, 'M100', 50, 'DETALHAMENTO DA BASE DE CÁLCULO DO CRÉDITO APURADO NO PERÍODO - PIS/PASEP', 1, 'REG', 'Texto fixo contendo "M105"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('M105', 'M', 3, 'M100', 50, 'DETALHAMENTO DA BASE DE CÁLCULO DO CRÉDITO APURADO NO PERÍODO - PIS/PASEP', 2, 'NAT_BC_CRED', 'Código da base de cálculo do crédito apurado no período (tabela 4.3.7)', 'C', 2, 'S', NULL, 'O', NULL, '006', NULL),
('M105', 'M', 3, 'M100', 50, 'DETALHAMENTO DA BASE DE CÁLCULO DO CRÉDITO APURADO NO PERÍODO - PIS/PASEP', 3, 'CST_PIS', 'Código da situação tributária referente ao crédito de PIS/PASEP', 'N', 2, 'S', NULL, 'O', NULL, '006', NULL),
('M105', 'M', 3, 'M100', 50, 'DETALHAMENTO DA BASE DE CÁLCULO DO CRÉDITO APURADO NO PERÍODO - PIS/PASEP', 4, 'VL_BC_PIS_TOT', 'Valor total da base de cálculo escriturada nos documentos e operações', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('M105', 'M', 3, 'M100', 50, 'DETALHAMENTO DA BASE DE CÁLCULO DO CRÉDITO APURADO NO PERÍODO - PIS/PASEP', 5, 'VL_BC_PIS_CUM', 'Parcela da base de cálculo vinculada a receitas com incidência cumulativa', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('M105', 'M', 3, 'M100', 50, 'DETALHAMENTO DA BASE DE CÁLCULO DO CRÉDITO APURADO NO PERÍODO - PIS/PASEP', 6, 'VL_BC_PIS_NC', 'Valor da base de cálculo do crédito vinculada a receitas com incidência não cumulativa (04 - 05)', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('M105', 'M', 3, 'M100', 50, 'DETALHAMENTO DA BASE DE CÁLCULO DO CRÉDITO APURADO NO PERÍODO - PIS/PASEP', 7, 'VL_BC_PIS', 'Valor da base de cálculo do crédito vinculada ao tipo de crédito escriturado no M100', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('M105', 'M', 3, 'M100', 50, 'DETALHAMENTO DA BASE DE CÁLCULO DO CRÉDITO APURADO NO PERÍODO - PIS/PASEP', 8, 'QUANT_BC_PIS_TOT', 'Quantidade total da base de cálculo do crédito', 'N', NULL, 'N', 3, 'OC', NULL, '006', NULL),
('M105', 'M', 3, 'M100', 50, 'DETALHAMENTO DA BASE DE CÁLCULO DO CRÉDITO APURADO NO PERÍODO - PIS/PASEP', 9, 'QUANT_BC_PIS', 'Parcela da base de cálculo do crédito em quantidade', 'N', NULL, 'N', 3, 'OC', NULL, '006', NULL),
('M105', 'M', 3, 'M100', 50, 'DETALHAMENTO DA BASE DE CÁLCULO DO CRÉDITO APURADO NO PERÍODO - PIS/PASEP', 10, 'DESC_CRED', 'Descrição do crédito', 'C', 60, 'N', NULL, 'OC', NULL, '006', NULL);
-- M110 AJUSTES DO CRÉDITO DE PIS/PASEP APURADO
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('M110', 'M', 3, 'M100', 51, 'AJUSTES DO CRÉDITO DE PIS/PASEP APURADO', 1, 'REG', 'Texto fixo contendo "M110"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('M110', 'M', 3, 'M100', 51, 'AJUSTES DO CRÉDITO DE PIS/PASEP APURADO', 2, 'IND_AJ', 'Indicador do tipo de ajuste: 0 redução, 1 acréscimo', 'C', 1, 'S', NULL, 'O', NULL, '006', NULL),
('M110', 'M', 3, 'M100', 51, 'AJUSTES DO CRÉDITO DE PIS/PASEP APURADO', 3, 'VL_AJ', 'Valor do ajuste', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M110', 'M', 3, 'M100', 51, 'AJUSTES DO CRÉDITO DE PIS/PASEP APURADO', 4, 'COD_AJ', 'Código do ajuste (tabela 4.3.8)', 'C', 2, 'S', NULL, 'O', NULL, '006', NULL),
('M110', 'M', 3, 'M100', 51, 'AJUSTES DO CRÉDITO DE PIS/PASEP APURADO', 5, 'NUM_DOC', 'Número do processo, documento ou ato concessório ao qual o ajuste está vinculado', 'C', NULL, 'N', NULL, 'OC', NULL, '006', NULL),
('M110', 'M', 3, 'M100', 51, 'AJUSTES DO CRÉDITO DE PIS/PASEP APURADO', 6, 'DESCR_AJ', 'Descrição resumida do ajuste', 'C', NULL, 'N', NULL, 'OC', NULL, '006', NULL),
('M110', 'M', 3, 'M100', 51, 'AJUSTES DO CRÉDITO DE PIS/PASEP APURADO', 7, 'DT_REF', 'Data de referência do ajuste', 'N', 8, 'S', NULL, 'OC', NULL, '006', NULL);
-- M200 CONSOLIDAÇÃO DA CONTRIBUIÇÃO DO PERÍODO - PIS/PASEP
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('M200', 'M', 2, 'M001', 52, 'CONSOLIDAÇÃO DA CONTRIBUIÇÃO DO PERÍODO - PIS/PASEP', 1, 'REG', 'Texto fixo contendo "M200"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('M200', 'M', 2, 'M001', 52, 'CONSOLIDAÇÃO DA CONTRIBUIÇÃO DO PERÍODO - PIS/PASEP', 2, 'VL_TOT_CONT_NC_PER', 'Valor total da contribuição não cumulativa do período', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M200', 'M', 2, 'M001', 52, 'CONSOLIDAÇÃO DA CONTRIBUIÇÃO DO PERÍODO - PIS/PASEP', 3, 'VL_TOT_CRED_DESC', 'Valor do crédito descontado, apurado no próprio período da escrituração', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M200', 'M', 2, 'M001', 52, 'CONSOLIDAÇÃO DA CONTRIBUIÇÃO DO PERÍODO - PIS/PASEP', 4, 'VL_TOT_CRED_DESC_ANT', 'Valor do crédito descontado, apurado em período de apuração anterior', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M200', 'M', 2, 'M001', 52, 'CONSOLIDAÇÃO DA CONTRIBUIÇÃO DO PERÍODO - PIS/PASEP', 5, 'VL_TOT_CONT_NC_DEV', 'Valor total da contribuição não cumulativa devida (02 - 03 - 04)', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M200', 'M', 2, 'M001', 52, 'CONSOLIDAÇÃO DA CONTRIBUIÇÃO DO PERÍODO - PIS/PASEP', 6, 'VL_RET_NC', 'Valor retido na fonte deduzido no período (não cumulativa)', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M200', 'M', 2, 'M001', 52, 'CONSOLIDAÇÃO DA CONTRIBUIÇÃO DO PERÍODO - PIS/PASEP', 7, 'VL_OUT_DED_NC', 'Outras deduções no período (não cumulativa)', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M200', 'M', 2, 'M001', 52, 'CONSOLIDAÇÃO DA CONTRIBUIÇÃO DO PERÍODO - PIS/PASEP', 8, 'VL_CONT_NC_REC', 'Valor da contribuição não cumulativa a recolher/pagar (05 - 06 - 07)', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M200', 'M', 2, 'M001', 52, 'CONSOLIDAÇÃO DA CONTRIBUIÇÃO DO PERÍODO - PIS/PASEP', 9, 'VL_TOT_CONT_CUM_PER', 'Valor total da contribuição cumulativa do período', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M200', 'M', 2, 'M001', 52, 'CONSOLIDAÇÃO DA CONTRIBUIÇÃO DO PERÍODO - PIS/PASEP', 10, 'VL_RET_CUM', 'Valor retido na fonte deduzido no período (cumulativa)', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M200', 'M', 2, 'M001', 52, 'CONSOLIDAÇÃO DA CONTRIBUIÇÃO DO PERÍODO - PIS/PASEP', 11, 'VL_OUT_DED_CUM', 'Outras deduções no período (cumulativa)', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M200', 'M', 2, 'M001', 52, 'CONSOLIDAÇÃO DA CONTRIBUIÇÃO DO PERÍODO - PIS/PASEP', 12, 'VL_CONT_CUM_REC', 'Valor da contribuição cumulativa a recolher/pagar (09 - 10 - 11)', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M200', 'M', 2, 'M001', 52, 'CONSOLIDAÇÃO DA CONTRIBUIÇÃO DO PERÍODO - PIS/PASEP', 13, 'VL_TOT_CONT_REC', 'Valor total da contribuição a recolher/pagar no período (08 + 12)', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL);
-- M205 CONTRIBUIÇÃO A RECOLHER - DETALHAMENTO POR CÓDIGO DE RECEITA - PIS/PASEP
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('M205', 'M', 3, 'M200', 53, 'CONTRIBUIÇÃO A RECOLHER - DETALHAMENTO POR CÓDIGO DE RECEITA - PIS/PASEP', 1, 'REG', 'Texto fixo contendo "M205"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('M205', 'M', 3, 'M200', 53, 'CONTRIBUIÇÃO A RECOLHER - DETALHAMENTO POR CÓDIGO DE RECEITA - PIS/PASEP', 2, 'NUM_CAMPO', 'Número do campo do registro de consolidação detalhado: 08 não cumulativa, 12 cumulativa', 'C', 2, 'S', NULL, 'O', NULL, '006', NULL),
('M205', 'M', 3, 'M200', 53, 'CONTRIBUIÇÃO A RECOLHER - DETALHAMENTO POR CÓDIGO DE RECEITA - PIS/PASEP', 3, 'COD_REC', 'Código da receita referente à contribuição a recolher', 'C', 6, 'S', NULL, 'O', NULL, '006', NULL),
('M205', 'M', 3, 'M200', 53, 'CONTRIBUIÇÃO A RECOLHER - DETALHAMENTO POR CÓDIGO DE RECEITA - PIS/PASEP', 4, 'VL_DEBITO', 'Valor do débito correspondente ao código da receita, conforme a DCTF', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL);
-- M210 DETALHAMENTO DA CONTRIBUIÇÃO DO PERÍODO - PIS/PASEP
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('M210', 'M', 3, 'M200', 54, 'DETALHAMENTO DA CONTRIBUIÇÃO DO PERÍODO - PIS/PASEP', 1, 'REG', 'Texto fixo contendo "M210"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('M210', 'M', 3, 'M200', 54, 'DETALHAMENTO DA CONTRIBUIÇÃO DO PERÍODO - PIS/PASEP', 2, 'COD_CONT', 'Código da contribuição social apurada no período (tabela 4.3.5)', 'C', 2, 'S', NULL, 'O', NULL, '006', NULL),
('M210', 'M', 3, 'M200', 54, 'DETALHAMENTO DA CONTRIBUIÇÃO DO PERÍODO - PIS/PASEP', 3, 'VL_REC_BRT', 'Valor da receita bruta', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M210', 'M', 3, 'M200', 54, 'DETALHAMENTO DA CONTRIBUIÇÃO DO PERÍODO - PIS/PASEP', 4, 'VL_BC_CONT', 'Valor da base de cálculo da contribuição, antes de ajustes', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M210', 'M', 3, 'M200', 54, 'DETALHAMENTO DA CONTRIBUIÇÃO DO PERÍODO - PIS/PASEP', 5, 'VL_AJUS_ACRES_BC_PIS', 'Valor total dos ajustes de acréscimo da base de cálculo', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M210', 'M', 3, 'M200', 54, 'DETALHAMENTO DA CONTRIBUIÇÃO DO PERÍODO - PIS/PASEP', 6, 'VL_AJUS_REDUC_BC_PIS', 'Valor total dos ajustes de redução da base de cálculo', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M210', 'M', 3, 'M200', 54, 'DETALHAMENTO DA CONTRIBUIÇÃO DO PERÍODO - PIS/PASEP', 7, 'VL_BC_CONT_AJUS', 'Valor da base de cálculo da contribuição, após os ajustes (04 + 05 - 06)', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M210', 'M', 3, 'M200', 54, 'DETALHAMENTO DA CONTRIBUIÇÃO DO PERÍODO - PIS/PASEP', 8, 'ALIQ_PIS', 'Alíquota do PIS/PASEP (em percentual)', 'N', 8, 'N', 4, 'OC', NULL, '006', NULL),
('M210', 'M', 3, 'M200', 54, 'DETALHAMENTO DA CONTRIBUIÇÃO DO PERÍODO - PIS/PASEP', 9, 'QUANT_BC_PIS', 'Quantidade - base de cálculo do PIS', 'N', NULL, 'N', 3, 'OC', NULL, '006', NULL),
('M210', 'M', 3, 'M200', 54, 'DETALHAMENTO DA CONTRIBUIÇÃO DO PERÍODO - PIS/PASEP', 10, 'ALIQ_PIS_QUANT', 'Alíquota do PIS (em reais)', 'N', NULL, 'N', 4, 'OC', NULL, '006', NULL),
('M210', 'M', 3, 'M200', 54, 'DETALHAMENTO DA CONTRIBUIÇÃO DO PERÍODO - PIS/PASEP', 11, 'VL_CONT_APUR', 'Valor total da contribuição social apurada', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M210', 'M', 3, 'M200', 54, 'DETALHAMENTO DA CONTRIBUIÇÃO DO PERÍODO - PIS/PASEP', 12, 'VL_AJUS_ACRES', 'Valor total dos ajustes de acréscimo da contribuição', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M210', 'M', 3, 'M200', 54, 'DETALHAMENTO DA CONTRIBUIÇÃO DO PERÍODO - PIS/PASEP', 13, 'VL_AJUS_REDUC', 'Valor total dos ajustes de redução da contribuição', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M210', 'M', 3, 'M200', 54, 'DETALHAMENTO DA CONTRIBUIÇÃO DO PERÍODO - PIS/PASEP', 14, 'VL_CONT_DIFER', 'Valor da contribuição a diferir no período', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('M210', 'M', 3, 'M200', 54, 'DETALHAMENTO DA CONTRIBUIÇÃO DO PERÍODO - PIS/PASEP', 15, 'VL_CONT_DIFER_ANT', 'Valor da contribuição diferida em períodos anteriores', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('M210', 'M', 3, 'M200', 54, 'DETALHAMENTO DA CONTRIBUIÇÃO DO PERÍODO - PIS/PASEP', 16, 'VL_CONT_PER', 'Valor total da contribuição do período (11 + 12 - 13 - 14 + 15)', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL);
-- M215 AJUSTES DA BASE DE CÁLCULO DA CONTRIBUIÇÃO - PIS/PASEP
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('M215', 'M', 4, 'M210', 55, 'AJUSTES DA BASE DE CÁLCULO DA CONTRIBUIÇÃO - PIS/PASEP', 1, 'REG', 'Texto fixo contendo "M215"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('M215', 'M', 4, 'M210', 55, 'AJUSTES DA BASE DE CÁLCULO DA CONTRIBUIÇÃO - PIS/PASEP', 2, 'IND_AJ_BC', 'Indicador do tipo de ajuste da base de cálculo: 0 redução, 1 acréscimo', 'C', 1, 'S', NULL, 'O', NULL, '006', NULL),
('M215', 'M', 4, 'M210', 55, 'AJUSTES DA BASE DE CÁLCULO DA CONTRIBUIÇÃO - PIS/PASEP', 3, 'VL_AJ_BC', 'Valor do ajuste da base de cálculo', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M215', 'M', 4, 'M210', 55, 'AJUSTES DA BASE DE CÁLCULO DA CONTRIBUIÇÃO - PIS/PASEP', 4, 'COD_AJ_BC', 'Código do ajuste (tabela 4.3.18)', 'C', 2, 'S', NULL, 'O', NULL, '006', NULL),
('M215', 'M', 4, 'M210', 55, 'AJUSTES DA BASE DE CÁLCULO DA CONTRIBUIÇÃO - PIS/PASEP', 5, 'NUM_DOC', 'Número do processo, documento ou ato concessório ao qual o ajuste está vinculado', 'C', NULL, 'N', NULL, 'OC', NULL, '006', NULL),
('M215', 'M', 4, 'M210', 55, 'AJUSTES DA BASE DE CÁLCULO DA CONTRIBUIÇÃO - PIS/PASEP', 6, 'DESCR_AJ_BC', 'Descrição resumida do ajuste na base de cálculo', 'C', NULL, 'N', NULL, 'OC', NULL, '006', NULL),
('M215', 'M', 4, 'M210', 55, 'AJUSTES DA BASE DE CÁLCULO DA CONTRIBUIÇÃO - PIS/PASEP', 7, 'DT_REF', 'Data de referência do ajuste', 'N', 8, 'S', NULL, 'OC', NULL, '006', NULL),
('M215', 'M', 4, 'M210', 55, 'AJUSTES DA BASE DE CÁLCULO DA CONTRIBUIÇÃO - PIS/PASEP', 8, 'COD_CTA', 'Código da conta analítica contábil debitada/creditada', 'C', 255, 'N', NULL, 'OC', NULL, '006', NULL),
('M215', 'M', 4, 'M210', 55, 'AJUSTES DA BASE DE CÁLCULO DA CONTRIBUIÇÃO - PIS/PASEP', 9, 'CNPJ', 'CNPJ do estabelecimento a que se refere o ajuste', 'C', 14, 'S', NULL, 'O', NULL, '006', NULL),
('M215', 'M', 4, 'M210', 55, 'AJUSTES DA BASE DE CÁLCULO DA CONTRIBUIÇÃO - PIS/PASEP', 10, 'INFO_COMPL', 'Informação complementar do registro', 'C', NULL, 'N', NULL, 'OC', NULL, '006', NULL);
-- M220 AJUSTES DA CONTRIBUIÇÃO APURADA - PIS/PASEP
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('M220', 'M', 4, 'M210', 56, 'AJUSTES DA CONTRIBUIÇÃO APURADA - PIS/PASEP', 1, 'REG', 'Texto fixo contendo "M220"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('M220', 'M', 4, 'M210', 56, 'AJUSTES DA CONTRIBUIÇÃO APURADA - PIS/PASEP', 2, 'IND_AJ', 'Indicador do tipo de ajuste: 0 redução, 1 acréscimo', 'C', 1, 'S', NULL, 'O', NULL, '006', NULL),
('M220', 'M', 4, 'M210', 56, 'AJUSTES DA CONTRIBUIÇÃO APURADA - PIS/PASEP', 3, 'VL_AJ', 'Valor do ajuste', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M220', 'M', 4, 'M210', 56, 'AJUSTES DA CONTRIBUIÇÃO APURADA - PIS/PASEP', 4, 'COD_AJ', 'Código do ajuste (tabela 4.3.8)', 'C', 2, 'S', NULL, 'O', NULL, '006', NULL),
('M220', 'M', 4, 'M210', 56, 'AJUSTES DA CONTRIBUIÇÃO APURADA - PIS/PASEP', 5, 'NUM_DOC', 'Número do processo, documento ou ato concessório ao qual o ajuste está vinculado', 'C', NULL, 'N', NULL, 'OC', NULL, '006', NULL),
('M220', 'M', 4, 'M210', 56, 'AJUSTES DA CONTRIBUIÇÃO APURADA - PIS/PASEP', 6, 'DESCR_AJ', 'Descrição resumida do ajuste', 'C', NULL, 'N', NULL, 'OC', NULL, '006', NULL),
('M220', 'M', 4, 'M210', 56, 'AJUSTES DA CONTRIBUIÇÃO APURADA - PIS/PASEP', 7, 'DT_REF', 'Data de referência do ajuste', 'N', 8, 'S', NULL, 'OC', NULL, '006', NULL);
-- M225 DETALHAMENTO DOS AJUSTES DA CONTRIBUIÇÃO APURADA - PIS/PASEP
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('M225', 'M', 5, 'M220', 57, 'DETALHAMENTO DOS AJUSTES DA CONTRIBUIÇÃO APURADA - PIS/PASEP', 1, 'REG', 'Texto fixo contendo "M225"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('M225', 'M', 5, 'M220', 57, 'DETALHAMENTO DOS AJUSTES DA CONTRIBUIÇÃO APURADA - PIS/PASEP', 2, 'DET_VALOR_AJ', 'Detalhamento do valor da contribuição reduzida ou acrescida', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M225', 'M', 5, 'M220', 57, 'DETALHAMENTO DOS AJUSTES DA CONTRIBUIÇÃO APURADA - PIS/PASEP', 3, 'CST_PIS', 'Código da situação tributária referente à operação detalhada', 'N', 2, 'S', NULL, 'OC', NULL, '006', NULL),
('M225', 'M', 5, 'M220', 57, 'DETALHAMENTO DOS AJUSTES DA CONTRIBUIÇÃO APURADA - PIS/PASEP', 4, 'DET_BC_CRED', 'Detalhamento da base de cálculo geradora do ajuste', 'N', NULL, 'N', 3, 'OC', NULL, '006', NULL),
('M225', 'M', 5, 'M220', 57, 'DETALHAMENTO DOS AJUSTES DA CONTRIBUIÇÃO APURADA - PIS/PASEP', 5, 'DET_ALIQ', 'Detalhamento da alíquota a que se refere o ajuste', 'N', 8, 'N', 4, 'OC', NULL, '006', NULL),
('M225', 'M', 5, 'M220', 57, 'DETALHAMENTO DOS AJUSTES DA CONTRIBUIÇÃO APURADA - PIS/PASEP', 6, 'DT_OPER_AJ', 'Data da operação a que se refere o ajuste', 'N', 8, 'S', NULL, 'O', NULL, '006', NULL),
('M225', 'M', 5, 'M220', 57, 'DETALHAMENTO DOS AJUSTES DA CONTRIBUIÇÃO APURADA - PIS/PASEP', 7, 'DESC_AJ', 'Descrição da operação a que se refere o valor', 'C', NULL, 'N', NULL, 'OC', NULL, '006', NULL),
('M225', 'M', 5, 'M220', 57, 'DETALHAMENTO DOS AJUSTES DA CONTRIBUIÇÃO APURADA - PIS/PASEP', 8, 'COD_CTA', 'Código da conta analítica contábil debitada/creditada', 'C', 255, 'N', NULL, 'OC', NULL, '006', NULL),
('M225', 'M', 5, 'M220', 57, 'DETALHAMENTO DOS AJUSTES DA CONTRIBUIÇÃO APURADA - PIS/PASEP', 9, 'INFO_COMPL', 'Informação complementar do registro', 'C', NULL, 'N', NULL, 'OC', NULL, '006', NULL);
-- M400 RECEITAS SEM CONTRIBUIÇÃO A PAGAR - PIS/PASEP
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('M400', 'M', 2, 'M001', 58, 'RECEITAS SEM CONTRIBUIÇÃO A PAGAR - PIS/PASEP', 1, 'REG', 'Texto fixo contendo "M400"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('M400', 'M', 2, 'M001', 58, 'RECEITAS SEM CONTRIBUIÇÃO A PAGAR - PIS/PASEP', 2, 'CST_PIS', 'Código da situação tributária das receitas sem contribuição apurada a pagar', 'C', 2, 'S', NULL, 'O', NULL, '006', NULL),
('M400', 'M', 2, 'M001', 58, 'RECEITAS SEM CONTRIBUIÇÃO A PAGAR - PIS/PASEP', 3, 'VL_TOT_REC', 'Valor total da receita bruta no período', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M400', 'M', 2, 'M001', 58, 'RECEITAS SEM CONTRIBUIÇÃO A PAGAR - PIS/PASEP', 4, 'COD_CTA', 'Código da conta analítica contábil debitada/creditada', 'C', 255, 'N', NULL, 'OC', NULL, '006', NULL),
('M400', 'M', 2, 'M001', 58, 'RECEITAS SEM CONTRIBUIÇÃO A PAGAR - PIS/PASEP', 5, 'DESC_COMPL', 'Descrição complementar da natureza da receita', 'C', NULL, 'N', NULL, 'OC', NULL, '006', NULL);
-- M410 DETALHAMENTO DAS RECEITAS SEM CONTRIBUIÇÃO A PAGAR - PIS/PASEP
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('M410', 'M', 3, 'M400', 59, 'DETALHAMENTO DAS RECEITAS SEM CONTRIBUIÇÃO A PAGAR - PIS/PASEP', 1, 'REG', 'Texto fixo contendo "M410"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('M410', 'M', 3, 'M400', 59, 'DETALHAMENTO DAS RECEITAS SEM CONTRIBUIÇÃO A PAGAR - PIS/PASEP', 2, 'NAT_REC', 'Natureza da receita (tabelas 4.3.10 a 4.3.16)', 'C', 3, 'S', NULL, 'O', NULL, '006', NULL),
('M410', 'M', 3, 'M400', 59, 'DETALHAMENTO DAS RECEITAS SEM CONTRIBUIÇÃO A PAGAR - PIS/PASEP', 3, 'VL_REC', 'Valor da receita bruta no período relativo à natureza da receita', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M410', 'M', 3, 'M400', 59, 'DETALHAMENTO DAS RECEITAS SEM CONTRIBUIÇÃO A PAGAR - PIS/PASEP', 4, 'COD_CTA', 'Código da conta analítica contábil debitada/creditada', 'C', 255, 'N', NULL, 'OC', NULL, '006', NULL),
('M410', 'M', 3, 'M400', 59, 'DETALHAMENTO DAS RECEITAS SEM CONTRIBUIÇÃO A PAGAR - PIS/PASEP', 5, 'DESC_COMPL', 'Descrição complementar da natureza da receita', 'C', NULL, 'N', NULL, 'OC', NULL, '006', NULL);
-- M500 CRÉDITO DE COFINS RELATIVO AO PERÍODO
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('M500', 'M', 2, 'M001', 60, 'CRÉDITO DE COFINS RELATIVO AO PERÍODO', 1, 'REG', 'Texto fixo contendo "M500"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('M500', 'M', 2, 'M001', 60, 'CRÉDITO DE COFINS RELATIVO AO PERÍODO', 2, 'COD_CRED', 'Código de tipo de crédito apurado no período (tabela 4.3.6)', 'C', 3, 'S', NULL, 'O', NULL, '006', NULL),
('M500', 'M', 2, 'M001', 60, 'CRÉDITO DE COFINS RELATIVO AO PERÍODO', 3, 'IND_CRED_ORI', 'Indicador de crédito oriundo de: 0 operações próprias, 1 incorporação, cisão ou fusão', 'N', 1, 'S', NULL, 'O', NULL, '006', NULL),
('M500', 'M', 2, 'M001', 60, 'CRÉDITO DE COFINS RELATIVO AO PERÍODO', 4, 'VL_BC_COFINS', 'Valor da base de cálculo do crédito', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('M500', 'M', 2, 'M001', 60, 'CRÉDITO DE COFINS RELATIVO AO PERÍODO', 5, 'ALIQ_COFINS', 'Alíquota do COFINS (em percentual)', 'N', 8, 'N', 4, 'OC', NULL, '006', NULL),
('M500', 'M', 2, 'M001', 60, 'CRÉDITO DE COFINS RELATIVO AO PERÍODO', 6, 'QUANT_BC_COFINS', 'Quantidade - base de cálculo da COFINS', 'N', NULL, 'N', 3, 'OC', NULL, '006', NULL),
('M500', 'M', 2, 'M001', 60, 'CRÉDITO DE COFINS RELATIVO AO PERÍODO', 7, 'ALIQ_COFINS_QUANT', 'Alíquota da COFINS (em reais)', 'N', NULL, 'N', 4, 'OC', NULL, '006', NULL),
('M500', 'M', 2, 'M001', 60, 'CRÉDITO DE COFINS RELATIVO AO PERÍODO', 8, 'VL_CRED', 'Valor total do crédito apurado no período', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M500', 'M', 2, 'M001', 60, 'CRÉDITO DE COFINS RELATIVO AO PERÍODO', 9, 'VL_AJUS_ACRES', 'Valor total dos ajustes de acréscimo', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M500', 'M', 2, 'M001', 60, 'CRÉDITO DE COFINS RELATIVO AO PERÍODO', 10, 'VL_AJUS_REDUC', 'Valor total dos ajustes de redução', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M500', 'M', 2, 'M001', 60, 'CRÉDITO DE COFINS RELATIVO AO PERÍODO', 11, 'VL_CRED_DIF', 'Valor total do crédito diferido no período', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M500', 'M', 2, 'M001', 60, 'CRÉDITO DE COFINS RELATIVO AO PERÍODO', 12, 'VL_CRED_DISP', 'Valor total do crédito disponível relativo ao período (08 + 09 - 10 - 11)', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M500', 'M', 2, 'M001', 60, 'CRÉDITO DE COFINS RELATIVO AO PERÍODO', 13, 'IND_DESC_CRED', 'Indicador de utilização do crédito disponível no período: 0 total, 1 parcial', 'C', 1, 'S', NULL, 'O', NULL, '006', NULL),
('M500', 'M', 2, 'M001', 60, 'CRÉDITO DE COFINS RELATIVO AO PERÍODO', 14, 'VL_CRED_DESC', 'Valor do crédito disponível, descontado da contribuição apurada no próprio período', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('M500', 'M', 2, 'M001', 60, 'CRÉDITO DE COFINS RELATIVO AO PERÍODO', 15, 'SLD_CRED', 'Saldo de créditos a utilizar em períodos futuros (12 - 14)', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL);
-- M505 DETALHAMENTO DA BASE DE CÁLCULO DO CRÉDITO APURADO NO PERÍODO - COFINS
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('M505', 'M', 3, 'M500', 61, 'DETALHAMENTO DA BASE DE CÁLCULO DO CRÉDITO APURADO NO PERÍODO - COFINS', 1, 'REG', 'Texto fixo contendo "M505"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('M505', 'M', 3, 'M500', 61, 'DETALHAMENTO DA BASE DE CÁLCULO DO CRÉDITO APURADO NO PERÍODO - COFINS', 2, 'NAT_BC_CRED', 'Código da base de cálculo do crédito apurado no período (tabela 4.3.7)', 'C', 2, 'S', NULL, 'O', NULL, '006', NULL),
('M505', 'M', 3, 'M500', 61, 'DETALHAMENTO DA BASE DE CÁLCULO DO CRÉDITO APURADO NO PERÍODO - COFINS', 3, 'CST_COFINS', 'Código da situação tributária referente ao crédito de COFINS', 'N', 2, 'S', NULL, 'O', NULL, '006', NULL),
('M505', 'M', 3, 'M500', 61, 'DETALHAMENTO DA BASE DE CÁLCULO DO CRÉDITO APURADO NO PERÍODO - COFINS', 4, 'VL_BC_COFINS_TOT', 'Valor total da base de cálculo escriturada nos documentos e operações', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('M505', 'M', 3, 'M500', 61, 'DETALHAMENTO DA BASE DE CÁLCULO DO CRÉDITO APURADO NO PERÍODO - COFINS', 5, 'VL_BC_COFINS_CUM', 'Parcela da base de cálculo vinculada a receitas com incidência cumulativa', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('M505', 'M', 3, 'M500', 61, 'DETALHAMENTO DA BASE DE CÁLCULO DO CRÉDITO APURADO NO PERÍODO - COFINS', 6, 'VL_BC_COFINS_NC', 'Valor da base de cálculo do crédito vinculada a receitas com incidência não cumulativa (04 - 05)', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('M505', 'M', 3, 'M500', 61, 'DETALHAMENTO DA BASE DE CÁLCULO DO CRÉDITO APURADO NO PERÍODO - COFINS', 7, 'VL_BC_COFINS', 'Valor da base de cálculo do crédito vinculada ao tipo de crédito escriturado no M100', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('M505', 'M', 3, 'M500', 61, 'DETALHAMENTO DA BASE DE CÁLCULO DO CRÉDITO APURADO NO PERÍODO - COFINS', 8, 'QUANT_BC_COFINS_TOT', 'Quantidade total da base de cálculo do crédito', 'N', NULL, 'N', 3, 'OC', NULL, '006', NULL),
('M505', 'M', 3, 'M500', 61, 'DETALHAMENTO DA BASE DE CÁLCULO DO CRÉDITO APURADO NO PERÍODO - COFINS', 9, 'QUANT_BC_COFINS', 'Parcela da base de cálculo do crédito em quantidade', 'N', NULL, 'N', 3, 'OC', NULL, '006', NULL),
('M505', 'M', 3, 'M500', 61, 'DETALHAMENTO DA BASE DE CÁLCULO DO CRÉDITO APURADO NO PERÍODO - COFINS', 10, 'DESC_CRED', 'Descrição do crédito', 'C', 60, 'N', NULL, 'OC', NULL, '006', NULL);
-- M510 AJUSTES DO CRÉDITO DE COFINS APURADO
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('M510', 'M', 3, 'M500', 62, 'AJUSTES DO CRÉDITO DE COFINS APURADO', 1, 'REG', 'Texto fixo contendo "M510"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('M510', 'M', 3, 'M500', 62, 'AJUSTES DO CRÉDITO DE COFINS APURADO', 2, 'IND_AJ', 'Indicador do tipo de ajuste: 0 redução, 1 acréscimo', 'C', 1, 'S', NULL, 'O', NULL, '006', NULL),
('M510', 'M', 3, 'M500', 62, 'AJUSTES DO CRÉDITO DE COFINS APURADO', 3, 'VL_AJ', 'Valor do ajuste', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M510', 'M', 3, 'M500', 62, 'AJUSTES DO CRÉDITO DE COFINS APURADO', 4, 'COD_AJ', 'Código do ajuste (tabela 4.3.8)', 'C', 2, 'S', NULL, 'O', NULL, '006', NULL),
('M510', 'M', 3, 'M500', 62, 'AJUSTES DO CRÉDITO DE COFINS APURADO', 5, 'NUM_DOC', 'Número do processo, documento ou ato concessório ao qual o ajuste está vinculado', 'C', NULL, 'N', NULL, 'OC', NULL, '006', NULL),
('M510', 'M', 3, 'M500', 62, 'AJUSTES DO CRÉDITO DE COFINS APURADO', 6, 'DESCR_AJ', 'Descrição resumida do ajuste', 'C', NULL, 'N', NULL, 'OC', NULL, '006', NULL),
('M510', 'M', 3, 'M500', 62, 'AJUSTES DO CRÉDITO DE COFINS APURADO', 7, 'DT_REF', 'Data de referência do ajuste', 'N', 8, 'S', NULL, 'OC', NULL, '006', NULL);
-- M600 CONSOLIDAÇÃO DA CONTRIBUIÇÃO DO PERÍODO - COFINS
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('M600', 'M', 2, 'M001', 63, 'CONSOLIDAÇÃO DA CONTRIBUIÇÃO DO PERÍODO - COFINS', 1, 'REG', 'Texto fixo contendo "M600"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('M600', 'M', 2, 'M001', 63, 'CONSOLIDAÇÃO DA CONTRIBUIÇÃO DO PERÍODO - COFINS', 2, 'VL_TOT_CONT_NC_PER', 'Valor total da contribuição não cumulativa do período', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M600', 'M', 2, 'M001', 63, 'CONSOLIDAÇÃO DA CONTRIBUIÇÃO DO PERÍODO - COFINS', 3, 'VL_TOT_CRED_DESC', 'Valor do crédito descontado, apurado no próprio período da escrituração', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M600', 'M', 2, 'M001', 63, 'CONSOLIDAÇÃO DA CONTRIBUIÇÃO DO PERÍODO - COFINS', 4, 'VL_TOT_CRED_DESC_ANT', 'Valor do crédito descontado, apurado em período de apuração anterior', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M600', 'M', 2, 'M001', 63, 'CONSOLIDAÇÃO DA CONTRIBUIÇÃO DO PERÍODO - COFINS', 5, 'VL_TOT_CONT_NC_DEV', 'Valor total da contribuição não cumulativa devida (02 - 03 - 04)', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M600', 'M', 2, 'M001', 63, 'CONSOLIDAÇÃO DA CONTRIBUIÇÃO DO PERÍODO - COFINS', 6, 'VL_RET_NC', 'Valor retido na fonte deduzido no período (não cumulativa)', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M600', 'M', 2, 'M001', 63, 'CONSOLIDAÇÃO DA CONTRIBUIÇÃO DO PERÍODO - COFINS', 7, 'VL_OUT_DED_NC', 'Outras deduções no período (não cumulativa)', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M600', 'M', 2, 'M001', 63, 'CONSOLIDAÇÃO DA CONTRIBUIÇÃO DO PERÍODO - COFINS', 8, 'VL_CONT_NC_REC', 'Valor da contribuição não cumulativa a recolher/pagar (05 - 06 - 07)', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M600', 'M', 2, 'M001', 63, 'CONSOLIDAÇÃO DA CONTRIBUIÇÃO DO PERÍODO - COFINS', 9, 'VL_TOT_CONT_CUM_PER', 'Valor total da contribuição cumulativa do período', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M600', 'M', 2, 'M001', 63, 'CONSOLIDAÇÃO DA CONTRIBUIÇÃO DO PERÍODO - COFINS', 10, 'VL_RET_CUM', 'Valor retido na fonte deduzido no período (cumulativa)', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M600', 'M', 2, 'M001', 63, 'CONSOLIDAÇÃO DA CONTRIBUIÇÃO DO PERÍODO - COFINS', 11, 'VL_OUT_DED_CUM', 'Outras deduções no período (cumulativa)', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M600', 'M', 2, 'M001', 63, 'CONSOLIDAÇÃO DA CONTRIBUIÇÃO DO PERÍODO - COFINS', 12, 'VL_CONT_CUM_REC', 'Valor da contribuição cumulativa a recolher/pagar (09 - 10 - 11)', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M600', 'M', 2, 'M001', 63, 'CONSOLIDAÇÃO DA CONTRIBUIÇÃO DO PERÍODO - COFINS', 13, 'VL_TOT_CONT_REC', 'Valor total da contribuição a recolher/pagar no período (08 + 12)', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL);
-- M605 CONTRIBUIÇÃO A RECOLHER - DETALHAMENTO POR CÓDIGO DE RECEITA - COFINS
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('M605', 'M', 3, 'M600', 64, 'CONTRIBUIÇÃO A RECOLHER - DETALHAMENTO POR CÓDIGO DE RECEITA - COFINS', 1, 'REG', 'Texto fixo contendo "M605"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('M605', 'M', 3, 'M600', 64, 'CONTRIBUIÇÃO A RECOLHER - DETALHAMENTO POR CÓDIGO DE RECEITA - COFINS', 2, 'NUM_CAMPO', 'Número do campo do registro de consolidação detalhado: 08 não cumulativa, 12 cumulativa', 'C', 2, 'S', NULL, 'O', NULL, '006', NULL),
('M605', 'M', 3, 'M600', 64, 'CONTRIBUIÇÃO A RECOLHER - DETALHAMENTO POR CÓDIGO DE RECEITA - COFINS', 3, 'COD_REC', 'Código da receita referente à contribuição a recolher', 'C', 6, 'S', NULL, 'O', NULL, '006', NULL),
('M605', 'M', 3, 'M600', 64, 'CONTRIBUIÇÃO A RECOLHER - DETALHAMENTO POR CÓDIGO DE RECEITA - COFINS', 4, 'VL_DEBITO', 'Valor do débito correspondente ao código da receita, conforme a DCTF', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL);
-- M610 DETALHAMENTO DA CONTRIBUIÇÃO DO PERÍODO - COFINS
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('M610', 'M', 3, 'M600', 65, 'DETALHAMENTO DA CONTRIBUIÇÃO DO PERÍODO - COFINS', 1, 'REG', 'Texto fixo contendo "M610"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('M610', 'M', 3, 'M600', 65, 'DETALHAMENTO DA CONTRIBUIÇÃO DO PERÍODO - COFINS', 2, 'COD_CONT', 'Código da contribuição social apurada no período (tabela 4.3.5)', 'C', 2, 'S', NULL, 'O', NULL, '006', NULL),
('M610', 'M', 3, 'M600', 65, 'DETALHAMENTO DA CONTRIBUIÇÃO DO PERÍODO - COFINS', 3, 'VL_REC_BRT', 'Valor da receita bruta', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M610', 'M', 3, 'M600', 65, 'DETALHAMENTO DA CONTRIBUIÇÃO DO PERÍODO - COFINS', 4, 'VL_BC_CONT', 'Valor da base de cálculo da contribuição, antes de ajustes', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M610', 'M', 3, 'M600', 65, 'DETALHAMENTO DA CONTRIBUIÇÃO DO PERÍODO - COFINS', 5, 'VL_AJUS_ACRES_BC_COFINS', 'Valor total dos ajustes de acréscimo da base de cálculo', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M610', 'M', 3, 'M600', 65, 'DETALHAMENTO DA CONTRIBUIÇÃO DO PERÍODO - COFINS', 6, 'VL_AJUS_REDUC_BC_COFINS', 'Valor total dos ajustes de redução da base de cálculo', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M610', 'M', 3, 'M600', 65, 'DETALHAMENTO DA CONTRIBUIÇÃO DO PERÍODO - COFINS', 7, 'VL_BC_CONT_AJUS', 'Valor da base de cálculo da contribuição, após os ajustes (04 + 05 - 06)', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M610', 'M', 3, 'M600', 65, 'DETALHAMENTO DA CONTRIBUIÇÃO DO PERÍODO - COFINS', 8, 'ALIQ_COFINS', 'Alíquota do COFINS (em percentual)', 'N', 8, 'N', 4, 'OC', NULL, '006', NULL),
('M610', 'M', 3, 'M600', 65, 'DETALHAMENTO DA CONTRIBUIÇÃO DO PERÍODO - COFINS', 9, 'QUANT_BC_COFINS', 'Quantidade - base de cálculo da COFINS', 'N', NULL, 'N', 3, 'OC', NULL, '006', NULL),
('M610', 'M', 3, 'M600', 65, 'DETALHAMENTO DA CONTRIBUIÇÃO DO PERÍODO - COFINS', 10, 'ALIQ_COFINS_QUANT', 'Alíquota da COFINS (em reais)', 'N', NULL, 'N', 4, 'OC', NULL, '006', NULL),
('M610', 'M', 3, 'M600', 65, 'DETALHAMENTO DA CONTRIBUIÇÃO DO PERÍODO - COFINS', 11, 'VL_CONT_APUR', 'Valor total da contribuição social apurada', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M610', 'M', 3, 'M600', 65, 'DETALHAMENTO DA CONTRIBUIÇÃO DO PERÍODO - COFINS', 12, 'VL_AJUS_ACRES', 'Valor total dos ajustes de acréscimo da contribuição', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M610', 'M', 3, 'M600', 65, 'DETALHAMENTO DA CONTRIBUIÇÃO DO PERÍODO - COFINS', 13, 'VL_AJUS_REDUC', 'Valor total dos ajustes de redução da contribuição', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M610', 'M', 3, 'M600', 65, 'DETALHAMENTO DA CONTRIBUIÇÃO DO PERÍODO - COFINS', 14, 'VL_CONT_DIFER', 'Valor da contribuição a diferir no período', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('M610', 'M', 3, 'M600', 65, 'DETALHAMENTO DA CONTRIBUIÇÃO DO PERÍODO - COFINS', 15, 'VL_CONT_DIFER_ANT', 'Valor da contribuição diferida em períodos anteriores', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('M610', 'M', 3, 'M600', 65, 'DETALHAMENTO DA CONTRIBUIÇÃO DO PERÍODO - COFINS', 16, 'VL_CONT_PER', 'Valor total da contribuição do período (11 + 12 - 13 - 14 + 15)', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL);
-- M615 AJUSTES DA BASE DE CÁLCULO DA CONTRIBUIÇÃO - COFINS
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('M615', 'M', 4, 'M610', 66, 'AJUSTES DA BASE DE CÁLCULO DA CONTRIBUIÇÃO - COFINS', 1, 'REG', 'Texto fixo contendo "M615"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('M615', 'M', 4, 'M610', 66, 'AJUSTES DA BASE DE CÁLCULO DA CONTRIBUIÇÃO - COFINS', 2, 'IND_AJ_BC', 'Indicador do tipo de ajuste da base de cálculo: 0 redução, 1 acréscimo', 'C', 1, 'S', NULL, 'O', NULL, '006', NULL),
('M615', 'M', 4, 'M610', 66, 'AJUSTES DA BASE DE CÁLCULO DA CONTRIBUIÇÃO - COFINS', 3, 'VL_AJ_BC', 'Valor do ajuste da base de cálculo', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M615', 'M', 4, 'M610', 66, 'AJUSTES DA BASE DE CÁLCULO DA CONTRIBUIÇÃO - COFINS', 4, 'COD_AJ_BC', 'Código do ajuste (tabela 4.3.18)', 'C', 2, 'S', NULL, 'O', NULL, '006', NULL),
('M615', 'M', 4, 'M610', 66, 'AJUSTES DA BASE DE CÁLCULO DA CONTRIBUIÇÃO - COFINS', 5, 'NUM_DOC', 'Número do processo, documento ou ato concessório ao qual o ajuste está vinculado', 'C', NULL, 'N', NULL, 'OC', NULL, '006', NULL),
('M615', 'M', 4, 'M610', 66, 'AJUSTES DA BASE DE CÁLCULO DA CONTRIBUIÇÃO - COFINS', 6, 'DESCR_AJ_BC', 'Descrição resumida do ajuste na base de cálculo', 'C', NULL, 'N', NULL, 'OC', NULL, '006', NULL),
('M615', 'M', 4, 'M610', 66, 'AJUSTES DA BASE DE CÁLCULO DA CONTRIBUIÇÃO - COFINS', 7, 'DT_REF', 'Data de referência do ajuste', 'N', 8, 'S', NULL, 'OC', NULL, '006', NULL),
('M615', 'M', 4, 'M610', 66, 'AJUSTES DA BASE DE CÁLCULO DA CONTRIBUIÇÃO - COFINS', 8, 'COD_CTA', 'Código da conta analítica contábil debitada/creditada', 'C', 255, 'N', NULL, 'OC', NULL, '006', NULL),
('M615', 'M', 4, 'M610', 66, 'AJUSTES DA BASE DE CÁLCULO DA CONTRIBUIÇÃO - COFINS', 9, 'CNPJ', 'CNPJ do estabelecimento a que se refere o ajuste', 'C', 14, 'S', NULL, 'O', NULL, '006', NULL),
('M615', 'M', 4, 'M610', 66, 'AJUSTES DA BASE DE CÁLCULO DA CONTRIBUIÇÃO - COFINS', 10, 'INFO_COMPL', 'Informação complementar do registro', 'C', NULL, 'N', NULL, 'OC', NULL, '006', NULL);
-- M620 AJUSTES DA CONTRIBUIÇÃO APURADA - COFINS
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('M620', 'M', 4, 'M610', 67, 'AJUSTES DA CONTRIBUIÇÃO APURADA - COFINS', 1, 'REG', 'Texto fixo contendo "M620"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('M620', 'M', 4, 'M610', 67, 'AJUSTES DA CONTRIBUIÇÃO APURADA - COFINS', 2, 'IND_AJ', 'Indicador do tipo de ajuste: 0 redução, 1 acréscimo', 'C', 1, 'S', NULL, 'O', NULL, '006', NULL),
('M620', 'M', 4, 'M610', 67, 'AJUSTES DA CONTRIBUIÇÃO APURADA - COFINS', 3, 'VL_AJ', 'Valor do ajuste', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M620', 'M', 4, 'M610', 67, 'AJUSTES DA CONTRIBUIÇÃO APURADA - COFINS', 4, 'COD_AJ', 'Código do ajuste (tabela 4.3.8)', 'C', 2, 'S', NULL, 'O', NULL, '006', NULL),
('M620', 'M', 4, 'M610', 67, 'AJUSTES DA CONTRIBUIÇÃO APURADA - COFINS', 5, 'NUM_DOC', 'Número do processo, documento ou ato concessório ao qual o ajuste está vinculado', 'C', NULL, 'N', NULL, 'OC', NULL, '006', NULL),
('M620', 'M', 4, 'M610', 67, 'AJUSTES DA CONTRIBUIÇÃO APURADA - COFINS', 6, 'DESCR_AJ', 'Descrição resumida do ajuste', 'C', NULL, 'N', NULL, 'OC', NULL, '006', NULL),
('M620', 'M', 4, 'M610', 67, 'AJUSTES DA CONTRIBUIÇÃO APURADA - COFINS', 7, 'DT_REF', 'Data de referência do ajuste', 'N', 8, 'S', NULL, 'OC', NULL, '006', NULL);
-- M625 DETALHAMENTO DOS AJUSTES DA CONTRIBUIÇÃO APURADA - COFINS
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('M625', 'M', 5, 'M620', 68, 'DETALHAMENTO DOS AJUSTES DA CONTRIBUIÇÃO APURADA - COFINS', 1, 'REG', 'Texto fixo contendo "M625"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('M625', 'M', 5, 'M620', 68, 'DETALHAMENTO DOS AJUSTES DA CONTRIBUIÇÃO APURADA - COFINS', 2, 'DET_VALOR_AJ', 'Detalhamento do valor da contribuição reduzida ou acrescida', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M625', 'M', 5, 'M620', 68, 'DETALHAMENTO DOS AJUSTES DA CONTRIBUIÇÃO APURADA - COFINS', 3, 'CST_COFINS', 'Código da situação tributária referente à operação detalhada', 'N', 2, 'S', NULL, 'OC', NULL, '006', NULL),
('M625', 'M', 5, 'M620', 68, 'DETALHAMENTO DOS AJUSTES DA CONTRIBUIÇÃO APURADA - COFINS', 4, 'DET_BC_CRED', 'Detalhamento da base de cálculo geradora do ajuste', 'N', NULL, 'N', 3, 'OC', NULL, '006', NULL),
('M625', 'M', 5, 'M620', 68, 'DETALHAMENTO DOS AJUSTES DA CONTRIBUIÇÃO APURADA - COFINS', 5, 'DET_ALIQ', 'Detalhamento da alíquota a que se refere o ajuste', 'N', 8, 'N', 4, 'OC', NULL, '006', NULL),
('M625', 'M', 5, 'M620', 68, 'DETALHAMENTO DOS AJUSTES DA CONTRIBUIÇÃO APURADA - COFINS', 6, 'DT_OPER_AJ', 'Data da operação a que se refere o ajuste', 'N', 8, 'S', NULL, 'O', NULL, '006', NULL),
('M625', 'M', 5, 'M620', 68, 'DETALHAMENTO DOS AJUSTES DA CONTRIBUIÇÃO APURADA - COFINS', 7, 'DESC_AJ', 'Descrição da operação a que se refere o valor', 'C', NULL, 'N', NULL, 'OC', NULL, '006', NULL),
('M625', 'M', 5, 'M620', 68, 'DETALHAMENTO DOS AJUSTES DA CONTRIBUIÇÃO APURADA - COFINS', 8, 'COD_CTA', 'Código da conta analítica contábil debitada/creditada', 'C', 255, 'N', NULL, 'OC', NULL, '006', NULL),
('M625', 'M', 5, 'M620', 68, 'DETALHAMENTO DOS AJUSTES DA CONTRIBUIÇÃO APURADA - COFINS', 9, 'INFO_COMPL', 'Informação complementar do registro', 'C', NULL, 'N', NULL, 'OC', NULL, '006', NULL);
-- M800 RECEITAS SEM CONTRIBUIÇÃO A PAGAR - COFINS
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('M800', 'M', 2, 'M001', 69, 'RECEITAS SEM CONTRIBUIÇÃO A PAGAR - COFINS', 1, 'REG', 'Texto fixo contendo "M800"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('M800', 'M', 2, 'M001', 69, 'RECEITAS SEM CONTRIBUIÇÃO A PAGAR - COFINS', 2, 'CST_COFINS', 'Código da situação tributária das receitas sem contribuição apurada a pagar', 'C', 2, 'S', NULL, 'O', NULL, '006', NULL),
('M800', 'M', 2, 'M001', 69, 'RECEITAS SEM CONTRIBUIÇÃO A PAGAR - COFINS', 3, 'VL_TOT_REC', 'Valor total da receita bruta no período', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M800', 'M', 2, 'M001', 69, 'RECEITAS SEM CONTRIBUIÇÃO A PAGAR - COFINS', 4, 'COD_CTA', 'Código da conta analítica contábil debitada/creditada', 'C', 255, 'N', NULL, 'OC', NULL, '006', NULL),
('M800', 'M', 2, 'M001', 69, 'RECEITAS SEM CONTRIBUIÇÃO A PAGAR - COFINS', 5, 'DESC_COMPL', 'Descrição complementar da natureza da receita', 'C', NULL, 'N', NULL, 'OC', NULL, '006', NULL);
-- M810 DETALHAMENTO DAS RECEITAS SEM CONTRIBUIÇÃO A PAGAR - COFINS
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('M810', 'M', 3, 'M800', 70, 'DETALHAMENTO DAS RECEITAS SEM CONTRIBUIÇÃO A PAGAR - COFINS', 1, 'REG', 'Texto fixo contendo "M810"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('M810', 'M', 3, 'M800', 70, 'DETALHAMENTO DAS RECEITAS SEM CONTRIBUIÇÃO A PAGAR - COFINS', 2, 'NAT_REC', 'Natureza da receita (tabelas 4.3.10 a 4.3.16)', 'C', 3, 'S', NULL, 'O', NULL, '006', NULL),
('M810', 'M', 3, 'M800', 70, 'DETALHAMENTO DAS RECEITAS SEM CONTRIBUIÇÃO A PAGAR - COFINS', 3, 'VL_REC', 'Valor da receita bruta no período relativo à natureza da receita', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('M810', 'M', 3, 'M800', 70, 'DETALHAMENTO DAS RECEITAS SEM CONTRIBUIÇÃO A PAGAR - COFINS', 4, 'COD_CTA', 'Código da conta analítica contábil debitada/creditada', 'C', 255, 'N', NULL, 'OC', NULL, '006', NULL),
('M810', 'M', 3, 'M800', 70, 'DETALHAMENTO DAS RECEITAS SEM CONTRIBUIÇÃO A PAGAR - COFINS', 5, 'DESC_COMPL', 'Descrição complementar da natureza da receita', 'C', NULL, 'N', NULL, 'OC', NULL, '006', NULL);
-- M990 ENCERRAMENTO DO BLOCO M
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('M990', 'M', 1, '0000', 71, 'ENCERRAMENTO DO BLOCO M', 1, 'REG', 'Texto fixo contendo "M990"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('M990', 'M', 1, '0000', 71, 'ENCERRAMENTO DO BLOCO M', 2, 'QTD_LIN_M', 'Quantidade total de linhas do Bloco M', 'N', NULL, 'N', NULL, 'O', NULL, '006', NULL);
-- 1001 ABERTURA DO BLOCO 1
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('1001', '1', 1, '0000', 72, 'ABERTURA DO BLOCO 1', 1, 'REG', 'Texto fixo contendo "1001"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('1001', '1', 1, '0000', 72, 'ABERTURA DO BLOCO 1', 2, 'IND_MOV', 'Indicador de movimento: 0 - Bloco com dados informados; 1 - Bloco sem dados informados', 'N', 1, 'S', NULL, 'O', NULL, '006', NULL);
-- 1100 CONTROLE DE CRÉDITOS FISCAIS - PIS/PASEP
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('1100', '1', 2, '1001', 73, 'CONTROLE DE CRÉDITOS FISCAIS - PIS/PASEP', 1, 'REG', 'Texto fixo contendo "1100"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('1100', '1', 2, '1001', 73, 'CONTROLE DE CRÉDITOS FISCAIS - PIS/PASEP', 2, 'PER_APU_CRED', 'Período de apuração do crédito (MM/AAAA)', 'N', 6, 'S', NULL, 'O', NULL, '006', NULL),
('1100', '1', 2, '1001', 73, 'CONTROLE DE CRÉDITOS FISCAIS - PIS/PASEP', 3, 'ORIG_CRED', 'Indicador da origem do crédito: 01 operações próprias, 02 transferido por pessoa jurídica sucedida', 'N', 2, 'S', NULL, 'O', NULL, '006', NULL),
('1100', '1', 2, '1001', 73, 'CONTROLE DE CRÉDITOS FISCAIS - PIS/PASEP', 4, 'CNPJ_SUC', 'CNPJ da pessoa jurídica cedente do crédito', 'C', 14, 'S', NULL, 'OC', NULL, '006', NULL),
('1100', '1', 2, '1001', 73, 'CONTROLE DE CRÉDITOS FISCAIS - PIS/PASEP', 5, 'COD_CRED', 'Código do tipo do crédito (tabela 4.3.6)', 'N', 3, 'S', NULL, 'O', NULL, '006', NULL),
('1100', '1', 2, '1001', 73, 'CONTROLE DE CRÉDITOS FISCAIS - PIS/PASEP', 6, 'VL_CRED_APU', 'Valor total do crédito apurado na escrituração de período anterior', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('1100', '1', 2, '1001', 73, 'CONTROLE DE CRÉDITOS FISCAIS - PIS/PASEP', 7, 'VL_CRED_EXT_APU', 'Valor de crédito extemporâneo apurado, referente a período anterior', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('1100', '1', 2, '1001', 73, 'CONTROLE DE CRÉDITOS FISCAIS - PIS/PASEP', 8, 'VL_TOT_CRED_APU', 'Valor total do crédito apurado (06 + 07)', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('1100', '1', 2, '1001', 73, 'CONTROLE DE CRÉDITOS FISCAIS - PIS/PASEP', 9, 'VL_CRED_DESC_PA_ANT', 'Valor do crédito utilizado mediante desconto, em períodos anteriores', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('1100', '1', 2, '1001', 73, 'CONTROLE DE CRÉDITOS FISCAIS - PIS/PASEP', 10, 'VL_CRED_PER_PA_ANT', 'Valor do crédito utilizado mediante pedido de ressarcimento, em períodos anteriores', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('1100', '1', 2, '1001', 73, 'CONTROLE DE CRÉDITOS FISCAIS - PIS/PASEP', 11, 'VL_CRED_DCOMP_PA_ANT', 'Valor do crédito utilizado mediante declaração de compensação, em períodos anteriores', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('1100', '1', 2, '1001', 73, 'CONTROLE DE CRÉDITOS FISCAIS - PIS/PASEP', 12, 'SD_CRED_DISP_EFD', 'Saldo do crédito disponível para utilização neste período (08 - 09 - 10 - 11)', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('1100', '1', 2, '1001', 73, 'CONTROLE DE CRÉDITOS FISCAIS - PIS/PASEP', 13, 'VL_CRED_DESC_EFD', 'Valor do crédito descontado neste período de escrituração', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('1100', '1', 2, '1001', 73, 'CONTROLE DE CRÉDITOS FISCAIS - PIS/PASEP', 14, 'VL_CRED_PER_EFD', 'Valor do crédito objeto de pedido de ressarcimento neste período', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('1100', '1', 2, '1001', 73, 'CONTROLE DE CRÉDITOS FISCAIS - PIS/PASEP', 15, 'VL_CRED_DCOMP_EFD', 'Valor do crédito utilizado mediante declaração de compensação neste período', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('1100', '1', 2, '1001', 73, 'CONTROLE DE CRÉDITOS FISCAIS - PIS/PASEP', 16, 'VL_CRED_TRANS', 'Valor do crédito transferido em evento de cisão, fusão ou incorporação', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('1100', '1', 2, '1001', 73, 'CONTROLE DE CRÉDITOS FISCAIS - PIS/PASEP', 17, 'VL_CRED_OUT', 'Valor do crédito utilizado por outras formas', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('1100', '1', 2, '1001', 73, 'CONTROLE DE CRÉDITOS FISCAIS - PIS/PASEP', 18, 'SLD_CRED_FIM', 'Saldo de créditos a utilizar em período de apuração futuro (12 - 13 - 14 - 15 - 16 - 17)', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL);
-- 1300 CONTROLE DOS VALORES RETIDOS NA FONTE - PIS/PASEP
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('1300', '1', 2, '1001', 74, 'CONTROLE DOS VALORES RETIDOS NA FONTE - PIS/PASEP', 1, 'REG', 'Texto fixo contendo "1300"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('1300', '1', 2, '1001', 74, 'CONTROLE DOS VALORES RETIDOS NA FONTE - PIS/PASEP', 2, 'IND_NAT_RET', 'Indicador de natureza da retenção na fonte', 'N', 2, 'S', NULL, 'O', NULL, '006', NULL),
('1300', '1', 2, '1001', 74, 'CONTROLE DOS VALORES RETIDOS NA FONTE - PIS/PASEP', 3, 'PR_REC_RET', 'Período do recebimento e da retenção (MM/AAAA)', 'N', 6, 'S', NULL, 'O', NULL, '006', NULL),
('1300', '1', 2, '1001', 74, 'CONTROLE DOS VALORES RETIDOS NA FONTE - PIS/PASEP', 4, 'VL_RET_APU', 'Valor total da retenção', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('1300', '1', 2, '1001', 74, 'CONTROLE DOS VALORES RETIDOS NA FONTE - PIS/PASEP', 5, 'VL_RET_DED', 'Valor da retenção deduzida da contribuição devida no período e em períodos anteriores', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('1300', '1', 2, '1001', 74, 'CONTROLE DOS VALORES RETIDOS NA FONTE - PIS/PASEP', 6, 'VL_RET_PER', 'Valor da retenção utilizada mediante pedido de restituição', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('1300', '1', 2, '1001', 74, 'CONTROLE DOS VALORES RETIDOS NA FONTE - PIS/PASEP', 7, 'VL_RET_DCOMP', 'Valor da retenção utilizada mediante declaração de compensação', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('1300', '1', 2, '1001', 74, 'CONTROLE DOS VALORES RETIDOS NA FONTE - PIS/PASEP', 8, 'SLD_RET', 'Saldo de retenção a utilizar em períodos de apuração futuros (04 - 05 - 06 - 07)', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL);
-- 1500 CONTROLE DE CRÉDITOS FISCAIS - COFINS
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('1500', '1', 2, '1001', 75, 'CONTROLE DE CRÉDITOS FISCAIS - COFINS', 1, 'REG', 'Texto fixo contendo "1500"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('1500', '1', 2, '1001', 75, 'CONTROLE DE CRÉDITOS FISCAIS - COFINS', 2, 'PER_APU_CRED', 'Período de apuração do crédito (MM/AAAA)', 'N', 6, 'S', NULL, 'O', NULL, '006', NULL),
('1500', '1', 2, '1001', 75, 'CONTROLE DE CRÉDITOS FISCAIS - COFINS', 3, 'ORIG_CRED', 'Indicador da origem do crédito: 01 operações próprias, 02 transferido por pessoa jurídica sucedida', 'N', 2, 'S', NULL, 'O', NULL, '006', NULL),
('1500', '1', 2, '1001', 75, 'CONTROLE DE CRÉDITOS FISCAIS - COFINS', 4, 'CNPJ_SUC', 'CNPJ da pessoa jurídica cedente do crédito', 'C', 14, 'S', NULL, 'OC', NULL, '006', NULL),
('1500', '1', 2, '1001', 75, 'CONTROLE DE CRÉDITOS FISCAIS - COFINS', 5, 'COD_CRED', 'Código do tipo do crédito (tabela 4.3.6)', 'N', 3, 'S', NULL, 'O', NULL, '006', NULL),
('1500', '1', 2, '1001', 75, 'CONTROLE DE CRÉDITOS FISCAIS - COFINS', 6, 'VL_CRED_APU', 'Valor total do crédito apurado na escrituração de período anterior', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('1500', '1', 2, '1001', 75, 'CONTROLE DE CRÉDITOS FISCAIS - COFINS', 7, 'VL_CRED_EXT_APU', 'Valor de crédito extemporâneo apurado, referente a período anterior', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('1500', '1', 2, '1001', 75, 'CONTROLE DE CRÉDITOS FISCAIS - COFINS', 8, 'VL_TOT_CRED_APU', 'Valor total do crédito apurado (06 + 07)', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('1500', '1', 2, '1001', 75, 'CONTROLE DE CRÉDITOS FISCAIS - COFINS', 9, 'VL_CRED_DESC_PA_ANT', 'Valor do crédito utilizado mediante desconto, em períodos anteriores', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('1500', '1', 2, '1001', 75, 'CONTROLE DE CRÉDITOS FISCAIS - COFINS', 10, 'VL_CRED_PER_PA_ANT', 'Valor do crédito utilizado mediante pedido de ressarcimento, em períodos anteriores', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('1500', '1', 2, '1001', 75, 'CONTROLE DE CRÉDITOS FISCAIS - COFINS', 11, 'VL_CRED_DCOMP_PA_ANT', 'Valor do crédito utilizado mediante declaração de compensação, em períodos anteriores', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('1500', '1', 2, '1001', 75, 'CONTROLE DE CRÉDITOS FISCAIS - COFINS', 12, 'SD_CRED_DISP_EFD', 'Saldo do crédito disponível para utilização neste período (08 - 09 - 10 - 11)', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('1500', '1', 2, '1001', 75, 'CONTROLE DE CRÉDITOS FISCAIS - COFINS', 13, 'VL_CRED_DESC_EFD', 'Valor do crédito descontado neste período de escrituração', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('1500', '1', 2, '1001', 75, 'CONTROLE DE CRÉDITOS FISCAIS - COFINS', 14, 'VL_CRED_PER_EFD', 'Valor do crédito objeto de pedido de ressarcimento neste período', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('1500', '1', 2, '1001', 75, 'CONTROLE DE CRÉDITOS FISCAIS - COFINS', 15, 'VL_CRED_DCOMP_EFD', 'Valor do crédito utilizado mediante declaração de compensação neste período', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('1500', '1', 2, '1001', 75, 'CONTROLE DE CRÉDITOS FISCAIS - COFINS', 16, 'VL_CRED_TRANS', 'Valor do crédito transferido em evento de cisão, fusão ou incorporação', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('1500', '1', 2, '1001', 75, 'CONTROLE DE CRÉDITOS FISCAIS - COFINS', 17, 'VL_CRED_OUT', 'Valor do crédito utilizado por outras formas', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL),
('1500', '1', 2, '1001', 75, 'CONTROLE DE CRÉDITOS FISCAIS - COFINS', 18, 'SLD_CRED_FIM', 'Saldo de créditos a utilizar em período de apuração futuro (12 - 13 - 14 - 15 - 16 - 17)', 'N', NULL, 'N', 2, 'OC', NULL, '006', NULL);
-- 1700 CONTROLE DOS VALORES RETIDOS NA FONTE - COFINS
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('1700', '1', 2, '1001', 76, 'CONTROLE DOS VALORES RETIDOS NA FONTE - COFINS', 1, 'REG', 'Texto fixo contendo "1700"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('1700', '1', 2, '1001', 76, 'CONTROLE DOS VALORES RETIDOS NA FONTE - COFINS', 2, 'IND_NAT_RET', 'Indicador de natureza da retenção na fonte', 'N', 2, 'S', NULL, 'O', NULL, '006', NULL),
('1700', '1', 2, '1001', 76, 'CONTROLE DOS VALORES RETIDOS NA FONTE - COFINS', 3, 'PR_REC_RET', 'Período do recebimento e da retenção (MM/AAAA)', 'N', 6, 'S', NULL, 'O', NULL, '006', NULL),
('1700', '1', 2, '1001', 76, 'CONTROLE DOS VALORES RETIDOS NA FONTE - COFINS', 4, 'VL_RET_APU', 'Valor total da retenção', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('1700', '1', 2, '1001', 76, 'CONTROLE DOS VALORES RETIDOS NA FONTE - COFINS', 5, 'VL_RET_DED', 'Valor da retenção deduzida da contribuição devida no período e em períodos anteriores', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('1700', '1', 2, '1001', 76, 'CONTROLE DOS VALORES RETIDOS NA FONTE - COFINS', 6, 'VL_RET_PER', 'Valor da retenção utilizada mediante pedido de restituição', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('1700', '1', 2, '1001', 76, 'CONTROLE DOS VALORES RETIDOS NA FONTE - COFINS', 7, 'VL_RET_DCOMP', 'Valor da retenção utilizada mediante declaração de compensação', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL),
('1700', '1', 2, '1001', 76, 'CONTROLE DOS VALORES RETIDOS NA FONTE - COFINS', 8, 'SLD_RET', 'Saldo de retenção a utilizar em períodos de apuração futuros (04 - 05 - 06 - 07)', 'N', NULL, 'N', 2, 'O', NULL, '006', NULL);
-- 1990 ENCERRAMENTO DO BLOCO 1
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('1990', '1', 1, '0000', 77, 'ENCERRAMENTO DO BLOCO 1', 1, 'REG', 'Texto fixo contendo "1990"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('1990', '1', 1, '0000', 77, 'ENCERRAMENTO DO BLOCO 1', 2, 'QTD_LIN_1', 'Quantidade total de linhas do Bloco 1', 'N', NULL, 'N', NULL, 'O', NULL, '006', NULL);
-- 9001 ABERTURA DO BLOCO 9
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('9001', '9', 1, '0000', 78, 'ABERTURA DO BLOCO 9', 1, 'REG', 'Texto fixo contendo "9001"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('9001', '9', 1, '0000', 78, 'ABERTURA DO BLOCO 9', 2, 'IND_MOV', 'Indicador de movimento: 0- Bloco com dados informados; 1- Bloco sem dados informados.', 'N', 1, 'S', NULL, 'O', NULL, '006', NULL);
-- 9900 REGISTROS DO ARQUIVO
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('9900', '9', 2, '9001', 79, 'REGISTROS DO ARQUIVO', 1, 'REG', 'Texto fixo contendo "9900"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('9900', '9', 2, '9001', 79, 'REGISTROS DO ARQUIVO', 2, 'REG_BLC', 'Registro que será totalizado no próximo campo.', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('9900', '9', 2, '9001', 79, 'REGISTROS DO ARQUIVO', 3, 'QTD_REG_BLC', 'Total de registros do tipo informado no campo anterior.', 'N', NULL, 'N', NULL, 'O', NULL, '006', NULL);
-- 9990 ENCERRAMENTO DO BLOCO 9
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('9990', '9', 1, '0000', 80, 'ENCERRAMENTO DO BLOCO 9', 1, 'REG', 'Texto fixo contendo "9990"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('9990', '9', 1, '0000', 80, 'ENCERRAMENTO DO BLOCO 9', 2, 'QTD_LIN_9', 'Quantidade total de linhas do Bloco 9.', 'N', NULL, 'N', NULL, 'O', NULL, '006', NULL);
-- 9999 ENCERRAMENTO DO ARQUIVO DIGITAL
INSERT INTO `${DB_PREFIX}_principal`.`sped_contrib_leiaute` (`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`) VALUES
('9999', '9', 0, NULL, 81, 'ENCERRAMENTO DO ARQUIVO DIGITAL', 1, 'REG', 'Texto fixo contendo "9999"', 'C', 4, 'N', NULL, 'O', NULL, '006', NULL),
('9999', '9', 0, NULL, 81, 'ENCERRAMENTO DO ARQUIVO DIGITAL', 2, 'QTD_LIN', 'Quantidade total de linhas do arquivo digital.', 'N', NULL, 'N', NULL, 'O', NULL, '006', NULL);
