-- ==============================================================================
-- Transferências entre setores: data e hora da requisição, da impressão e da transferência e quem recebeu
-- Tabela: ${DB_PREFIX}_principal.movinterno
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: zangraf_xkey)
--
-- Colunas (todas opcionais; reexecutável — só cria a que faltar):
--   DATA_REQUISICAO    DATETIME, preenchida pelo próprio banco ao gravar (DEFAULT CURRENT_TIMESTAMP). Criada em dois
--                      passos (nula, depois o default) para as transferências antigas ficarem NULL e não receberem a
--                      hora do ALTER (no MySQL 5.6, ADD COLUMN ... DEFAULT CURRENT_TIMESTAMP grava a hora em todas).
--   DATA_TRANSFERENCIA DATETIME, gravada ao efetuar (SAX Web: services/estoque/movinterno.js efetuar; SAX desktop:
--                      TransferenciaEntreSetores.pas). O estorno e o cancelamento não mexem nela.
--   DATA_IMPRESSAO     DATETIME, 1ª impressão da requisição (relatório do SAX Web, relatórios do desktop e o serviço de
--                      PDF da requisição). As antigas recebem 31/12/1899 (marcadas como impressas) no passo 5.
--   RECEBEDOR_ID       INT, usuário (cad_vend.CODIGO) que recebeu a transferência pelo bip do código de barras da
--                      requisição (SAX Web POST /transferencia_setores/bipar e "Bipar requisição" do desktop).
--                      Sem chave estrangeira (0/NULL = sem recebedor); RESPONSAVEL continua sendo quem aprova.
-- A API só grava e lê essas colunas nas empresas que já as têm (confere em information_schema, a cada 10 minutos).
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

-- 1. DATA_REQUISICAO (passo 1: nula) --------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'movinterno' AND COLUMN_NAME = 'DATA_REQUISICAO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`movinterno` ADD COLUMN `DATA_REQUISICAO` DATETIME NULL DEFAULT NULL COMMENT ''Data e hora da gravação da requisição/transferência'' AFTER `DATA_EFETUACAO`',
  'SELECT ''movinterno.DATA_REQUISICAO já existe'' AS aviso');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 2. DATA_REQUISICAO (passo 2: o banco preenche nas novas) -----------------------
ALTER TABLE `${DB_PREFIX}_principal`.`movinterno`
  MODIFY COLUMN `DATA_REQUISICAO` DATETIME NULL DEFAULT CURRENT_TIMESTAMP
  COMMENT 'Data e hora da gravação da requisição/transferência';

-- 3. DATA_TRANSFERENCIA ------------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'movinterno' AND COLUMN_NAME = 'DATA_TRANSFERENCIA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`movinterno` ADD COLUMN `DATA_TRANSFERENCIA` DATETIME NULL DEFAULT NULL COMMENT ''Data e hora da efetivação da transferência'' AFTER `DATA_REQUISICAO`',
  'SELECT ''movinterno.DATA_TRANSFERENCIA já existe'' AS aviso');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 4. DATA_IMPRESSAO e RECEBEDOR_ID ---------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'movinterno' AND COLUMN_NAME = 'DATA_IMPRESSAO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`movinterno` ADD COLUMN `DATA_IMPRESSAO` DATETIME NULL DEFAULT NULL COMMENT ''Data e hora da primeira impressão da transferência'' AFTER `DATA_TRANSFERENCIA`',
  'SELECT ''movinterno.DATA_IMPRESSAO já existe'' AS aviso');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'movinterno' AND COLUMN_NAME = 'RECEBEDOR_ID');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`movinterno` ADD COLUMN `RECEBEDOR_ID` INT(10) NULL DEFAULT NULL COMMENT ''Usuário (cad_vend.CODIGO) que recebeu a transferência (bip da requisição)'' AFTER `DATA_IMPRESSAO`',
  'SELECT ''movinterno.RECEBEDOR_ID já existe'' AS aviso');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 5. Antigas marcadas como impressas (31/12/1899): o serviço de PDF da requisição não imprime o histórico.
--    Só as gravadas antes da coluna existir (DATA_REQUISICAO nula). Reexecutável.
UPDATE `${DB_PREFIX}_principal`.`movinterno`
   SET DATA_IMPRESSAO = '1899-12-31 00:00:00'
 WHERE DATA_IMPRESSAO IS NULL
   AND DATA_REQUISICAO IS NULL;

-- 6. Conferência ---------------------------------------------------------------------
SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, COLUMN_COMMENT
  FROM information_schema.COLUMNS
 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'movinterno'
   AND COLUMN_NAME IN ('DATA_REQUISICAO', 'DATA_TRANSFERENCIA', 'DATA_IMPRESSAO', 'RECEBEDOR_ID');
