-- ==============================================================================
-- Regras de ISS (tela refeita no SAX Web: Tributações > Regras de ISS)
-- Tabelas: permissoes_item, permissoes_funcoes e índices em mvto_servicos, mvto_servicos_espelho,
--          ser_orca, prenota_servico e importacao_planilha_servicos_itens (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Pode rodar mais de uma vez (as inclusões ignoram o que já existe; cada índice só é criado se a tabela
-- e a coluna existirem e a coluna ainda não for a primeira de algum índice).
--
-- 1) Permissão nova na faixa reservada ao SAX Web (o desktop não tinha permissão para Regras de ISS):
--      1020 - Regras de tributação do ISS  (Legislações > Municipais, depois de 380 - Cadastro)
--    Também incluída no PERMISSOES.xml e no VENDAS-TREEVIEW.TRV do desktop, para não sumir quando ele
--    regerar o catálogo. Ninguém recebe a permissão: supervisores já têm acesso total e liberam os
--    demais em Colaboradores > Permissões.
--
-- 2) Índices nas colunas que guardam a regra usada no serviço: o SAX Web confere esses usos antes de
--    excluir uma regra e hoje nenhuma delas tem índice (numa base com 11 mil serviços a conferência
--    lia a tabela inteira). Impacto no desktop: nenhum na lógica. Em bases grandes a criação pode levar
--    alguns minutos; no InnoDB o índice é criado sem bloquear leituras e gravações, mas prefira um
--    horário de pouco movimento.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- Item da árvore depois de 380 - Cadastro (Legislações > Municipais), com o mesmo recuo do nome
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1020 - Regras de tributação do ISS'), '1020', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '380' AND i.modulo_id = 1
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1020')
 LIMIT 1;

-- Funções concedíveis (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web, não vêm do arquivo do desktop)
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1020', 'Regras de tributação do ISS', 'Consultar', '01', '1020.01', NULL),
  (0, '1020', 'Regras de tributação do ISS', 'Novo', '02', '1020.02', NULL),
  (0, '1020', 'Regras de tributação do ISS', 'Alterar', '03', '1020.03', NULL),
  (0, '1020', 'Regras de tributação do ISS', 'Excluir', '04', '1020.04', NULL),
  (0, '1020', 'Regras de tributação do ISS', 'Relatórios', '05', '1020.05', NULL);

-- Índices de uso das regras (só cria o que falta)
DROP PROCEDURE IF EXISTS `saxweb_indice_regra_iss`;
DELIMITER $$
CREATE PROCEDURE `saxweb_indice_regra_iss`(IN tabela VARCHAR(64), IN coluna VARCHAR(64), IN indice VARCHAR(64))
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = tabela AND COLUMN_NAME = coluna)
       AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = tabela AND COLUMN_NAME = coluna AND SEQ_IN_INDEX = 1) THEN
        SET @sql = CONCAT('ALTER TABLE `', tabela, '` ADD INDEX `', indice, '` (`', coluna, '`)');
        PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
    END IF;
END$$
DELIMITER ;

CALL `saxweb_indice_regra_iss`('mvto_servicos', 'REGRA_ISS', 'IDX_MVTO_SERVICOS_REGRA_ISS');
CALL `saxweb_indice_regra_iss`('mvto_servicos_espelho', 'REGRA_ISS', 'IDX_MVTO_SERV_ESPELHO_REGRA_ISS');
CALL `saxweb_indice_regra_iss`('ser_orca', 'REGRA_ISSQN', 'IDX_SER_ORCA_REGRA_ISSQN');
CALL `saxweb_indice_regra_iss`('prenota_servico', 'REGRA_ISS', 'IDX_PRENOTA_SERVICO_REGRA_ISS');
CALL `saxweb_indice_regra_iss`('importacao_planilha_servicos_itens', 'ID_REGRA_ISS', 'IDX_IMP_PLAN_SERV_REGRA_ISS');

DROP PROCEDURE IF EXISTS `saxweb_indice_regra_iss`;
