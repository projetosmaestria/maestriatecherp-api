-- ==============================================================================
-- PPCP > Retrabalhos: despesas do retrabalho (SAX Web) — docs/retrabalhos/despesas.md
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Várias despesas por retrabalho (frete, viagem, diária, material comprado na obra...), lançadas no SAX Web ou no
-- aplicativo, com o comprovante (foto ou PDF) lido pela API para sugerir fornecedor, documento, data e valor.
-- A despesa fica gravada SEM financeiro; ao ser aprovada (1048.11) gera o título a pagar em aberto para o
-- fornecedor do comprovante (financeiro.ct_pagar, que passa pela alçada como qualquer título).
--
--   1. retrabalho_despesa         as despesas. Some junto com o retrabalho (ON DELETE CASCADE: tabela só do SAX
--                                 Web). FORNECEDOR, PLANO e CENTRO usam 0 = não informado (como o desktop) e são
--                                 conferidos pela API; TITULO aponta para ct_pagar.CODIGO (sem chave estrangeira:
--                                 outro banco, e o título pode ser excluído no Contas a pagar)
--   2. retrabalho_anexo.DESPESA   comprovantes da despesa ficam com as fotos do retrabalho, marcados com a despesa
--                                 (NULL = foto do retrabalho). Some com a despesa (ON DELETE CASCADE)
--   3. "Outros custos"            cada retrabalho com OUTROS_CUSTOS <> 0 vira uma despesa aprovada sem título
--                                 (ORIGEM 'M'), uma vez só (não repete se o retrabalho já tem a despesa migrada). As
--                                 colunas ficam como estão: a API antiga continua mostrando o valor até a nova chegar
--                                 ao cliente (a nova ignora as colunas); um script futuro as remove
--   4. Permissões 1048.10 - Lançar despesas e 1048.11 - Aprovar despesas e gerar financeiro
--      Também no PERMISSOES.xml do desktop (10ª e 11ª linhas da chave 1048). Ninguém recebe: os supervisores liberam.
--
-- Impacto no SAX desktop: nenhum (tabela e coluna só do SAX Web; o título gerado é um título comum do Contas a pagar).
-- Reexecutável: tabela, coluna, chave e permissões só são criadas se ainda não existirem; a migração não repete.
-- Rodar depois do script_retrabalhos.sql, do script_retrabalho_situacao_permissao.sql e do script_retrabalho_termo.sql.
-- ==============================================================================

SET NAMES utf8mb4;

USE `${DB_PREFIX}_principal`;

