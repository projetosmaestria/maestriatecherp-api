-- ==============================================================================
-- DRE Gerencial: variáveis calculadas de juros, multas e descontos (23/12/2026)
-- Banco: ${DB_PREFIX}_financeiro — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Pré-requisito: script_dre_variavel_transacoes.sql (colunas CALCULO e TRANSACOES_MODO)
--
-- Cria em Financeiro > Variáveis de DRE seis variáveis calculadas pela API (ORIGEM 'C') com os títulos baixados:
--   juros_recebidos, multas_recebidas e desconto_concedido (contas a receber);
--   juros_pagos, multas_pagas e desconto_recebido (contas a pagar).
-- Cálculo em services/financeiro/dre_ajustes.js. Não têm transações (TRANSACOES_MODO nulo). Não cria se já existir
-- variável com o mesmo identificador (inclusive digitada). Reexecutável. Aplicar junto com a API: na anterior, a
-- variável aparece com o aviso de que o sistema não sabe calcular. Impacto no desktop: nenhum (tabela só do SAX Web).
-- ==============================================================================
USE `${DB_PREFIX}_financeiro`;

INSERT INTO `${DB_PREFIX}_financeiro`.`dre_variavel` (NOME, IDENTIFICADOR, ORIGEM, CALCULO, DESCRICAO, ATIVO, DATA_CADASTRO)
SELECT 'Juros recebidos', 'juros_recebidos', 'C', 'juros_recebidos',
       'Juros da baixa das contas a receber. Só títulos já baixados, no mês da competência ou do vencimento, conforme o regime do DRE; no regime de caixa fica zerada, porque as contas já entram pelo valor pago.',
       'S', NOW()
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`dre_variavel` WHERE LOWER(TRIM(IDENTIFICADOR)) = 'juros_recebidos');

INSERT INTO `${DB_PREFIX}_financeiro`.`dre_variavel` (NOME, IDENTIFICADOR, ORIGEM, CALCULO, DESCRICAO, ATIVO, DATA_CADASTRO)
SELECT 'Multas recebidas', 'multas_recebidas', 'C', 'multas_recebidas',
       'Multa da baixa das contas a receber, até o valor que de fato entrou a mais no recebimento. Só títulos já baixados, no mês da competência ou do vencimento, conforme o regime do DRE; no regime de caixa fica zerada, porque as contas já entram pelo valor pago.',
       'S', NOW()
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`dre_variavel` WHERE LOWER(TRIM(IDENTIFICADOR)) = 'multas_recebidas');

INSERT INTO `${DB_PREFIX}_financeiro`.`dre_variavel` (NOME, IDENTIFICADOR, ORIGEM, CALCULO, DESCRICAO, ATIVO, DATA_CADASTRO)
SELECT 'Descontos concedidos', 'desconto_concedido', 'C', 'desconto_concedido',
       'Descontos dados aos clientes na baixa das contas a receber. Só títulos já baixados, no mês da competência ou do vencimento, conforme o regime do DRE; no regime de caixa fica zerada, porque as contas já entram pelo valor pago.',
       'S', NOW()
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`dre_variavel` WHERE LOWER(TRIM(IDENTIFICADOR)) = 'desconto_concedido');

INSERT INTO `${DB_PREFIX}_financeiro`.`dre_variavel` (NOME, IDENTIFICADOR, ORIGEM, CALCULO, DESCRICAO, ATIVO, DATA_CADASTRO)
SELECT 'Juros pagos', 'juros_pagos', 'C', 'juros_pagos',
       'Juros da baixa das contas a pagar. Só títulos já baixados, no mês da competência ou do vencimento, conforme o regime do DRE; no regime de caixa fica zerada, porque as contas já entram pelo valor pago.',
       'S', NOW()
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`dre_variavel` WHERE LOWER(TRIM(IDENTIFICADOR)) = 'juros_pagos');

INSERT INTO `${DB_PREFIX}_financeiro`.`dre_variavel` (NOME, IDENTIFICADOR, ORIGEM, CALCULO, DESCRICAO, ATIVO, DATA_CADASTRO)
SELECT 'Multas pagas', 'multas_pagas', 'C', 'multas_pagas',
       'Multa da baixa das contas a pagar; sem a multa informada no título, o que foi pago acima do valor mais os juros, menos o desconto. Só títulos já baixados, no mês da competência ou do vencimento, conforme o regime do DRE; no regime de caixa fica zerada, porque as contas já entram pelo valor pago.',
       'S', NOW()
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`dre_variavel` WHERE LOWER(TRIM(IDENTIFICADOR)) = 'multas_pagas');

INSERT INTO `${DB_PREFIX}_financeiro`.`dre_variavel` (NOME, IDENTIFICADOR, ORIGEM, CALCULO, DESCRICAO, ATIVO, DATA_CADASTRO)
SELECT 'Descontos recebidos', 'desconto_recebido', 'C', 'desconto_recebido',
       'Descontos obtidos dos fornecedores na baixa das contas a pagar. Só títulos já baixados, no mês da competência ou do vencimento, conforme o regime do DRE; no regime de caixa fica zerada, porque as contas já entram pelo valor pago.',
       'S', NOW()
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`dre_variavel` WHERE LOWER(TRIM(IDENTIFICADOR)) = 'desconto_recebido');
