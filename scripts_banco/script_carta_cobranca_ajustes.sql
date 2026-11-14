-- ==============================================================================
-- Modelos de carta de cobrança e Atividades do projeto: ajustes depois da entrega das telas (14/11/2026)
-- Tabelas: permissoes_funcoes, configuracao_carta_cobranca, xkeychat_envio, integracao_bbpay, integracao_increazy,
--          cad_orca, cad_comp, transacoes (${DB_PREFIX}_principal); cobranca_conta_receber, ct_receb_envios, ct_pagar,
--          ct_receb, mv_conta, contas_comis (${DB_PREFIX}_financeiro)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- 1. Permissão 110 (Config. Carta de Cobrança) separada por função: o desktop só tinha a 110.01 "Acessar"; entram
--    110.02 Novo, 110.03 Alterar, 110.04 Excluir e 110.05 Relatórios (mesmo grupo e NUMERO_LINHA_ARQUIVO da 110.01,
--    como em script_contas_receber.sql). A 110.01 continua "Acessar" (consultar). Também no PERMISSOES.xml do desktop.
-- 2. Vínculos órfãos viram NULL (nenhum registro é excluído):
--    a) atividade do projeto (publico.projeto_atividades) inexistente em ct_pagar, ct_receb, mv_conta, contas_comis,
--       cad_orca (ID_ATIVIDADE e ATIVIDADE_SERVICO_ID), cad_comp e transacoes (colunas que já aceitam nulo);
--    b) modelo de carta (principal.configuracao_carta_cobranca) inexistente em cobranca_conta_receber, ct_receb_envios,
--       xkeychat_envio, integracao_bbpay e integracao_increazy. Em cobranca_conta_receber e ct_receb_envios a coluna
--       CARTA_COBRANCA_ID era NOT NULL: passa a aceitar nulo (padrão 0 mantido) antes da correção.
--    Gatilhos conferidos em 14/11/2026: ct_pagar (alcada_ct_pagar_bu) não reage à troca de ID_ATIVIDADE; ct_receb
--    (log_alteracao_ct_receb) só grava uma linha no log do desktop; cad_orca (TRI_GERENCIA_STATUS_UPDATE) só reage à
--    troca de STATUS. As demais tabelas não têm gatilho.
-- 3. Índices em CARTA_COBRANCA_ID de cobranca_conta_receber, ct_receb_envios e xkeychat_envio (contagem de uso do
--    modelo e filtro dos envios), só se a coluna ainda não for a primeira de um índice.
-- 4. Coluna nova configuracao_carta_cobranca.ATIVO ('S'/'N', padrão 'S'): modelo inativo não aparece para escolha nas
--    regras de cobrança automática nem no envio manual do SAX Web, mas continua valendo nos registros antigos.
--    O desktop não conhece a coluna (continua mostrando todos os modelos).
-- Em bases grandes o ALTER do MySQL 5.6 trava a tabela enquanto a refaz (ct_receb_envios, cobranca_conta_receber):
-- rode fora do horário de uso.
-- Reexecutável: coluna, índice e tipo conferidos em information_schema; permissões com INSERT IGNORE; os UPDATE só
-- atingem códigos que não existem na origem.
-- ==============================================================================

SET NAMES utf8;

-- 1. Permissões 110.02 a 110.05 ---------------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;

INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT f.PERMISSOES_ITEM_ID, '110', f.ITEM_NOME, 'Novo', '02', '110.02', f.NUMERO_LINHA_ARQUIVO
  FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` f WHERE f.ITEM_IDX = '110.01';

INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT f.PERMISSOES_ITEM_ID, '110', f.ITEM_NOME, 'Alterar', '03', '110.03', f.NUMERO_LINHA_ARQUIVO
  FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` f WHERE f.ITEM_IDX = '110.01';

INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT f.PERMISSOES_ITEM_ID, '110', f.ITEM_NOME, 'Excluir', '04', '110.04', f.NUMERO_LINHA_ARQUIVO
  FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` f WHERE f.ITEM_IDX = '110.01';

INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT f.PERMISSOES_ITEM_ID, '110', f.ITEM_NOME, 'Relatórios', '05', '110.05', f.NUMERO_LINHA_ARQUIVO
  FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` f WHERE f.ITEM_IDX = '110.01';

