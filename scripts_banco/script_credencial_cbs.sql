-- ==============================================================================
-- Contábil e Escrita > Créditos de CBS/IBS > Configurar: credencial real da Receita e validação da integração da CBS
-- (etapa 0 da Apuração Assistida da CBS, services/fiscal/credencial_cbs). Decisões aprovadas em 22/12/2026
-- (docs/fiscal/credencial_cbs.md).
--
-- Banco alvo: MySQL 5.6+ — troque ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad).
-- Reexecutável: CREATE TABLE IF NOT EXISTS e colunas conferidas no information_schema.
--
-- Depende de script_creditos_ibscbs.sql (credito_ibscbs_configuracao) e script_painel_cbs.sql (colunas da recusa), já
-- aplicados.
--
-- O que faz (${DB_PREFIX}_principal):
--   1. colunas em credito_ibscbs_configuracao: o último "Testar credencial" (CREDENCIAL_TESTADA_EM, CREDENCIAL_TESTE e
--      CREDENCIAL_TESTE_MENSAGEM), a validade da credencial quando a Receita informar (CREDENCIAL_VALIDADE) e o dia do
--      aviso já enviado para ela (CREDENCIAL_VALIDADE_AVISADA), e quem e quando confirmou a troca para a Produção
--      (PRODUCAO_CONFIRMADA_EM e PRODUCAO_CONFIRMADA_POR);
--   2. tabela cbs_validacao: cada "Validar integração" (só supervisor, só produção restrita), por raiz de CNPJ;
--   3. tabela cbs_validacao_passo: os passos da validação (token, créditos, débitos, pagamentos, recolhimentos, DARF do
--      período e DARF das notas do fornecedor), com tempos, tíquete, status HTTP, mensagem e o JSON bruto da resposta
--      (sem token e sem URL assinada), chave única validação + passo.
--
-- Impacto no SAX desktop: nenhum. O desktop não lê as tabelas nem as colunas novas (todas aceitam nulo). Sem chave
-- estrangeira com o que o desktop grava.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- 1. Teste da credencial, validade e confirmação da produção (por raiz de CNPJ)
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'credito_ibscbs_configuracao');

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'credito_ibscbs_configuracao' AND COLUMN_NAME = 'CREDENCIAL_TESTADA_EM');
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`credito_ibscbs_configuracao` ADD COLUMN `CREDENCIAL_TESTADA_EM` datetime DEFAULT NULL COMMENT ''Quando a credencial gravada foi testada pela última vez (só o token, sem gastar a cota)''',
  'SELECT ''credito_ibscbs_configuracao.CREDENCIAL_TESTADA_EM já existe (ou a tabela não existe)'' AS aviso');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'credito_ibscbs_configuracao' AND COLUMN_NAME = 'CREDENCIAL_TESTE');
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`credito_ibscbs_configuracao` ADD COLUMN `CREDENCIAL_TESTE` enum(''ACEITA'',''RECUSADA'',''SEM_RESPOSTA'') DEFAULT NULL COMMENT ''Resultado do último teste: aceita, recusada pela Receita ou sem resposta (fora do ar, tempo esgotado ou busca desligada)''',
  'SELECT ''credito_ibscbs_configuracao.CREDENCIAL_TESTE já existe (ou a tabela não existe)'' AS aviso');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'credito_ibscbs_configuracao' AND COLUMN_NAME = 'CREDENCIAL_TESTE_MENSAGEM');
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`credito_ibscbs_configuracao` ADD COLUMN `CREDENCIAL_TESTE_MENSAGEM` varchar(400) DEFAULT NULL COMMENT ''Mensagem do último teste (sem o segredo)''',
  'SELECT ''credito_ibscbs_configuracao.CREDENCIAL_TESTE_MENSAGEM já existe (ou a tabela não existe)'' AS aviso');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'credito_ibscbs_configuracao' AND COLUMN_NAME = 'CREDENCIAL_VALIDADE');
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`credito_ibscbs_configuracao` ADD COLUMN `CREDENCIAL_VALIDADE` date DEFAULT NULL COMMENT ''Validade da credencial, quando a Receita informar (nulo = não informada)''',
  'SELECT ''credito_ibscbs_configuracao.CREDENCIAL_VALIDADE já existe (ou a tabela não existe)'' AS aviso');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'credito_ibscbs_configuracao' AND COLUMN_NAME = 'CREDENCIAL_VALIDADE_AVISADA');
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`credito_ibscbs_configuracao` ADD COLUMN `CREDENCIAL_VALIDADE_AVISADA` date DEFAULT NULL COMMENT ''Validade já avisada no sino (um aviso por validade, 15 dias antes)''',
  'SELECT ''credito_ibscbs_configuracao.CREDENCIAL_VALIDADE_AVISADA já existe (ou a tabela não existe)'' AS aviso');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'credito_ibscbs_configuracao' AND COLUMN_NAME = 'PRODUCAO_CONFIRMADA_EM');
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`credito_ibscbs_configuracao` ADD COLUMN `PRODUCAO_CONFIRMADA_EM` datetime DEFAULT NULL COMMENT ''Quando a troca para a Produção da Receita foi confirmada (aviso da produção beta)''',
  'SELECT ''credito_ibscbs_configuracao.PRODUCAO_CONFIRMADA_EM já existe (ou a tabela não existe)'' AS aviso');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'credito_ibscbs_configuracao' AND COLUMN_NAME = 'PRODUCAO_CONFIRMADA_POR');
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`credito_ibscbs_configuracao` ADD COLUMN `PRODUCAO_CONFIRMADA_POR` int(10) DEFAULT NULL COMMENT ''cad_vend.CODIGO de quem confirmou a Produção''',
  'SELECT ''credito_ibscbs_configuracao.PRODUCAO_CONFIRMADA_POR já existe (ou a tabela não existe)'' AS aviso');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- 2. Validação da integração (uma por vez por raiz de CNPJ)
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`cbs_validacao` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CNPJ_BASE` char(8) NOT NULL COMMENT 'Raiz do CNPJ validada',
  `AMBIENTE` enum('PRODUCAO','PRODUCAO_RESTRITA') NOT NULL DEFAULT 'PRODUCAO_RESTRITA',
  `SITUACAO` enum('EM_ANDAMENTO','CONCLUIDA','COM_FALHAS') NOT NULL DEFAULT 'EM_ANDAMENTO',
  `INICIADA_EM` datetime NOT NULL,
  `INICIADA_POR` int(10) DEFAULT NULL COMMENT 'cad_vend.CODIGO (supervisor ou acesso restrito)',
  `CONCLUIDA_EM` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_CBS_VALIDACAO_BASE` (`CNPJ_BASE`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SAX Web: validação da integração da CBS com a Receita (produção restrita)';

-- 3. Passos da validação, com o JSON bruto de cada resposta (sem token e sem URL assinada)
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`cbs_validacao_passo` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `VALIDACAO_ID` int(10) NOT NULL COMMENT 'cbs_validacao.ID',
  `PASSO` varchar(30) NOT NULL COMMENT 'token, creditos, debitos, pagamentos, recolhimentos, darf_pcont ou darf_rad',
  `SITUACAO` enum('PENDENTE','EM_ANDAMENTO','OK','FALHOU','PULADO') NOT NULL DEFAULT 'PENDENTE',
  `INICIO` datetime DEFAULT NULL,
  `FIM` datetime DEFAULT NULL,
  `SEGUNDOS` int(10) DEFAULT NULL COMMENT 'Fim menos início',
  `ESTIMADO_SEGUNDOS` int(10) DEFAULT NULL COMMENT 'Tempo estimado informado pela Receita (tEASegundos)',
  `REGISTRO_ID` int(10) DEFAULT NULL COMMENT 'Busca ou DARF criado pelo passo (credito_ibscbs_consulta, debito_cbs_consulta, cbs_pagamento_consulta ou cbs_darf)',
  `TIQUETE` varchar(100) DEFAULT NULL,
  `HTTP` int(10) DEFAULT NULL COMMENT 'Status HTTP da resposta da Receita',
  `MENSAGEM` varchar(400) DEFAULT NULL,
  `RESPOSTA` mediumtext COMMENT 'JSON bruto baixado da Receita (cortado em 4 MB), sem token e sem URL assinada',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_CBS_VALIDACAO_PASSO` (`VALIDACAO_ID`,`PASSO`),
  KEY `IDX_CBS_VALIDACAO_PASSO_TIQUETE` (`TIQUETE`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SAX Web: passos da validação da integração da CBS';
