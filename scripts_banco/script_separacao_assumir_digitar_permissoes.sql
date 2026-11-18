-- ==============================================================================
-- Separação de pedidos: assumir a separação de outro colaborador e digitar o código na conferência
-- Tabela: permissoes_funcoes (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Funções novas no item do desktop 580 - Vendas - Separação de pedidos (o item já existe em permissoes_item):
--   580.05 Digitar o código do produto na conferência
--          SAX Separação (Windows): com o parâmetro da empresa "Conferência: aceitar código digitado" = N, só quem
--          tem esta permissão pode digitar o código; os demais leem pelo leitor de código de barras.
--   580.06 Assumir a separação de outro colaborador
--          Aplicativo de celular: o pedido em separação por outra pessoa é recusado; com esta permissão o usuário
--          pode assumir a separação (fica registrado no histórico de observações do pedido).
-- Também incluídas no PERMISSOES.xml do desktop (5ª e 6ª linhas do <Chave Item="580">), para não sumirem quando o
-- desktop regerar o catálogo. Ninguém recebe as permissões: supervisores já têm acesso total.
-- Reexecutável (INSERT IGNORE pela chave única ITEM_IDX). Nenhuma tabela de cadastro é alterada.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- NUMERO_LINHA_ARQUIVO nulo: criada pelo SAX Web (o desktop grava o número de linhas do arquivo ao regerar)
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '580', 'Vendas - Separação de pedidos', 'Digitar o código do produto na conferência', '05', '580.05', NULL),
  (0, '580', 'Vendas - Separação de pedidos', 'Assumir a separação de outro colaborador', '06', '580.06', NULL);
