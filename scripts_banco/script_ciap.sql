-- ==============================================================================
-- CIAP (credito do ICMS do ativo imobilizado) no SAX Web, com o bloco G do SPED Fiscal (etapa 4a; 22/12/2026)
-- Sem chamado: Refatoracao: CIAP e bloco G no SAX Web
-- Banco Alvo: MySQL 5.6+ - substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Regras e decisoes: docs/sped_fiscal/ciap.md
--
--   prod_ciap (sped_efd; bens, a mesma tabela do desktop)
--     COD_BEM          codigo individual do bem no arquivo (0300 e G125): P + produto no primeiro bem do produto na
--                      empresa (o codigo que o desktop usava) e P + produto + hifen + ID nos demais
--     DATA_ENTRADA     data de entrada da nota: a apropriacao comeca neste mes
--     data vazia passa a ser NULL (era 0000-00-00), quantidade com mais casas inteiras
--     chave unica por item da nota (antes: produto + chave, que recusava dois itens do mesmo produto) e indices
--     data e fornecedor em branco preenchidos pela nota do faturamento
--     centro de custo e plano financeiro que nao existem mais viram NULL
--   mvto_ciap (sped_efd; parcelas e baixas, a mesma tabela do desktop)
--     ID_CIAP          bem da parcela (0 = gravada pelo desktop, ligada pelo produto e pela nota)
--     ID_GERACAO       geracao transmitida do SPED Fiscal do SAX Web que usou a parcela (NULL = nao usada)
--     TOTAL_SAIDAS     total das saidas do mes (denominador do indice)
--     totais do mes com mais casas inteiras (iam so ate 99.999.999,99) e indice com 8 casas (a do G110)
--   empresa_parametros (principal)
--     sped_ajuste_ciap codigo do ajuste (E111) com que o credito do CIAP entra na apuracao do ICMS
--   permissoes_item (principal)
--     399 - CIAP movimentacao ao lado do 398: as funcoes 399.01 a 399.06 ja existiam, mas o item nao estava na
--                      arvore e ninguem conseguia libera-las (nenhum usuario recebe a permissao aqui)
--
-- Impacto no SAX desktop: nenhum na estrutura (colunas novas com valor padrao, a tela do CIAP continua gravando).
-- Os bens e as parcelas devem passar a ser controlados so pelo SAX Web. Reexecutavel.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_sped_efd`;

-- ADICIONANDO CAMPO COD_BEM EM PROD_CIAP
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_sped_efd' AND TABLE_NAME = 'prod_ciap' AND COLUMN_NAME = 'COD_BEM');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_sped_efd`.`prod_ciap` ADD COLUMN `COD_BEM` VARCHAR(60) DEFAULT NULL COMMENT ''Codigo individual do bem no SPED (0300 e G125)''',
  'SELECT ''COD_BEM: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- ADICIONANDO CAMPO DATA_ENTRADA EM PROD_CIAP
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_sped_efd' AND TABLE_NAME = 'prod_ciap' AND COLUMN_NAME = 'DATA_ENTRADA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_sped_efd`.`prod_ciap` ADD COLUMN `DATA_ENTRADA` DATE DEFAULT NULL COMMENT ''Data de entrada da nota, mes em que comeca a apropriacao''',
  'SELECT ''DATA_ENTRADA: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- LIMPANDO DATA DE EMISSAO ZERADA EM PROD_CIAP
UPDATE `${DB_PREFIX}_sped_efd`.`prod_ciap` SET `DATA_EMISSAO` = NULL WHERE `DATA_EMISSAO` < '1000-01-01';

-- LIMPANDO DATA DE CADASTRO ZERADA EM PROD_CIAP
UPDATE `${DB_PREFIX}_sped_efd`.`prod_ciap` SET `DATA_CADASTRO` = NULL WHERE `DATA_CADASTRO` < '1000-01-01';

-- ALTERANDO CAMPO DATA_EMISSAO EM PROD_CIAP
ALTER TABLE `${DB_PREFIX}_sped_efd`.`prod_ciap` MODIFY COLUMN `DATA_EMISSAO` DATE DEFAULT NULL COMMENT 'Data emissao da nota, aquisicao do produto';

-- ALTERANDO CAMPO DATA_CADASTRO EM PROD_CIAP
ALTER TABLE `${DB_PREFIX}_sped_efd`.`prod_ciap` MODIFY COLUMN `DATA_CADASTRO` DATE DEFAULT NULL COMMENT 'Data da geracao deste registro';

