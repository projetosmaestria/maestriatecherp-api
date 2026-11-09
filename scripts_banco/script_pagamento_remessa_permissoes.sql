-- ==============================================================================
-- Financeiro > Pagamentos > Pagamentos por remessa (CNAB 240 a pagar): permissões
-- Tabelas: permissoes_item, permissoes_funcoes (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Pode rodar mais de uma vez (as inclusões ignoram o que já existe). Permissão nova na faixa do SAX Web:
--   1024 - Pagamentos por remessa  (Financeiro > Pagamentos, depois de 1022 - Aprovação de pagamentos)
--          01 Consultar, 02 Gerar remessa, 03 Liberar e baixar o arquivo, 04 Importar retorno,
--          05 Cancelar envio ao banco, 06 Configurar convênios, 07 Relatórios
-- O desktop não tem remessa de pagamento a fornecedor (só a folha em CNAB 240). Também incluída no PERMISSOES.xml
-- e no FINANCEIRO-TREEVIEW.TRV do desktop, para não sumir quando ele regerar o catálogo. Ninguém recebe a
-- permissão: os supervisores liberam em Colaboradores > Permissões. Rodar depois do script_alcadas_permissoes.sql.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1024 - Pagamentos por remessa'), '1024', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao IN ('1022', '201', '148') AND i.modulo_id = 3
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1024')
 ORDER BY FIELD(i.opcao, '1022', '201', '148')
 LIMIT 1;

-- Funções concedíveis (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web, não vêm do arquivo do desktop)
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1024', 'Pagamentos por remessa', 'Consultar', '01', '1024.01', NULL),
  (0, '1024', 'Pagamentos por remessa', 'Gerar remessa', '02', '1024.02', NULL),
  (0, '1024', 'Pagamentos por remessa', 'Liberar e baixar o arquivo', '03', '1024.03', NULL),
  (0, '1024', 'Pagamentos por remessa', 'Importar retorno', '04', '1024.04', NULL),
  (0, '1024', 'Pagamentos por remessa', 'Cancelar envio ao banco', '05', '1024.05', NULL),
  (0, '1024', 'Pagamentos por remessa', 'Configurar convênios', '06', '1024.06', NULL),
  (0, '1024', 'Pagamentos por remessa', 'Relatórios', '07', '1024.07', NULL);
