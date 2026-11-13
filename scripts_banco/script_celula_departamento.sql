-- ==============================================================================
-- Célula de trabalho x departamento do SAX (Food: cozinha e bar)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: zangraf_xkey)
-- Executar com o cliente em UTF-8:  sed "s/\${DB_PREFIX}/zangraf_xkey/g" script_celula_departamento.sql | mysql --default-character-set=utf8
--
-- Acrescenta ${DB_PREFIX}_producao.celulas_trab.DEPARTAMENTO_ID (departamento do SAX, ${DB_PREFIX}_principal.departamento, o mesmo de
-- cad_vend.DEPARTAMENTO_ID). O Food usa para agrupar as estações da cozinha por departamento ("Cozinha": Chapa e Fritadeira;
-- "Bar": Chopeira) e para o usuário de um departamento ver na tela da cozinha só os itens das células dele.
--
-- Impacto no SAX desktop: nenhum (coluna nova com padrão 0 = sem departamento; o desktop não a lê nem a grava e o INSERT dele
-- continua valendo). Sem chave estrangeira: o desktop grava 0 para "sem vínculo"; a API valida o código ao gravar.
-- Backup: não é preciso (só acrescenta uma coluna), mas faça o da tabela celulas_trab como rotina antes de aplicar em produção.
-- Pode ser executado mais de uma vez. Desfazer: ALTER TABLE celulas_trab DROP COLUMN DEPARTAMENTO_ID.
-- ==============================================================================

SET NAMES utf8mb4;

USE `${DB_PREFIX}_producao`;

SET @sql = IF(EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_producao' AND TABLE_NAME = 'celulas_trab' AND COLUMN_NAME = 'DEPARTAMENTO_ID'), 'DO 0',
    'ALTER TABLE `${DB_PREFIX}_producao`.`celulas_trab` ADD COLUMN `DEPARTAMENTO_ID` int(11) NOT NULL DEFAULT 0 COMMENT ''Departamento do SAX (departamento.ID); 0 = sem departamento'', ADD INDEX `IDX_CELULAS_TRAB_DEPARTAMENTO` (`DEPARTAMENTO_ID`)');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