-- ALTERANDO CAMPO QUANTIDADE EM PROD_CIAP
ALTER TABLE `${DB_PREFIX}_sped_efd`.`prod_ciap` MODIFY COLUMN `QUANTIDADE` DECIMAL(15,6) DEFAULT '0.000000';

-- PREENCHENDO DATA DE EMISSAO DOS BENS DO CIAP PELA NOTA
UPDATE `${DB_PREFIX}_sped_efd`.`prod_ciap` b JOIN `${DB_PREFIX}_principal`.`cad_nf` n ON n.CODIGO = b.ID_NOTA AND n.FILIAL = b.FILIAL AND n.NUMERO_NF = b.NUMERO_NF SET b.DATA_EMISSAO = n.DATA_EMISSAO WHERE b.DATA_EMISSAO IS NULL AND n.DATA_EMISSAO > '1000-01-01';

-- PREENCHENDO DATA DE ENTRADA DOS BENS DO CIAP PELA NOTA
UPDATE `${DB_PREFIX}_sped_efd`.`prod_ciap` b JOIN `${DB_PREFIX}_principal`.`cad_nf` n ON n.CODIGO = b.ID_NOTA AND n.FILIAL = b.FILIAL AND n.NUMERO_NF = b.NUMERO_NF SET b.DATA_ENTRADA = n.DATA_SAIDA_ENTRADA WHERE b.DATA_ENTRADA IS NULL AND n.DATA_SAIDA_ENTRADA > '1000-01-01';

-- PREENCHENDO DATA DE ENTRADA DOS BENS DO CIAP SEM NOTA
UPDATE `${DB_PREFIX}_sped_efd`.`prod_ciap` SET DATA_ENTRADA = DATA_EMISSAO WHERE DATA_ENTRADA IS NULL AND DATA_EMISSAO IS NOT NULL;

-- PREENCHENDO FORNECEDOR DOS BENS DO CIAP PELA NOTA
UPDATE `${DB_PREFIX}_sped_efd`.`prod_ciap` b JOIN `${DB_PREFIX}_principal`.`cad_nf` n ON n.CODIGO = b.ID_NOTA AND n.FILIAL = b.FILIAL AND n.NUMERO_NF = b.NUMERO_NF SET b.ID_FORNECEDOR = n.CODIGO_CLI_FOR WHERE IFNULL(b.ID_FORNECEDOR, 0) = 0 AND n.CLI_FOR = 'F';

-- LIMPANDO CENTRO DE CUSTO INEXISTENTE EM PROD_CIAP
UPDATE `${DB_PREFIX}_sped_efd`.`prod_ciap` b LEFT JOIN `${DB_PREFIX}_principal`.`centro_custo` c ON c.CODIGO = b.ID_CENTROCUSTO SET b.ID_CENTROCUSTO = NULL WHERE b.ID_CENTROCUSTO > 0 AND c.CODIGO IS NULL;

-- LIMPANDO PLANO FINANCEIRO INEXISTENTE EM PROD_CIAP
UPDATE `${DB_PREFIX}_sped_efd`.`prod_ciap` b LEFT JOIN `${DB_PREFIX}_principal`.`plano_financeiro` c ON c.CODIGO = b.ID_PLANOFINANCEIRO SET b.ID_PLANOFINANCEIRO = NULL WHERE b.ID_PLANOFINANCEIRO > 0 AND c.CODIGO IS NULL;

-- PREENCHENDO CODIGO INDIVIDUAL DOS BENS DO CIAP
UPDATE `${DB_PREFIX}_sped_efd`.`prod_ciap` b JOIN (SELECT FILIAL, ID_PRODUTO, MIN(ID) ID FROM `${DB_PREFIX}_sped_efd`.`prod_ciap` GROUP BY FILIAL, ID_PRODUTO) p ON p.FILIAL = b.FILIAL AND p.ID_PRODUTO = b.ID_PRODUTO SET b.COD_BEM = IF(b.ID = p.ID, CONCAT('P', b.ID_PRODUTO), CONCAT('P', b.ID_PRODUTO, '-', b.ID)) WHERE b.COD_BEM IS NULL OR b.COD_BEM = '';

