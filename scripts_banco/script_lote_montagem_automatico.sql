-- Lote de montagem automático (serviço de montagem, services/estoque/montagem.js; decisões N1/N2 de 22/11/2026).
-- principal.cad_lote.AUTOMATICO char(1) NULL: letra da rotina que abriu o lote (ex.: 'S' rotina do sistema; cada módulo
-- registra a sua). NULL = lote aberto pela tela (SAX Web ou desktop). A listagem de Lotes de montagem do SAX Web oculta os
-- automáticos por padrão e a tela não os altera, finaliza, reabre nem exclui.
-- Parametrizado com ${DB_PREFIX}; reexecutável (a coluna é criada só se não existir). Nenhum registro é alterado ou
-- excluído; sem chave estrangeira. MySQL 5.6+.
-- Impacto no desktop: nenhum (coluna nula, ele não lê nem grava); orientar a não finalizar/excluir lotes automáticos por lá.

-- 1. cad_lote.AUTOMATICO ---------------------------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_lote' AND COLUMN_NAME = 'AUTOMATICO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`cad_lote` ADD COLUMN `AUTOMATICO` CHAR(1) NULL DEFAULT NULL COMMENT ''Lote gerado por rotina (letra da rotina), nulo = tela''',
  'SELECT ''cad_lote.AUTOMATICO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
