-- ==============================================================================
-- CRM e BI > Configurações > Status de oportunidades (tela refeita no SAX Web)
-- Tabelas: permissoes_item, permissoes_funcoes (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- No SAX desktop a tela de status de oportunidades (TFRM_ConsultaStatusOportunidade) não tem permissão.
-- O SAX Web cria a 1049 (faixa reservada a partir de 1000), na árvore do CRM ao lado da 194 - Lista de Estratégias:
--   1049 - Status de oportunidades: 01 Consultar, 02 Novo, 03 Alterar, 04 Excluir, 05 Relatórios
-- Sem mudança de estrutura. Reexecutável (as inclusões ignoram o que já existe).
-- Rodar depois do script_motoristas_caixas_permissoes.sql (ITEM_CODIGO com 4 caracteres).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1049 - Status de oportunidades'), '1049', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao IN ('194', '190')
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1049')
 ORDER BY FIELD(i.opcao, '194', '190')
 LIMIT 1;

-- Funções concedíveis (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web, não vêm do arquivo do desktop)
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1049', 'Status de oportunidades', 'Consultar', '01', '1049.01', NULL),
  (0, '1049', 'Status de oportunidades', 'Novo', '02', '1049.02', NULL),
  (0, '1049', 'Status de oportunidades', 'Alterar', '03', '1049.03', NULL),
  (0, '1049', 'Status de oportunidades', 'Excluir', '04', '1049.04', NULL),
  (0, '1049', 'Status de oportunidades', 'Relatórios', '05', '1049.05', NULL);
