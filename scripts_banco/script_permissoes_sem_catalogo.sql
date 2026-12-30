-- ==============================================================================
-- Permissões que a API já confere e que não estavam no catálogo (chamado 52553)
-- Tabelas: permissoes_item e permissoes_funcoes (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Sem a função no catálogo não havia como liberá-la em Colaboradores > Configurar Permissões: só supervisor passava, e
-- um usuário de integração (token da API) nunca conseguia usar a rota.
--   158.09 Alterar código de autorização   Financeiro > Cartões recebidos
--   476.06 Finalizar                       Editora > Direitos autorais > Comissão (gera os títulos a pagar)
--   715    Atualizar tabelas espelho       item novo, em Supervisor, ao lado do 076 (o desktop já confere a 715.01)
--   718.06 Alterar vencimento e 718.08 Aceitar lançamento   Controle de Sucata (o desktop já confere as duas)
--   718.07 (reservado)                     sem uso: mantém a ordem do PERMISSOES.xml
-- Ninguém recebe a permissão: supervisores e acesso restrito já têm acesso total; os demais dependem de liberação.
-- Precisa entrar também no PERMISSOES.xml e no VENDAS-TREEVIEW.TRV do desktop, para não sumir quando ele regerar o catálogo.
-- Reexecutável (só inclui o que falta). Nenhuma tabela de cadastro é alterada.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '715 - Atualizar tabelas espelho'), '715', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `${DB_PREFIX}_principal`.`permissoes_item` i WHERE i.opcao = '076' AND i.modulo_id = 1 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '715') LIMIT 1;

INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '158', 'Baixa de cartões', 'Alterar código de autorização', '09', '158.09', NULL),
  (0, '476', 'Apuração Direitos Autorais', 'Finalizar', '06', '476.06', NULL),
  (0, '715', 'Atualizar tabelas espelho', 'Acessar', '01', '715.01', NULL),
  (0, '718', 'Controle de Sucata', 'Alterar vencimento', '06', '718.06', NULL),
  (0, '718', 'Controle de Sucata', '(reservado)', '07', '718.07', NULL),
  (0, '718', 'Controle de Sucata', 'Aceitar lançamento', '08', '718.08', NULL);
