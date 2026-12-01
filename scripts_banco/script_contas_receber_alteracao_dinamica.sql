-- ==============================================================================
-- Contas a receber > Alteração dinâmica (SAX Web; desktop FINANCEIRO/AlteraTipoRecPag.pas)
-- Decisões: api/docs/contas_receber_alteracao_dinamica/decisoes.md (2 e 7)
-- Tabela: permissoes_funcoes (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- 1. Função nova 153.02 "Alterar vendedor de títulos de nota fiscal" no item 153 do desktop
--    (Aba Financeiro > Recebimentos > 153 - Efetuar Alteração Dinâmica). Sem ela, o vendedor de título
--    vindo de nota fiscal fica fixo na alteração dinâmica (como na edição do título).
-- 2. Corrige os nomes trocados no catálogo (só ITEM_NOME; códigos, funções e liberações não mudam):
--    152 = "Alterar tipos de pagamento" (estava "Alterar tipos de recebimento")
--    153 = "Efetuar alteração dinâmica de recebimentos" (estava "Alterar tipos de pagamentos")
--    O código do desktop usa 153 para receber e 152 para pagar (u_menufinanceiro.pas).
--
-- Reexecutável: a função entra com INSERT IGNORE (ITEM_IDX é único) e os nomes são regravados.
-- A função e os nomes também estão no PERMISSOES.xml do desktop (newsax); NUMERO_LINHA_ARQUIVO nulo
-- (criado pelo SAX Web) até o desktop regerar o catálogo pelo arquivo.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '153', 'Efetuar alteração dinâmica de recebimentos', 'Alterar vendedor de títulos de nota fiscal', '02', '153.02', NULL);

UPDATE `${DB_PREFIX}_principal`.`permissoes_funcoes`
   SET ITEM_NOME = 'Efetuar alteração dinâmica de recebimentos'
 WHERE ITEM_CODIGO = '153';

UPDATE `${DB_PREFIX}_principal`.`permissoes_funcoes`
   SET ITEM_NOME = 'Alterar tipos de pagamento'
 WHERE ITEM_CODIGO = '152';