-- CRIANDO INDICE UK_PROD_CIAP_ITEM EM PROD_CIAP
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_sped_efd' AND TABLE_NAME = 'prod_ciap' AND INDEX_NAME = 'UK_PROD_CIAP_ITEM');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_sped_efd`.`prod_ciap` ADD UNIQUE KEY `UK_PROD_CIAP_ITEM` (`ID_PRODUTO`, `CHAVE_NFE`, `ITEM`, `FILIAL`, `NUMERO_NF`)',
  'SELECT ''UK_PROD_CIAP_ITEM: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- REMOVENDO INDICE FK_prod_ciap_nota_unico DE PROD_CIAP
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_sped_efd' AND TABLE_NAME = 'prod_ciap' AND INDEX_NAME = 'FK_prod_ciap_nota_unico');
SET @sql := IF(@existe > 0,
  'ALTER TABLE `${DB_PREFIX}_sped_efd`.`prod_ciap` DROP INDEX `FK_prod_ciap_nota_unico`',
  'SELECT ''FK_prod_ciap_nota_unico: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- CRIANDO INDICE IDX_PROD_CIAP_FILIAL EM PROD_CIAP
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_sped_efd' AND TABLE_NAME = 'prod_ciap' AND INDEX_NAME = 'IDX_PROD_CIAP_FILIAL');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_sped_efd`.`prod_ciap` ADD KEY `IDX_PROD_CIAP_FILIAL` (`FILIAL`, `DATA_ENTRADA`)',
  'SELECT ''IDX_PROD_CIAP_FILIAL: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- CRIANDO INDICE IDX_PROD_CIAP_NOTA EM PROD_CIAP
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_sped_efd' AND TABLE_NAME = 'prod_ciap' AND INDEX_NAME = 'IDX_PROD_CIAP_NOTA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_sped_efd`.`prod_ciap` ADD KEY `IDX_PROD_CIAP_NOTA` (`ID_NOTA`)',
  'SELECT ''IDX_PROD_CIAP_NOTA: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- ADICIONANDO CAMPO ID_CIAP EM MVTO_CIAP
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_sped_efd' AND TABLE_NAME = 'mvto_ciap' AND COLUMN_NAME = 'ID_CIAP');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_sped_efd`.`mvto_ciap` ADD COLUMN `ID_CIAP` INT(10) NOT NULL DEFAULT 0 COMMENT ''Bem (prod_ciap.ID), 0 = gravada pelo desktop''',
  'SELECT ''ID_CIAP: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- ADICIONANDO CAMPO ID_GERACAO EM MVTO_CIAP
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_sped_efd' AND TABLE_NAME = 'mvto_ciap' AND COLUMN_NAME = 'ID_GERACAO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_sped_efd`.`mvto_ciap` ADD COLUMN `ID_GERACAO` INT(10) DEFAULT NULL COMMENT ''Geracao transmitida do SPED Fiscal do SAX Web (principal.sped_geracao) que usou a parcela''',
  'SELECT ''ID_GERACAO: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- ADICIONANDO CAMPO TOTAL_SAIDAS EM MVTO_CIAP
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_sped_efd' AND TABLE_NAME = 'mvto_ciap' AND COLUMN_NAME = 'TOTAL_SAIDAS');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_sped_efd`.`mvto_ciap` ADD COLUMN `TOTAL_SAIDAS` DECIMAL(15,2) DEFAULT NULL COMMENT ''Total das saidas do mes, denominador do indice de participacao''',
  'SELECT ''TOTAL_SAIDAS: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- ALTERANDO CAMPO TOTAL_SAIDAS_TRIBUTADAS EM MVTO_CIAP
ALTER TABLE `${DB_PREFIX}_sped_efd`.`mvto_ciap` MODIFY COLUMN `TOTAL_SAIDAS_TRIBUTADAS` DECIMAL(15,2) DEFAULT NULL;

-- ALTERANDO CAMPO TOTAL_SAIDAS_EXPORTACAO EM MVTO_CIAP
ALTER TABLE `${DB_PREFIX}_sped_efd`.`mvto_ciap` MODIFY COLUMN `TOTAL_SAIDAS_EXPORTACAO` DECIMAL(15,2) DEFAULT NULL;

-- ALTERANDO CAMPO TOTAL_ENTRADAS_TRIBUTADAS EM MVTO_CIAP
ALTER TABLE `${DB_PREFIX}_sped_efd`.`mvto_ciap` MODIFY COLUMN `TOTAL_ENTRADAS_TRIBUTADAS` DECIMAL(15,2) DEFAULT NULL;

-- ALTERANDO CAMPO TOTAL_ENTRADAS_ISENTAS EM MVTO_CIAP
ALTER TABLE `${DB_PREFIX}_sped_efd`.`mvto_ciap` MODIFY COLUMN `TOTAL_ENTRADAS_ISENTAS` DECIMAL(15,2) DEFAULT NULL;

-- ALTERANDO CAMPO INDICE_CIAP EM MVTO_CIAP
ALTER TABLE `${DB_PREFIX}_sped_efd`.`mvto_ciap` MODIFY COLUMN `INDICE_CIAP` DECIMAL(10,8) DEFAULT NULL COMMENT 'Indice de participacao do mes';

-- LIGANDO AS PARCELAS DO CIAP AOS BENS
UPDATE `${DB_PREFIX}_sped_efd`.`mvto_ciap` m JOIN `${DB_PREFIX}_sped_efd`.`prod_ciap` b ON b.ID_PRODUTO = m.ID_PRODUTO AND b.ID_NOTA = m.ID_NOTA AND b.NUMERO_NF = m.NUMERO_NF LEFT JOIN `${DB_PREFIX}_sped_efd`.`prod_ciap` o ON o.ID_PRODUTO = b.ID_PRODUTO AND o.ID_NOTA = b.ID_NOTA AND o.NUMERO_NF = b.NUMERO_NF AND o.ID <> b.ID SET m.ID_CIAP = b.ID WHERE m.ID_CIAP = 0 AND o.ID IS NULL;

-- CRIANDO INDICE UK_MVTO_CIAP_PARCELA EM MVTO_CIAP
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_sped_efd' AND TABLE_NAME = 'mvto_ciap' AND INDEX_NAME = 'UK_MVTO_CIAP_PARCELA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_sped_efd`.`mvto_ciap` ADD UNIQUE KEY `UK_MVTO_CIAP_PARCELA` (`ID_PRODUTO`, `DT_MOV`, `NUM_PARC`, `TIPO_MOV`, `ID_NOTA`, `NUMERO_NF`, `ID_CIAP`)',
  'SELECT ''UK_MVTO_CIAP_PARCELA: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- REMOVENDO INDICE IDX_G126 DE MVTO_CIAP
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_sped_efd' AND TABLE_NAME = 'mvto_ciap' AND INDEX_NAME = 'IDX_G126');
SET @sql := IF(@existe > 0,
  'ALTER TABLE `${DB_PREFIX}_sped_efd`.`mvto_ciap` DROP INDEX `IDX_G126`',
  'SELECT ''IDX_G126: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- CRIANDO INDICE IDX_MVTO_CIAP_BEM EM MVTO_CIAP
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_sped_efd' AND TABLE_NAME = 'mvto_ciap' AND INDEX_NAME = 'IDX_MVTO_CIAP_BEM');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_sped_efd`.`mvto_ciap` ADD KEY `IDX_MVTO_CIAP_BEM` (`ID_CIAP`, `DT_MOV`)',
  'SELECT ''IDX_MVTO_CIAP_BEM: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- CRIANDO INDICE IDX_MVTO_CIAP_DATA EM MVTO_CIAP
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_sped_efd' AND TABLE_NAME = 'mvto_ciap' AND INDEX_NAME = 'IDX_MVTO_CIAP_DATA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_sped_efd`.`mvto_ciap` ADD KEY `IDX_MVTO_CIAP_DATA` (`DT_MOV`)',
  'SELECT ''IDX_MVTO_CIAP_DATA: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

USE `${DB_PREFIX}_principal`;

-- ADICIONANDO CAMPO SPED_AJUSTE_CIAP EM EMPRESA_PARAMETROS
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'sped_ajuste_ciap');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `sped_ajuste_ciap` CHAR(8) NOT NULL DEFAULT '''' COMMENT ''SPED Fiscal: codigo do ajuste (E111) do credito do CIAP, vazio = sem parametro''',
  'SELECT ''sped_ajuste_ciap: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- INCLUINDO O ITEM 399 - CIAP MOVIMENTACAO NO MENU DE PERMISSOES
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '399 - CIAP movimentacao'), '399', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `${DB_PREFIX}_principal`.`permissoes_item` i WHERE i.opcao = '398' AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '399') LIMIT 1;