-- 1. Despesas -----------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `retrabalho_despesa` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `RETRABALHO` INT(11) NOT NULL COMMENT 'retrabalho.CODIGO',
  `DATA` DATE NOT NULL COMMENT 'Data da despesa (do comprovante)',
  `DESCRICAO` VARCHAR(255) NOT NULL DEFAULT '',
  `VALOR` DECIMAL(15,2) NOT NULL DEFAULT 0,
  `FORNECEDOR` INT(10) NOT NULL DEFAULT 0 COMMENT 'publico.cad_forn.CODIGO; 0 = não identificado (obrigatório só na aprovação)',
  `DOCUMENTO` VARCHAR(30) NOT NULL DEFAULT '' COMMENT 'Número do cupom, nota ou recibo',
  `VENCIMENTO` DATE DEFAULT NULL COMMENT 'Vencimento do título (obrigatório só na aprovação)',
  `PLANO` INT(10) NOT NULL DEFAULT 0 COMMENT 'Plano financeiro (ct_pagar.CENTRO_CUSTO); 0 = não informado',
  `CENTRO` INT(10) NOT NULL DEFAULT 0 COMMENT 'Centro de custo (ct_pagar.DEPART); 0 = não informado',
  `SITUACAO` CHAR(1) NOT NULL DEFAULT 'P' COMMENT 'P pendente, A aprovada (financeiro gerado), R recusada',
  `MOTIVO_RECUSA` VARCHAR(255) NOT NULL DEFAULT '',
  `TITULO` INT(10) DEFAULT NULL COMMENT 'financeiro.ct_pagar.CODIGO gerado na aprovação; NULL = sem título',
  `APROVADO_POR` INT(10) NOT NULL DEFAULT 0 COMMENT 'Quem aprovou ou recusou',
  `APROVADO_EM` DATETIME DEFAULT NULL,
  `ORIGEM` CHAR(1) NOT NULL DEFAULT 'W' COMMENT 'W SAX Web, A aplicativo, M migrada de "Outros custos"',
  `LEITURA` TEXT NULL COMMENT 'JSON do que a leitura do comprovante sugeriu (conferência)',
  `CRIADO_POR` INT(10) NOT NULL DEFAULT 0,
  `CRIADO_EM` DATETIME DEFAULT NULL,
  `ALTERADO_POR` INT(10) NOT NULL DEFAULT 0,
  `ALTERADO_EM` DATETIME DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IX_RETRABALHO_DESPESA_RETRABALHO` (`RETRABALHO`, `SITUACAO`),
  KEY `IX_RETRABALHO_DESPESA_SITUACAO` (`SITUACAO`, `DATA`),
  KEY `IX_RETRABALHO_DESPESA_FORNECEDOR` (`FORNECEDOR`),
  KEY `IX_RETRABALHO_DESPESA_TITULO` (`TITULO`),
  CONSTRAINT `FK_RETRABALHO_DESPESA_RETRABALHO` FOREIGN KEY (`RETRABALHO`)
    REFERENCES `retrabalho` (`CODIGO`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: despesas dos retrabalhos (PPCP > Retrabalhos)';

-- 2. Comprovante da despesa nos anexos ----------------------------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'retrabalho_anexo' AND COLUMN_NAME = 'DESPESA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`retrabalho_anexo` ADD COLUMN `DESPESA` INT(11) NULL DEFAULT NULL COMMENT ''retrabalho_despesa.ID do comprovante; NULL = foto do retrabalho'' AFTER `RETRABALHO`, ADD KEY `IX_RETRABALHO_ANEXO_DESPESA` (`DESPESA`)',
  'SELECT ''retrabalho_anexo.DESPESA já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'retrabalho_anexo' AND CONSTRAINT_NAME = 'FK_RETRABALHO_ANEXO_DESPESA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`retrabalho_anexo` ADD CONSTRAINT `FK_RETRABALHO_ANEXO_DESPESA` FOREIGN KEY (`DESPESA`) REFERENCES `${DB_PREFIX}_principal`.`retrabalho_despesa` (`ID`) ON DELETE CASCADE',
  'SELECT ''FK_RETRABALHO_ANEXO_DESPESA já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 3. "Outros custos" viram despesas aprovadas sem título ----------------------------------------------------------
INSERT INTO `${DB_PREFIX}_principal`.`retrabalho_despesa`
  (RETRABALHO, DATA, DESCRICAO, VALOR, SITUACAO, ORIGEM, APROVADO_POR, APROVADO_EM, CRIADO_POR, CRIADO_EM)
SELECT r.CODIGO, IFNULL(r.DATA_OCORRENCIA, r.DATA_ABERTURA),
       IF(TRIM(r.OUTROS_CUSTOS_DESCRICAO) = '', 'Outros custos', LEFT(TRIM(r.OUTROS_CUSTOS_DESCRICAO), 255)),
       r.OUTROS_CUSTOS, 'A', 'M', 0, NOW(), r.ALTERADO_POR, NOW()
  FROM `${DB_PREFIX}_principal`.`retrabalho` r
 WHERE r.OUTROS_CUSTOS <> 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`retrabalho_despesa` x WHERE x.RETRABALHO = r.CODIGO AND x.ORIGEM = 'M');

-- 4. Permissões 1048.10 e 1048.11 ---------------------------------------------------------------------------------
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT 0, '1048', 'Retrabalhos', 'Lançar despesas', '10', '1048.10', NULL
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1048.10');

INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT 0, '1048', 'Retrabalhos', 'Aprovar despesas e gerar financeiro', '11', '1048.11', NULL
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1048.11');
