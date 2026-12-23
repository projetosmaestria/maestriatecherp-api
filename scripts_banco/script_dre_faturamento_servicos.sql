-- ==============================================================================
-- DRE Gerencial: a variável calculada "Faturamento" passa a somar os serviços (23/12/2026)
-- Banco: ${DB_PREFIX}_financeiro — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Pré-requisito: script_dre_variaveis_faturamento_frete.sql
--
-- O cálculo é da API (services/financeiro/dre_cmv.js); aqui só muda o texto da descrição em Financeiro > Variáveis de
-- DRE, e apenas onde ela ainda é a original (a que o usuário escreveu não é alterada).
-- Reexecutável. Impacto no desktop: nenhum (tabela só do SAX Web).
-- ==============================================================================
USE `${DB_PREFIX}_financeiro`;

UPDATE `${DB_PREFIX}_financeiro`.`dre_variavel`
   SET DESCRICAO = 'Valor dos produtos e dos serviços (total do item menos o desconto) das notas de venda do período, das transações com Gerar BI, menos as devoluções de venda.'
 WHERE ORIGEM = 'C' AND IDENTIFICADOR = 'faturamento'
   AND DESCRICAO LIKE 'Valor dos produtos (total do item menos o desconto) das notas de venda do per%';
