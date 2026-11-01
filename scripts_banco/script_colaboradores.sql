-- ==============================================================================
-- Colaboradores no SAX Web (tela Parâmetros > Colaboradores refeita)
-- Tabelas: permissoes_item, permissoes_funcoes, usuario_filial, usuario_configuracao_impressao (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Reexecutável. Rodar depois do script_motoristas_caixas_permissoes.sql (ITEM_CODIGO com 4 caracteres).
--
-- 1) Permissão nova na faixa do SAX Web, ao lado de "003 - Funcionários / Indicações" (Venda e Faturamento >
--    Cadastros > Funcionários):
--      1011 - Dados de RH do colaborador: .01 Visualizar, .02 Alterar (salário, remunerações, banco, agência,
--      conta, titular, PIX, CTPS, nº de registro, CNH, contratação/demissão, férias). Sem ela a API não devolve
--      nem grava esses campos.
-- 2) Função 003.08 "Vendedores com pedido aguardando aprovação", que o desktop já confere (Vendedores.pas) mas não
--    existia no catálogo.
-- 3) Chave única em usuario_filial (LIG_ID_USUARIO, LIG_ID_FILIAL): a mesma empresa não fica liberada duas vezes
--    para o mesmo colaborador. Antes de criar, confira repetidos (a consulta abaixo deve voltar vazia; se voltar
--    linhas, NÃO rode a parte 3 — avise para decidir quais apagar). Os órfãos (filial ou usuário que não existe
--    mais) não são apagados.
--      SELECT LIG_ID_USUARIO, LIG_ID_FILIAL, COUNT(*) FROM ${DB_PREFIX}_principal.usuario_filial
--       GROUP BY 1, 2 HAVING COUNT(*) > 1;
-- 4) Índice em usuario_configuracao_impressao.USUARIO_ID (consultas por usuário).
-- Impacto no desktop: nenhum na gravação (o desktop apaga e regrava a liberação de filial do usuário); o catálogo
-- de permissões não é recarregado pelo desktop.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- 1) Item 1011 ao lado do 003 (mesmo pai e mesmo recuo do nome)
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1011 - Dados de RH do colaborador'), '1011', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '003' AND i.modulo_id = 1
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1011')
 LIMIT 1;

INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1011', 'Dados de RH do colaborador', 'Visualizar', '01', '1011.01', NULL),
  (0, '1011', 'Dados de RH do colaborador', 'Alterar', '02', '1011.02', NULL);

-- 2) Função 003.08 junto das demais do 003
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '003', 'Vendedores', 'Vendedores com pedido aguardando aprovação', '08', '003.08', NULL);

-- 3) Chave única da liberação de filial (só cria se ainda não existe e se não houver repetidos)
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'usuario_filial' AND INDEX_NAME = 'UNQ_USUARIO_FILIAL');
SET @repetidos := (SELECT COUNT(*) FROM (SELECT 1 FROM `${DB_PREFIX}_principal`.`usuario_filial`
                    GROUP BY LIG_ID_USUARIO, LIG_ID_FILIAL HAVING COUNT(*) > 1) r);
SET @sql := IF(@existe = 0 AND @repetidos = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`usuario_filial` ADD UNIQUE KEY `UNQ_USUARIO_FILIAL` (`LIG_ID_USUARIO`, `LIG_ID_FILIAL`)',
  'SELECT ''usuario_filial: chave única já existe ou há repetidos (não criada)'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 4) Índice por usuário nas configurações de impressão
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'usuario_configuracao_impressao' AND COLUMN_NAME = 'USUARIO_ID');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`usuario_configuracao_impressao` ADD INDEX `IDX_USUARIO_CONFIG_IMPRESSAO_USUARIO` (`USUARIO_ID`)',
  'SELECT ''usuario_configuracao_impressao: índice já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
