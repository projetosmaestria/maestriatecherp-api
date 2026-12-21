-- ==============================================================================
-- Previsão de viagem, etapa 3 (chamado 51693, 19/12/2026): conta a pagar do frete gerada ao faturar o pedido
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Serviço: services/vendas/previsao_viagem/frete_pagar.js (chamado pelo faturar pedido, services/vendas/faturar_pedido)
--
--   1. empresa_parametros (principal)  frete_pagar_plano: plano financeiro da conta a pagar do frete (NULL/0 = recurso
--                                      desligado nesta empresa); frete_pagar_dias_vencimento: dias da emissão da nota até
--                                      o vencimento (padrão 30). Empresas > Parâmetros da empresa > Regras das telas.
--   2. permissoes_item / permissoes_funcoes: 1054 - Conta a pagar do frete (Venda e Faturamento > Faturamento, ao lado
--      da 031 - Saídas): 01 Alterar a conta a pagar do frete no faturamento (valor, fornecedor e vencimento, ou não gerar).
--      Também no PERMISSOES.xml e no VENDAS-TREEVIEW.TRV do desktop. Ninguém recebe a permissão: os supervisores liberam.
--
-- Impacto no SAX desktop: nenhum (colunas novas só da tabela do SAX Web; o faturamento do desktop não gera a conta).
-- Reexecutável (cada coluna conferida antes de criar; as inclusões ignoram o que já existe). Rodar depois do
-- script_motoristas_caixas_permissoes.sql (códigos de 4 caracteres).
-- ==============================================================================

SET NAMES utf8mb4;

-- ---------------------------------------------------------------- 1. empresa_parametros
USE `${DB_PREFIX}_principal`;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
                 AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'frete_pagar_plano') = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `frete_pagar_plano` INT(10) NULL COMMENT ''Previsao de viagem: plano financeiro da conta a pagar do frete ao faturar (NULL = desligado)''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
                 AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'frete_pagar_dias_vencimento') = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `frete_pagar_dias_vencimento` INT(11) NOT NULL DEFAULT ''30'' COMMENT ''Previsao de viagem: dias da emissao da nota ate o vencimento da conta a pagar do frete''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- ---------------------------------------------------------------- 2. permissão 1054
ALTER TABLE `${DB_PREFIX}_principal`.`permissoes_funcoes` MODIFY `ITEM_CODIGO` varchar(4) NOT NULL DEFAULT '0';

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1054 - Conta a pagar do frete'), '1054', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '031'
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1054')
 LIMIT 1;

-- Funções concedíveis (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web, não vêm do arquivo do desktop)
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1054', 'Conta a pagar do frete', 'Alterar a conta a pagar do frete no faturamento', '01', '1054.01', NULL);