-- 4. Coluna ATIVO no modelo de carta -----------------------------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'configuracao_carta_cobranca' AND COLUMN_NAME = 'ATIVO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`configuracao_carta_cobranca` ADD COLUMN `ATIVO` ENUM(''S'',''N'') NOT NULL DEFAULT ''S'' COMMENT ''Modelo ativo (N = inativo: some da escolha no SAX Web)''',
  'SELECT ''configuracao_carta_cobranca.ATIVO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2b/3. Modelo de carta nos envios: aceita nulo, índice e órfãos → NULL ------------------------------------------
USE `${DB_PREFIX}_financeiro`;

-- cobranca_conta_receber.CARTA_COBRANCA_ID: aceita nulo
SET @nao_nulo := (SELECT COUNT(*) FROM information_schema.COLUMNS
                   WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'cobranca_conta_receber' AND COLUMN_NAME = 'CARTA_COBRANCA_ID' AND IS_NULLABLE = 'NO');
SET @sql := IF(@nao_nulo > 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`cobranca_conta_receber` MODIFY `CARTA_COBRANCA_ID` INT(10) NULL DEFAULT ''0''',
  'SELECT ''cobranca_conta_receber.CARTA_COBRANCA_ID já aceita nulo'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'cobranca_conta_receber' AND COLUMN_NAME = 'CARTA_COBRANCA_ID' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`cobranca_conta_receber` ADD INDEX `IDX_COBRANCA_CONTA_RECEBER_CARTA` (`CARTA_COBRANCA_ID`)',
  'SELECT ''cobranca_conta_receber: CARTA_COBRANCA_ID já tem índice'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

UPDATE `${DB_PREFIX}_financeiro`.`cobranca_conta_receber` x
  LEFT JOIN `${DB_PREFIX}_principal`.`configuracao_carta_cobranca` m ON m.ID = x.CARTA_COBRANCA_ID
   SET x.CARTA_COBRANCA_ID = NULL
 WHERE x.CARTA_COBRANCA_ID > 0 AND m.ID IS NULL;

-- ct_receb_envios.CARTA_COBRANCA_ID: aceita nulo
SET @nao_nulo := (SELECT COUNT(*) FROM information_schema.COLUMNS
                   WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'ct_receb_envios' AND COLUMN_NAME = 'CARTA_COBRANCA_ID' AND IS_NULLABLE = 'NO');
SET @sql := IF(@nao_nulo > 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`ct_receb_envios` MODIFY `CARTA_COBRANCA_ID` INT(10) NULL DEFAULT ''0''',
  'SELECT ''ct_receb_envios.CARTA_COBRANCA_ID já aceita nulo'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'ct_receb_envios' AND COLUMN_NAME = 'CARTA_COBRANCA_ID' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`ct_receb_envios` ADD INDEX `IDX_CT_RECEB_ENVIOS_CARTA` (`CARTA_COBRANCA_ID`)',
  'SELECT ''ct_receb_envios: CARTA_COBRANCA_ID já tem índice'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

UPDATE `${DB_PREFIX}_financeiro`.`ct_receb_envios` x
  LEFT JOIN `${DB_PREFIX}_principal`.`configuracao_carta_cobranca` m ON m.ID = x.CARTA_COBRANCA_ID
   SET x.CARTA_COBRANCA_ID = NULL
 WHERE x.CARTA_COBRANCA_ID > 0 AND m.ID IS NULL;

USE `${DB_PREFIX}_principal`;

-- xkeychat_envio (tabela do SAX Web, criada por script_xkeychat.sql; a coluna já aceita nulo)
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'xkeychat_envio');
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'xkeychat_envio' AND COLUMN_NAME = 'CARTA_COBRANCA_ID' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`xkeychat_envio` ADD INDEX `IDX_XKEYCHAT_ENVIO_CARTA` (`CARTA_COBRANCA_ID`)',
  'SELECT ''xkeychat_envio: sem a tabela ou CARTA_COBRANCA_ID já tem índice'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @sql := IF(@tabela = 1,
  'UPDATE `${DB_PREFIX}_principal`.`xkeychat_envio` x LEFT JOIN `${DB_PREFIX}_principal`.`configuracao_carta_cobranca` m ON m.ID = x.CARTA_COBRANCA_ID SET x.CARTA_COBRANCA_ID = NULL WHERE x.CARTA_COBRANCA_ID > 0 AND m.ID IS NULL',
  'SELECT ''xkeychat_envio não existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Integrações de pagamento (colunas já aceitam nulo)
UPDATE `${DB_PREFIX}_principal`.`integracao_bbpay` x
  LEFT JOIN `${DB_PREFIX}_principal`.`configuracao_carta_cobranca` m ON m.ID = x.CARTA_COBRANCA_ID
   SET x.CARTA_COBRANCA_ID = NULL
 WHERE x.CARTA_COBRANCA_ID > 0 AND m.ID IS NULL;

UPDATE `${DB_PREFIX}_principal`.`integracao_increazy` x
  LEFT JOIN `${DB_PREFIX}_principal`.`configuracao_carta_cobranca` m ON m.ID = x.CARTA_COBRANCA_ID
   SET x.CARTA_COBRANCA_ID = NULL
 WHERE x.CARTA_COBRANCA_ID > 0 AND m.ID IS NULL;

-- 2a. Atividade do projeto inexistente → NULL (colunas já aceitam nulo) ------------------------------------------
USE `${DB_PREFIX}_financeiro`;

UPDATE `${DB_PREFIX}_financeiro`.`ct_pagar` x
  LEFT JOIN `${DB_PREFIX}_publico`.`projeto_atividades` a ON a.ID_ATIVIDADE = x.ID_ATIVIDADE
   SET x.ID_ATIVIDADE = NULL
 WHERE x.ID_ATIVIDADE > 0 AND a.ID_ATIVIDADE IS NULL;

UPDATE `${DB_PREFIX}_financeiro`.`ct_receb` x
  LEFT JOIN `${DB_PREFIX}_publico`.`projeto_atividades` a ON a.ID_ATIVIDADE = x.ID_ATIVIDADE
   SET x.ID_ATIVIDADE = NULL
 WHERE x.ID_ATIVIDADE > 0 AND a.ID_ATIVIDADE IS NULL;

UPDATE `${DB_PREFIX}_financeiro`.`mv_conta` x
  LEFT JOIN `${DB_PREFIX}_publico`.`projeto_atividades` a ON a.ID_ATIVIDADE = x.ID_ATIVIDADE
   SET x.ID_ATIVIDADE = NULL
 WHERE x.ID_ATIVIDADE > 0 AND a.ID_ATIVIDADE IS NULL;

UPDATE `${DB_PREFIX}_financeiro`.`contas_comis` x
  LEFT JOIN `${DB_PREFIX}_publico`.`projeto_atividades` a ON a.ID_ATIVIDADE = x.ATIVIDADE_ID
   SET x.ATIVIDADE_ID = NULL
 WHERE x.ATIVIDADE_ID > 0 AND a.ID_ATIVIDADE IS NULL;

USE `${DB_PREFIX}_principal`;

UPDATE `${DB_PREFIX}_principal`.`cad_orca` x
  LEFT JOIN `${DB_PREFIX}_publico`.`projeto_atividades` a ON a.ID_ATIVIDADE = x.ID_ATIVIDADE
   SET x.ID_ATIVIDADE = NULL
 WHERE x.ID_ATIVIDADE > 0 AND a.ID_ATIVIDADE IS NULL;

UPDATE `${DB_PREFIX}_principal`.`cad_orca` x
  LEFT JOIN `${DB_PREFIX}_publico`.`projeto_atividades` a ON a.ID_ATIVIDADE = x.ATIVIDADE_SERVICO_ID
   SET x.ATIVIDADE_SERVICO_ID = NULL
 WHERE x.ATIVIDADE_SERVICO_ID > 0 AND a.ID_ATIVIDADE IS NULL;

UPDATE `${DB_PREFIX}_principal`.`cad_comp` x
  LEFT JOIN `${DB_PREFIX}_publico`.`projeto_atividades` a ON a.ID_ATIVIDADE = x.ATIVIDADE_ID
   SET x.ATIVIDADE_ID = NULL
 WHERE x.ATIVIDADE_ID > 0 AND a.ID_ATIVIDADE IS NULL;

UPDATE `${DB_PREFIX}_principal`.`transacoes` x
  LEFT JOIN `${DB_PREFIX}_publico`.`projeto_atividades` a ON a.ID_ATIVIDADE = x.ATIVIDADE_ID
   SET x.ATIVIDADE_ID = NULL
 WHERE x.ATIVIDADE_ID > 0 AND a.ID_ATIVIDADE IS NULL;
