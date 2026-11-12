-- ==============================================================================
-- Catálogo de permissões igual ao PERMISSOES.xml do SAX desktop (11/11/2026)
-- Tabelas: permissoes_item, permissoes_funcoes (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Inclui no banco as funções que estão no PERMISSOES.xml (newsax, ramo develop) e ainda
-- não estão em permissoes_funcoes, e os itens da árvore (permissoes_item) que faltam, no
-- lugar em que o <MÓDULO>-TREEVIEW.TRV do desktop os põe:
--   017.81-83, 019.39 (Vendas), 433.112-116 (433.113: volumes na cotação de frete, usada
--   pelo SAX Separação), 464.13-15, 465.04, 478.02;
--   719.01-08 (Shopping > Faturamento, ao lado do 707);
--   720 a 725 .01 (Financeiro > Dashboard Gerencial, depois do 392);
--   1014.02/.04/.05 (reservas do XML, para a numeração não ter buracos);
--   1015, 1016 (Cadastros > Produtos, depois do 1003), 1018, 1019 (Cadastros, depois do 035),
--   1020 (Legislações > Municipais, depois do 380), 1025, 1026 (Financeiro > Cadastros,
--   depois do 1023) — os mesmos itens e funções dos scripts de cada tela, para a base em que
--   eles ainda não rodaram.
--
-- Nunca apaga nem renomeia o que já existe (INSERT IGNORE na chave única ITEM_IDX e
-- WHERE NOT EXISTS nos itens): reexecutável. NUMERO_LINHA_ARQUIVO fica nulo, como nas
-- funções criadas pelo SAX Web; quando o desktop regerar o catálogo a partir do XML, ele
-- recria tudo com a mesma numeração.
-- Rodar depois do script_motoristas_caixas_permissoes.sql (ITEM_CODIGO com 4 caracteres;
-- a seção 1 repete o ajuste, sem efeito se já feito).
-- ==============================================================================

SET NAMES utf8;

-- 1. Código do item com 4 caracteres (faixa 1000+) ------------------------------

USE `${DB_PREFIX}_principal`;

ALTER TABLE `${DB_PREFIX}_principal`.`permissoes_funcoes`
  MODIFY `ITEM_CODIGO` varchar(4) NOT NULL DEFAULT '0';

-- 2. Itens da árvore que faltam ---------------------------------------------------
-- Cada item entra ao lado do item anterior no TRV do desktop (mesmo módulo, mesmo pai,
-- mesmo índice e mesmo recuo do nome). Itens em sequência usam o anterior quando já existe.

USE `${DB_PREFIX}_principal`;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1015 - Ambientes'), '1015', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao IN ('1003') AND i.modulo_id = 1
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1015')
 ORDER BY FIELD(i.opcao, '1003')
 LIMIT 1;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1016 - Garantias'), '1016', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao IN ('1015', '1003') AND i.modulo_id = 1
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1016')
 ORDER BY FIELD(i.opcao, '1015', '1003')
 LIMIT 1;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1018 - Seguradoras'), '1018', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao IN ('035') AND i.modulo_id = 1
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1018')
 ORDER BY FIELD(i.opcao, '035')
 LIMIT 1;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1019 - Centros de distribuição'), '1019', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao IN ('1018', '035') AND i.modulo_id = 1
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1019')
 ORDER BY FIELD(i.opcao, '1018', '035')
 LIMIT 1;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1020 - Regras de tributação do ISS'), '1020', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao IN ('380') AND i.modulo_id = 1
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1020')
 ORDER BY FIELD(i.opcao, '380')
 LIMIT 1;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1025 - Redes e bandeiras de cartão'), '1025', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao IN ('1023', '1021', '717', '146') AND i.modulo_id = 3
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1025')
 ORDER BY FIELD(i.opcao, '1023', '1021', '717', '146')
 LIMIT 1;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1026 - Feriados'), '1026', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao IN ('1025', '1023', '1021', '717', '146') AND i.modulo_id = 3
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1026')
 ORDER BY FIELD(i.opcao, '1025', '1023', '1021', '717', '146')
 LIMIT 1;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '719 - Ordem Chamada de Capital'), '719', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao IN ('707') AND i.modulo_id = 5
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '719')
 ORDER BY FIELD(i.opcao, '707')
 LIMIT 1;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '720 - Dashboard Financeiro'), '720', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao IN ('392') AND i.modulo_id = 3
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '720')
 ORDER BY FIELD(i.opcao, '392')
 LIMIT 1;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '721 - Dashboard Vendedores'), '721', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao IN ('720', '392') AND i.modulo_id = 3
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '721')
 ORDER BY FIELD(i.opcao, '720', '392')
 LIMIT 1;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '722 - Dashboard Competência'), '722', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao IN ('721', '720', '392') AND i.modulo_id = 3
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '722')
 ORDER BY FIELD(i.opcao, '721', '720', '392')
 LIMIT 1;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '723 - Dashboard Competência Anual'), '723', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao IN ('722', '721', '720', '392') AND i.modulo_id = 3
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '723')
 ORDER BY FIELD(i.opcao, '722', '721', '720', '392')
 LIMIT 1;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '724 - Dashboard Caixa'), '724', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao IN ('723', '722', '721', '720', '392') AND i.modulo_id = 3
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '724')
 ORDER BY FIELD(i.opcao, '723', '722', '721', '720', '392')
 LIMIT 1;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '725 - Dashboard Caixa Anual'), '725', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao IN ('724', '723', '722', '721', '720', '392') AND i.modulo_id = 3
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '725')
 ORDER BY FIELD(i.opcao, '724', '723', '722', '721', '720', '392')
 LIMIT 1;

