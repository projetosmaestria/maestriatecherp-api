-- ==============================================================================
-- Financeiro > Cadastros > Atividades do projeto: permissão e índice
-- Tabelas: permissoes_item, permissoes_funcoes (${DB_PREFIX}_principal); projeto_atividades (${DB_PREFIX}_publico)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Pode rodar mais de uma vez (as inclusões ignoram o que já existe; o índice só é criado se faltar).
-- 1) Permissão nova na faixa do SAX Web:
--      1033 - Atividades do projeto  (Financeiro > Cadastros, depois de 1023 - Projetos (obras))
--             01 Consultar, 02 Novo, 03 Alterar, 04 Excluir, 05 Relatórios
--    O desktop não confere permissão na tela de atividades do projeto (Gerenciamento de Projetos > Atividades do
--    Projeto, u_consultaprojetoatividades.pas). Também incluída no PERMISSOES.xml e na FINANCEIRO-TREEVIEW.TRV do
--    desktop, para não sumir quando ele regerar o catálogo. Ninguém recebe a permissão: os supervisores liberam em
--    Colaboradores > Permissões. Rodar depois do script_projetos_permissoes.sql (copia o lugar do item 1023).
-- 2) Índice em projeto_atividades.LIG_ID_PROJETO: as atividades são lidas pelo projeto (busca de atividade nas contas
--    a pagar/receber, contagem na listagem de projetos, exclusão do projeto). Nenhum dado muda.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1033 - Atividades do projeto'), '1033', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao IN ('1023', '1021', '146') AND i.modulo_id = 3
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1033')
 ORDER BY FIELD(i.opcao, '1023', '1021', '146')
 LIMIT 1;

-- Funções concedíveis (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web, não vêm do arquivo do desktop)
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1033', 'Atividades do projeto', 'Consultar', '01', '1033.01', NULL),
  (0, '1033', 'Atividades do projeto', 'Novo', '02', '1033.02', NULL),
  (0, '1033', 'Atividades do projeto', 'Alterar', '03', '1033.03', NULL),
  (0, '1033', 'Atividades do projeto', 'Excluir', '04', '1033.04', NULL),
  (0, '1033', 'Atividades do projeto', 'Relatórios', '05', '1033.05', NULL);

USE `${DB_PREFIX}_publico`;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'projeto_atividades' AND INDEX_NAME = 'IDX_PROJETO_ATIVIDADES_PROJETO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`projeto_atividades` ADD INDEX `IDX_PROJETO_ATIVIDADES_PROJETO` (`LIG_ID_PROJETO`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
