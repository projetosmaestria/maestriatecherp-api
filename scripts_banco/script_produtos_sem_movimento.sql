-- ==============================================================================
-- Vendas > Relatórios gerenciais > Produtos sem movimentação (relatório do desktop
-- _Shared/forms_relatorio/u_relProdutosSemMovimentacao.pas no SAX Web)
-- Decisões aprovadas em 02/12/2026 (api/docs/estoque/produtos_sem_movimento.md; controllers/vendas/produtos_sem_movimento.js).
--
-- Tabelas (${DB_PREFIX}_principal): só o catálogo de permissões (permissoes_item, permissoes_funcoes).
-- Banco alvo: MySQL 5.6+ — troque ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad).
-- Reexecutável: permissões com NOT EXISTS.
--
-- O que faz:
--   permissão 1044 - Relatório de produtos sem movimentação (01 Consultar, 02 Relatórios), em Venda e Faturamento >
--   Relatório Gerencial, ao lado da 026 - Relatório de pedidos por produto (como a 1042). O desktop não tinha
--   permissão para este relatório (ver o PERMISSOES.xml e o VENDAS-TREEVIEW.TRV do newsax).
--
-- Sem mudança de estrutura: o relatório só lê mvto_produtos, cad_nf, transacoes, prod_setor e cad_prod, e não grava
-- produto_saldoant (o desktop continua gravando).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

ALTER TABLE `${DB_PREFIX}_principal`.`permissoes_funcoes`
  MODIFY `ITEM_CODIGO` varchar(4) NOT NULL DEFAULT '0';

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1044 - Relatório de produtos sem movimentação'), '1044', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '026' AND i.modulo_id = 1
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1044')
 LIMIT 1;

-- Funções concedíveis (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web, não vêm do arquivo do desktop)
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT 0, '1044', 'Relatório de produtos sem movimentação', 'Consultar', '01', '1044.01', NULL FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1044.01');

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT 0, '1044', 'Relatório de produtos sem movimentação', 'Relatórios', '02', '1044.02', NULL FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1044.02');