-- 3. Funções que estão no PERMISSOES.xml e faltam no banco ------------------------
-- Nomes e numeração iguais aos do XML (ITEM_NOME do 433 é vazio no XML e no banco).
-- 017.83: no XML o "ç" de "Orçamentos" está gravado com o byte 0x87 (página de código
-- DOS), que no banco latin1 viraria "?"; aqui vai com "ç".

USE `${DB_PREFIX}_principal`;

INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '017', 'Vendas - Orcamentos', 'Solicitar Aprovação', '81', '017.81', NULL),
  (0, '017', 'Vendas - Orcamentos', 'Cancelar Solicitação de Aprovação', '82', '017.82', NULL),
  (0, '017', 'Vendas - Orcamentos', 'Ver Contratos/Orçamentos/O.S. de todos vendedores/tecnicos e Departametos', '83', '017.83', NULL),
  (0, '019', 'Vendas - Pedidos', 'Ver Contratos/Pedidos de todos vendedores/técnicos e Departametos', '39', '019.39', NULL),
  (0, '478', 'GESTAO VENDAS: Vendedores', 'Ver Vendedores de todos os Departametos', '02', '478.02', NULL),
  (0, '433', '', 'Excluir Pendências ProJuris', '112', '433.112', NULL),
  (0, '433', '', 'Permitir informar volumes na cotação de frete', '113', '433.113', NULL),
  (0, '433', '', 'Pemitir cotar frete manual/por integração na cotação de volumes', '114', '433.114', NULL),
  (0, '433', '', 'Conhecimentos de Transporte Qive', '115', '433.115', NULL),
  (0, '433', '', 'Notas Fiscais de Serviço Qive', '116', '433.116', NULL),
  (0, '464', 'Conta Corrente do Vendedor', 'Visualizar Lucro', '13', '464.13', NULL),
  (0, '464', 'Conta Corrente do Vendedor', 'Ver Outros Vendedores de todos Depositos', '14', '464.14', NULL),
  (0, '464', 'Conta Corrente do Vendedor', 'Ver Saldo C.Corrente Vendedores todos Departametos', '15', '464.15', NULL),
  (0, '465', 'Conciliação Conta Receber de Arquivos MarketPlace', 'Conectar conta', '04', '465.04', NULL),
  (0, '719', 'Faturamento Shopping Chamada de Capital', 'Consulta', '01', '719.01', NULL),
  (0, '719', 'Faturamento Shopping Chamada de Capital', 'Novo', '02', '719.02', NULL),
  (0, '719', 'Faturamento Shopping Chamada de Capital', 'Alterar', '03', '719.03', NULL),
  (0, '719', 'Faturamento Shopping Chamada de Capital', 'Excluir', '04', '719.04', NULL),
  (0, '719', 'Faturamento Shopping Chamada de Capital', 'Relatorio', '05', '719.05', NULL),
  (0, '719', 'Faturamento Shopping Chamada de Capital', 'Prévia', '06', '719.06', NULL),
  (0, '719', 'Faturamento Shopping Chamada de Capital', 'Definitivo', '07', '719.07', NULL),
  (0, '719', 'Faturamento Shopping Chamada de Capital', 'Estornar', '08', '719.08', NULL),
  (0, '720', 'Dashboard Financeiro', 'Visualizar', '01', '720.01', NULL),
  (0, '721', 'Dashboard Vendedores', 'Visualizar', '01', '721.01', NULL),
  (0, '722', 'Dashboard Competência', 'Visualizar', '01', '722.01', NULL),
  (0, '723', 'Dashboard Competência Anual', 'Visualizar', '01', '723.01', NULL),
  (0, '724', 'Dashboard Caixa', 'Visualizar', '01', '724.01', NULL),
  (0, '725', 'Dashboard Caixa Anual', 'Visualizar', '01', '725.01', NULL),
  (0, '1014', 'Parâmetros das integrações', '(reservado)', '02', '1014.02', NULL),
  (0, '1014', 'Parâmetros das integrações', '(reservado)', '04', '1014.04', NULL),
  (0, '1014', 'Parâmetros das integrações', '(reservado)', '05', '1014.05', NULL),
  (0, '1015', 'Ambientes', 'Consultar', '01', '1015.01', NULL),
  (0, '1015', 'Ambientes', 'Novo', '02', '1015.02', NULL),
  (0, '1015', 'Ambientes', 'Alterar', '03', '1015.03', NULL),
  (0, '1015', 'Ambientes', 'Excluir', '04', '1015.04', NULL),
  (0, '1015', 'Ambientes', 'Relatórios', '05', '1015.05', NULL),
  (0, '1016', 'Garantias', 'Consultar', '01', '1016.01', NULL),
  (0, '1016', 'Garantias', 'Novo', '02', '1016.02', NULL),
  (0, '1016', 'Garantias', 'Alterar', '03', '1016.03', NULL),
  (0, '1016', 'Garantias', 'Excluir', '04', '1016.04', NULL),
  (0, '1016', 'Garantias', 'Relatórios', '05', '1016.05', NULL),
  (0, '1018', 'Seguradoras', 'Consultar', '01', '1018.01', NULL),
  (0, '1018', 'Seguradoras', 'Novo', '02', '1018.02', NULL),
  (0, '1018', 'Seguradoras', 'Alterar', '03', '1018.03', NULL),
  (0, '1018', 'Seguradoras', 'Excluir', '04', '1018.04', NULL),
  (0, '1018', 'Seguradoras', 'Relatórios', '05', '1018.05', NULL),
  (0, '1019', 'Centros de distribuição', 'Consultar', '01', '1019.01', NULL),
  (0, '1019', 'Centros de distribuição', 'Novo', '02', '1019.02', NULL),
  (0, '1019', 'Centros de distribuição', 'Alterar', '03', '1019.03', NULL),
  (0, '1019', 'Centros de distribuição', 'Excluir', '04', '1019.04', NULL),
  (0, '1019', 'Centros de distribuição', 'Relatórios', '05', '1019.05', NULL),
  (0, '1020', 'Regras de tributação do ISS', 'Consultar', '01', '1020.01', NULL),
  (0, '1020', 'Regras de tributação do ISS', 'Novo', '02', '1020.02', NULL),
  (0, '1020', 'Regras de tributação do ISS', 'Alterar', '03', '1020.03', NULL),
  (0, '1020', 'Regras de tributação do ISS', 'Excluir', '04', '1020.04', NULL),
  (0, '1020', 'Regras de tributação do ISS', 'Relatórios', '05', '1020.05', NULL),
  (0, '1025', 'Redes e bandeiras de cartão', 'Consultar', '01', '1025.01', NULL),
  (0, '1025', 'Redes e bandeiras de cartão', 'Novo', '02', '1025.02', NULL),
  (0, '1025', 'Redes e bandeiras de cartão', 'Alterar', '03', '1025.03', NULL),
  (0, '1025', 'Redes e bandeiras de cartão', 'Excluir', '04', '1025.04', NULL),
  (0, '1025', 'Redes e bandeiras de cartão', 'Relatórios', '05', '1025.05', NULL),
  (0, '1026', 'Feriados', 'Consultar', '01', '1026.01', NULL),
  (0, '1026', 'Feriados', 'Novo', '02', '1026.02', NULL),
  (0, '1026', 'Feriados', 'Alterar', '03', '1026.03', NULL),
  (0, '1026', 'Feriados', 'Excluir', '04', '1026.04', NULL),
  (0, '1026', 'Feriados', 'Relatórios', '05', '1026.05', NULL);
