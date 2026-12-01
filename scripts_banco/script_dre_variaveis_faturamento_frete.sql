-- ==============================================================================
-- DRE Gerencial: variáveis calculadas "faturamento" e "frete" (25/11/2026)
-- Banco: ${DB_PREFIX}_financeiro — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Pré-requisito: script_dre_tabelas.sql e script_dre_revisao.sql (coluna dre_variavel.ORIGEM)
--
-- Cria em Financeiro > Variáveis de DRE as duas variáveis calculadas pela API (ORIGEM 'C'), ao lado do "cmv":
--   faturamento — valor dos produtos (total do item menos o desconto) das notas de venda do período;
--   frete       — frete dos produtos (rateado nos itens) das mesmas notas.
-- As três saem das mesmas linhas (itens de produto das notas das transações com "Gerar BI", menos as devoluções de
-- venda): services/financeiro/dre_cmv.js. Não cria se já existir variável com o mesmo identificador (inclusive digitada).
-- Reexecutável. Impacto no desktop: nenhum (tabela só do SAX Web).
-- ==============================================================================
USE `${DB_PREFIX}_financeiro`;

INSERT INTO `${DB_PREFIX}_financeiro`.`dre_variavel` (NOME, IDENTIFICADOR, ORIGEM, DESCRICAO, ATIVO, DATA_CADASTRO)
SELECT 'Faturamento', 'faturamento', 'C',
       'Valor dos produtos (total do item menos o desconto) das notas de venda do período, das transações com Gerar BI, menos as devoluções de venda.',
       'S', NOW()
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`dre_variavel` WHERE LOWER(TRIM(IDENTIFICADOR)) = 'faturamento');

INSERT INTO `${DB_PREFIX}_financeiro`.`dre_variavel` (NOME, IDENTIFICADOR, ORIGEM, DESCRICAO, ATIVO, DATA_CADASTRO)
SELECT 'Frete', 'frete', 'C',
       'Frete dos produtos (rateado nos itens) das notas de venda do período, das transações com Gerar BI, menos as devoluções de venda.',
       'S', NOW()
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`dre_variavel` WHERE LOWER(TRIM(IDENTIFICADOR)) = 'frete');
